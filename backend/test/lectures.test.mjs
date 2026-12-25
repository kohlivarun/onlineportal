import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import { unzipSync, zipSync, strFromU8, strToU8 } from 'fflate';
import { readAttendanceWorkbook, workbookMime } from '../dist/lectures/workbook.js';
import { chromium } from 'playwright-core';
import { createApp } from '../dist/app.js';
import { config } from '../dist/config.js';
import { db } from '../dist/db.js';

test('shared lecture roster, attendance authority, history and calendar', async t => {
  const target = new URL(config.DATABASE_URL);
  assert.equal(target.hostname, '127.0.0.1');
  assert.equal(target.pathname, '/classroom_test');
  const server = createApp({ providers: {} }).listen(config.PORT, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await db.$disconnect();
  });

  const at = hours => new Date(Date.now() + hours * 3_600_000);
  async function actor(displayName, role = 'STUDENT') {
    const user = await db.user.create({ data: { displayName, role, verifiedAt: at(-72) } });
    const token = randomBytes(32).toString('base64url');
    await db.session.create({ data: {
      userId: user.id, tokenDigest: createHash('sha256').update(token).digest('hex'),
      expiresAt: at(1), mfaAt: role === 'STUDENT' ? null : new Date(),
    } });
    return { ...user, token };
  }
  const [staff, northAdmin, southAdmin, shared, northLearner, southLearner, lateGrant] = await Promise.all([
    actor('Lecture platform admin', 'ADMIN'), actor('North lecture admin', 'ORG_ADMIN'), actor('South lecture admin', 'ORG_ADMIN'),
    actor('Shared learner'), actor('North-only learner'), actor('South-only learner'), actor('Late enrollment learner'),
  ]);

  async function request(path, status, user, method = 'GET', body, origin = config.APP_ORIGIN) {
    const response = await fetch(config.APP_ORIGIN + path, {
      method, redirect: 'manual',
      headers: { Origin: origin, ...(user && { Cookie: 'classroom_session=' + user.token }),
        ...(body !== undefined && { 'Content-Type': 'application/json' }) },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    const payload = response.headers.get('content-type')?.includes('application/json') ? await response.json() : null;
    assert.equal(response.status, status, method + ' ' + path + ': ' + JSON.stringify(payload));
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return payload;
  }

  async function makeBatch(slug, title) {
    const course = await db.course.create({ data: {
      slug, versions: { create: { number: 1, title, description: '', publishedAt: at(-60) } },
    }, include: { versions: { select: { id: true } } } });
    return db.batch.create({ data: {
      versionId: course.versions[0].id, name: title + ' batch', timezone: 'Asia/Kolkata',
      startsAt: at(-48), endsAt: at(48),
    } });
  }
  const [a, b] = await Promise.all([
    makeBatch('shared-lectures-north', 'North course'), makeBatch('shared-lectures-south', 'South course'),
  ]);
  async function institution(slug, manager, batch, roster) {
    const organization = await db.organization.create({ data: { slug, name: slug } });
    await db.organizationBatch.create({ data: { organizationId: organization.id, batchId: batch.id, quota: 5 } });
    await db.organizationMember.createMany({
      data: [manager, ...roster].map(user => ({ organizationId: organization.id, userId: user.id })),
    });
    await db.enrollment.createMany({ data: roster.map(user => ({
      organizationId: organization.id, batchId: batch.id, userId: user.id, grantedAt: user.id === lateGrant.id ? at(-0.25) : at(-24),
    })) });
    return '/api/v1/organizations/' + organization.id + '/batches/' + batch.id + '/lectures';
  }
  const north = await institution('lecture-north', northAdmin, a, [shared, northLearner, lateGrant]);
  const south = await institution('lecture-south', southAdmin, b, [shared, southLearner]);
  const admin = '/api/v1/admin/lectures';
  const learning = '/api/v1/learning';
  const classroom = {
    type: 'CLASSROOM', title: 'Shared classroom lecture', instructor: 'Staff instructor', description: '',
    venue: 'Room B', batchIds: [a.id, b.id], timezone: 'Asia/Kolkata',
    startsAt: at(-3).toISOString(), endsAt: at(-1).toISOString(),
  };
  const future = { ...classroom, title: 'Upcoming shared lecture', startsAt: at(1).toISOString(), endsAt: at(2).toISOString() };
  await request(admin, 403, northAdmin, 'POST', classroom);
  await request(admin, 403, staff, 'POST', classroom, 'https://example.test');
  await request(admin, 400, staff, 'POST', { ...classroom, batchIds: [a.id, a.id] });
  await request(admin, 422, staff, 'POST', { ...classroom, endsAt: at(50).toISOString() });
  const scheduled = await request(admin, 201, staff, 'POST', future);
  const atLecture = (root, lecture, suffix = '') => root + '/' + lecture.id + suffix;
  await request(atLecture(admin, scheduled, '/freeze'), 409, staff, 'POST');
  await request(atLecture(admin, scheduled, '/complete'), 409, staff, 'POST');
  const lecture = await request(admin, 201, staff, 'POST', classroom);
  const path = atLecture(admin, lecture);
  const freeze = await Promise.all([1, 2].map(() => request(path + '/freeze', 200, staff, 'POST')));
  assert.equal(freeze[0].rosterFrozenAt, freeze[1].rosterFrozenAt);
  assert.equal(await db.lectureEvent.count({ where: { lectureId: lecture.id, action: 'ROSTER_FROZEN' } }), 1);
  const platform = await request(path + '/roster', 200, staff);
  assert.equal(platform.counts.NOT_MARKED, 3);
  assert.equal(platform.rows.find(row => row.userId === shared.id).enrollments.length, 2);
  assert.equal(platform.rows.some(row => row.userId === lateGrant.id), false);
  const scoped = await request(atLecture(north, lecture, '/roster'), 200, northAdmin);
  assert.deepEqual(new Set(scoped.rows.map(row => row.userId)), new Set([northLearner.id, shared.id]));
  assert.equal(scoped.rows.find(row => row.userId === shared.id).enrollments.length, 1);
  await request(atLecture(south, lecture, '/roster'), 404, northAdmin);
  const mark = (root, user, manager, status, revision, expected = 200, remarks = null) =>
    request(atLecture(root, lecture, '/roster/' + user.id), expected, manager, 'PUT', { status, revision, remarks });
  await mark(north, shared, northAdmin, 'ABSENT', 0, 403);
  await mark(north, southLearner, northAdmin, 'PRESENT', 0, 404);
  await mark(north, northLearner, northAdmin, 'EXCUSED', 0, 200, 'Private staff remark');
  await mark(admin, shared, staff, 'LATE', 0, 200, 'Shared staff remark');
  await mark(admin, shared, staff, 'PRESENT', 0, 409);
  assert.equal((await request(atLecture(north, lecture, '/roster'), 200, northAdmin))
    .rows.find(row => row.userId === shared.id).remarks, null);
  await request(path + '/complete', 200, staff, 'POST');
  const attendance = await request(learning + '/attendance', 200, shared);
  assert.deepEqual(attendance.totals, { LATE: 1 });
  assert.equal(attendance.percent, 100);
  assert.doesNotMatch(JSON.stringify(attendance), /staff remark|North-only learner/);
  assert.equal((await request(learning + '/attendance', 200, northLearner)).percent, null);
  const unmarked = await request(learning + '/attendance', 200, southLearner);
  assert.deepEqual(unmarked.totals, { NOT_MARKED: 1 });
  assert.equal(unmarked.percent, null);

  const { venue, ...onlineBase } = future;
  const online = await request(admin, 201, staff, 'POST', {
    ...onlineBase, type: 'ONLINE', title: 'Online class', meetingUrl: 'https://example.test/lecture',
  });
  const onlineDetail = await request(atLecture(learning + '/lectures', online), 200, shared);
  assert.equal(onlineDetail.meetingUrl, null);
  const calendar = learning + '/calendar?' + new URLSearchParams({ from: at(-5).toISOString(), to: at(5).toISOString() });
  const upcoming = (await request(calendar, 200, shared)).entries.filter(row => row.lectureId === scheduled.id);
  assert.equal(upcoming.length, 1);
  assert.match(upcoming[0].courseTitle, /North course/);
  assert.match(upcoming[0].courseTitle, /South course/);
  const institutionBook = atLecture(north, lecture);
  const platformBook = path + '/batches/' + b.id;
  const importPath = root => root + '/attendance-imports';
  async function workbook(root, actor, expected = 200) {
    const response = await fetch(config.APP_ORIGIN + root + '/attendance-template', {
      method: 'POST', headers: { Origin: config.APP_ORIGIN, Cookie: 'classroom_session=' + actor.token },
    });
    assert.equal(response.status, expected);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    if (expected !== 200) return null;
    assert.match(response.headers.get('content-disposition'), /classroom-attendance\.xlsx/);
    return Buffer.from(await response.arrayBuffer());
  }
  async function upload(root, actor, file, expected = 200) {
    const response = await fetch(config.APP_ORIGIN + importPath(root) + '/preview', {
      method: 'POST', headers: { Origin: config.APP_ORIGIN, Cookie: 'classroom_session=' + actor.token, 'Content-Type': workbookMime },
      body: file,
    });
    const result = await response.json();
    assert.equal(response.status, expected, JSON.stringify(result));
    return result;
  }
  function edit(file, transform) {
    const contents = unzipSync(file);
    const sheet = 'xl/worksheets/sheet2.xml';
    contents[sheet] = strToU8(transform(strFromU8(contents[sheet])));
    return zipSync(contents);
  }
  const confirm = (root, preview, actor, status = 200) =>
    request(importPath(root) + '/' + preview.id + '/confirm', status, actor, 'POST');

  const original = await workbook(institutionBook, northAdmin);
  const parsed = await readAttendanceWorkbook(original);
  assert.deepEqual(parsed.rows.map(row => row.userId), [northLearner.id]);
  assert.equal(parsed.rows[0].status, 'EXCUSED');
  await workbook(atLecture(south, lecture), northAdmin, 404);
  const invalidStatus = edit(original, xml => xml.replace('>EXCUSED</t>', '>MAYBE</t>'));
  const failedPreview = await upload(institutionBook, northAdmin, invalidStatus);
  assert.equal(failedPreview.errors.length, 1);
  assert.equal(failedPreview.canConfirm, false);
  await confirm(institutionBook, failedPreview, northAdmin, 422);
  const errorReport = await fetch(config.APP_ORIGIN + importPath(institutionBook) + '/' + failedPreview.id + '/errors', {
    headers: { Cookie: 'classroom_session=' + northAdmin.token },
  });
  assert.equal(errorReport.status, 200);
  assert.match(await errorReport.text(), /Choose a listed attendance status/);
  await upload(institutionBook, northAdmin, edit(original, xml =>
    xml.replace(/(<c r="D2"[^>]*>)/, '$1<f>1+1</f>')), 422);
  const duplicate = await upload(institutionBook, northAdmin, edit(original, xml =>
    xml.replace('</sheetData>', '<row r="3">' + xml.match(/<row r="2">(.+?)<\/row>/)[1].replaceAll(/([A-E])2"/g, '$13"') + '</row></sheetData>')));
  assert.equal(duplicate.canConfirm, false);
  assert.match(duplicate.errors[0].message, /more than once/);

  const edited = edit(original, xml => xml.replace('>EXCUSED</t>', '>PRESENT</t>'));
  await upload(platformBook, staff, edited, 404);
  const previews = await Promise.all([upload(institutionBook, northAdmin, edited), upload(institutionBook, northAdmin, edited)]);
  assert.equal(previews[0].id, previews[1].id);
  assert.deepEqual(previews[0].changes.map(change => [change.previousStatus, change.status]), [['EXCUSED', 'PRESENT']]);
  await mark(north, northLearner, northAdmin, 'ABSENT', 1);
  await confirm(institutionBook, previews[0], northAdmin, 409);
  assert.equal((await request(atLecture(north, lecture, '/roster'), 200, northAdmin))
    .rows.find(row => row.userId === northLearner.id).status, 'ABSENT');
  const fresh = await workbook(institutionBook, northAdmin);
  const repaired = await upload(institutionBook, northAdmin, edit(fresh, xml => xml.replace('>ABSENT</t>', '>PRESENT</t>')));
  const results = await Promise.all([confirm(institutionBook, repaired, northAdmin), confirm(institutionBook, repaired, northAdmin)]);
  assert.deepEqual(results[0], results[1]);
  assert.equal(results[0].changed, 1);
  assert.equal((await request(importPath(institutionBook), 200, northAdmin)).rows.length, 1);
  assert.equal(await db.lectureEvent.count({ where: { lectureId: lecture.id, action: 'ATTENDANCE_IMPORTED' } }), 1);

  const global = await workbook(platformBook, staff);
  assert.equal((await readAttendanceWorkbook(global)).rows.length, 2);
  const globalEdited = edit(global, xml => xml.replace('>NOT_MARKED</t>', '>ABSENT</t>'));
  const globalPreview = await upload(platformBook, staff, globalEdited);
  await confirm(platformBook, globalPreview, staff);
  const dateKey = instant => instant.toISOString().slice(0, 10);
  const range = new URLSearchParams({ from: dateKey(at(-48)), to: dateKey(at(48)) });
  const northTrend = north.replace(/lectures$/, 'lecture-attendance-trend') + '?' + range;
  const southTrend = south.replace(/lectures$/, 'lecture-attendance-trend') + '?' + range;
  const trend = await request(northTrend, 200, northAdmin);
  assert.equal(trend.totals.percent, 100);
  assert.equal(trend.totals.present, 1);
  assert.equal(trend.totals.late, 1);
  await request(southTrend, 404, northAdmin);
  assert.equal((await request(southTrend, 200, southAdmin)).totals.percent, 50);

  const cancel = await request(admin, 201, staff, 'POST', { ...classroom, title: 'Cancelled lecture', startsAt: at(-2).toISOString() });
  await request(atLecture(admin, cancel, '/freeze'), 200, staff, 'POST');
  await request(atLecture(admin, cancel, '/roster/' + shared.id), 200, staff, 'PUT', { status: 'ABSENT', revision: 0, remarks: null });
  await request(atLecture(admin, cancel, '/cancel'), 200, staff, 'POST');
  assert.equal((await request(learning + '/attendance', 200, shared)).percent, 100);
  assert.ok(!(await request(calendar, 200, shared)).entries.some(row => row.lectureId === cancel.id));
  await request(atLecture(learning + '/lectures', cancel), 404, shared);

  if (process.env.CHROMIUM_EXECUTABLE && process.env.CLASSROOM_SITE_DIR) {
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE });
    try {
      const context = await browser.newContext();
      await context.addCookies([{ name: 'classroom_session', value: staff.token, url: config.APP_ORIGIN }]);
      const page = await context.newPage();
      page.setDefaultTimeout(8000);
      await page.goto(config.APP_ORIGIN + '/app/admin?tab=lectures');
      await page.getByRole('combobox', { name: /^Lecture/ }).selectOption(lecture.id);
      await page.getByRole('combobox', { name: /^Batch for Excel/ }).selectOption(b.id);
      await page.getByText('Excel attendance and import history', { exact: true }).click();
      const excel = page.waitForEvent('download');
      await page.getByRole('button', { name: 'Download Excel template' }).click();
      assert.equal((await excel).suggestedFilename(), 'classroom-attendance.xlsx');
      await page.getByLabel('Attendance workbook').setInputFiles({
        name: 'classroom-attendance.xlsx', mimeType: workbookMime, buffer: Buffer.from(globalEdited),
      });
      await page.getByRole('button', { name: 'Preview import' }).click();
      await page.getByText('This workbook has already been imported.', { exact: true }).waitFor();
      await page.getByRole('combobox', { name: /^Batch for attendance trends/ }).selectOption(b.id);
      await page.getByRole('heading', { name: 'Attendance trends', exact: true }).waitFor();
      await page.getByText(/Overall attendance 50%/).waitFor();
      await context.addCookies([{ name: 'classroom_session', value: shared.token, url: config.APP_ORIGIN }]);
      await page.goto(config.APP_ORIGIN + '/app/attendance');
      await page.getByRole('heading', { name: 'My attendance' }).waitFor();
      await page.getByText('Attendance · 100%', { exact: true }).waitFor();
      await page.getByRole('main').getByRole('link', { name: 'Calendar' }).click();
      await page.getByRole('combobox', { name: /^View/ }).selectOption('agenda');
      await page.getByRole('combobox', { name: /^Event type/ }).selectOption('LECTURE');
      const entry = page.locator('.calendar-entry').filter({ hasText: 'Upcoming shared lecture' });
      await entry.getByRole('button', { name: 'Show details' }).click();
      await entry.getByText('Venue · Room B', { exact: true }).waitFor();
    } finally {
      await browser.close();
    }
  }
});
