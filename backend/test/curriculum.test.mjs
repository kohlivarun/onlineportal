import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { createApp } from '../dist/app.js';
import { config } from '../dist/config.js';
import { db } from '../dist/db.js';

const adminApi = '/api/v1/admin/curriculum/';
const studentApi = '/api/v1/learning/';

test('versioned curriculum, staff enrollment and time-bound delivery on PostgreSQL', async t => {
  const target = new URL(config.DATABASE_URL);
  assert.equal(target.hostname, '127.0.0.1');
  assert.equal(target.pathname, '/classroom_test');

  const scratch = await mkdtemp(join(tmpdir(), 'classroom-files-'));
  const root = join(scratch, 'approved');
  const pdf = '%PDF-1.4\nsynthetic fixture\n%%EOF\n';
  await mkdir(join(root, 'file'), { recursive: true });
  await writeFile(join(root, 'file', 'private.pdf'), pdf);
  await writeFile(join(root, 'file', 'wrong.pdf'), 'Not a PDF');
  await writeFile(join(scratch, 'outside.pdf'), pdf);
  await symlink(join(scratch, 'outside.pdf'), join(root, 'file', 'outside.pdf'));
  const zip = Buffer.from('504b0506000000000000000000000000000000000000', 'hex');
  await writeFile(join(root, 'file', 'starter.zip'), zip);
  const server = createApp({ providers: {}, privateFilesRoot: root }).listen(config.PORT, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await db.$disconnect();
    await rm(scratch, { recursive: true, force: true });
  });

  async function account(role, displayName) {
    const email = displayName.toLowerCase().replaceAll(' ', '.') + '@example.test';
    const user = await db.user.create({ data: { role, displayName, email, verifiedAt: new Date() } });
    const token = randomBytes(32).toString('base64url');
    await db.session.create({
      data: {
        tokenDigest: createHash('sha256').update(token).digest('hex'),
        userId: user.id, expiresAt: new Date(Date.now() + 90_000),
        mfaAt: role !== 'STUDENT' ? new Date() : null,
      },
    });
    return { user, token };
  }
  const [owner, admin, org, learner, outsider] = await Promise.all([
    account('SUPER_ADMIN', 'Master Editor'), account('ADMIN', 'Batch Staff'),
    account('ORG_ADMIN', 'Institution Staff'), account('STUDENT', 'Assigned Learner'),
    account('STUDENT', 'Other Learner'),
  ]);

  async function call(path, status, { actor, method = 'GET', body, origin = config.APP_ORIGIN } = {}) {
    const response = await fetch(config.APP_ORIGIN + path, {
      method, redirect: 'manual',
      headers: {
        Origin: origin,
        ...(actor && { Cookie: 'classroom_session=' + actor.token }),
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    const data = response.headers.get('content-type')?.includes('application/json') ? await response.json() : null;
    assert.equal(response.status, status, method + ' ' + path + ': ' + JSON.stringify(data));
    return data;
  }
  const post = (path, status, actor, body) => call(adminApi + path, status, { actor, method: 'POST', body });
  const adminOverview = '/api/v1/admin/overview';
  await call(adminOverview, 403, { actor: learner });
  await call(adminOverview, 403, { actor: org });
  assert.equal((await call(adminOverview, 200, { actor: admin })).activity.length, 14);
  const usersPath = '/api/v1/admin/users';
  const newStudent = { displayName: 'Reserved learner', oneauthSubject: '32392' };
  await call(usersPath, 403, { actor: admin, method: 'POST', body: newStudent });
  const reserved = await call(usersPath, 201, { actor: owner, method: 'POST', body: newStudent });
  assert.equal(reserved.verifiedAt, null);
  assert.equal(reserved.role, 'STUDENT');
  await call(usersPath, 409, { actor: owner, method: 'POST', body: newStudent });
  const rolePath = usersPath + '/' + reserved.id + '/role';
  const staffGrant = { role: 'ADMIN', authenticatorSecret: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP' };
  await call(rolePath, 403, { actor: admin, method: 'PUT', body: staffGrant });
  await call(rolePath, 422, { actor: owner, method: 'PUT', body: staffGrant });
  await db.user.update({ where: { id: reserved.id }, data: { verifiedAt: new Date() } });
  assert.equal((await call(rolePath, 200, { actor: owner, method: 'PUT', body: staffGrant })).role, 'ADMIN');
  assert.ok(await db.staffMfa.findUnique({ where: { userId: reserved.id } }));
  assert.equal((await call(rolePath, 200, { actor: owner, method: 'PUT', body: { role: 'STUDENT' } })).role, 'STUDENT');
  assert.equal(await db.staffMfa.findUnique({ where: { userId: reserved.id } }), null);
  const body = { slug: 'phase-two-reference', title: 'C++ Classroom', description: 'Test curriculum' };

  await post('courses', 401, null, body);
  await post('courses', 403, learner, body);
  await post('courses', 403, admin, body);
  await post('courses', 403, org, body);
  await call(adminApi + 'courses', 403, { actor: owner, method: 'POST', body, origin: 'https://other.example.test' });
  const course = await post('courses', 201, owner, body);
  const draft = course.versions[0];
  const versionPath = 'versions/' + draft.id;
  const content = {
    revision: 0, title: body.title, description: body.description,
    resources: [
      { title: 'Reading link', type: 'LINK', reference: 'https://example.test/reading' },
      { title: 'Private PDF', type: 'PDF', reference: 'file/private.pdf' },
      { title: 'Private starter', type: 'ZIP', reference: 'file/starter.zip' },
      { title: 'Outside storage', type: 'PDF', reference: 'file/outside.pdf' },
      { title: 'Invalid file type', type: 'PDF', reference: 'file/wrong.pdf' },
    ],
    modules: [
      { title: 'Introduction', lessons: [
        { title: 'Introduction reading', description: 'Intro body', required: true, type: 'NOTES' },
        { title: 'Practice prompt', description: 'Practice brief\n\n### Sample input\n\n```\n41\n```\n\n### Sample output\n\n```\n42\n```', required: false, type: 'CODING_QUESTION' },
      ] },
      { title: 'Arrays', lessons: [
        { title: 'Arrays reading', description: 'Protected arrays text', required: true, type: 'NOTES' },
        { title: 'Arrays check', description: 'Planned assessment', required: false, type: 'MCQ' },
        { title: 'Arrays PDF', description: 'Course handout', required: false, type: 'PDF', assetRef: 'file/private.pdf' },
      ] },
    ],
  };
  await post(versionPath + '/publish', 422, owner, { revision: 0 });
  const invalid = structuredClone(content);
  invalid.modules[0].lessons[1].required = true;
  await call(adminApi + versionPath, 400, { actor: owner, method: 'PUT', body: invalid });
  const unsafe = structuredClone(content);
  unsafe.resources[0].reference = 'javascript:alert(1)';
  await call(adminApi + versionPath, 400, { actor: owner, method: 'PUT', body: unsafe });
  const saved = await call(adminApi + versionPath, 200, { actor: owner, method: 'PUT', body: content });
  await call(adminApi + versionPath, 409, { actor: owner, method: 'PUT', body: content });
  await post(versionPath + '/publish', 409, owner, { revision: 0 });
  const published = await post(versionPath + '/publish', 200, owner, { revision: saved.revision });
  assert.ok(published.publishedAt);
  await call(adminApi + versionPath, 409, { actor: owner, method: 'PUT', body: { ...content, revision: saved.revision } });
  const nextVersion = await post('courses/' + course.id + '/versions', 201, owner);
  assert.equal(nextVersion.number, 2);
  assert.equal(nextVersion.publishedAt, null);
  assert.notEqual(nextVersion.modules[0].id, published.modules[0].id);

  const time = Date.now();
  const at = hours => new Date(time + hours * 3600_000).toISOString();
  const [firstModule, secondModule] = published.modules;
  const batch = (name, firstDeadline, secondRelease, itemOverride = []) => ({
    versionId: published.id, name, timezone: 'Asia/Kolkata', startsAt: at(-48), endsAt: at(48),
    modules: [
      { moduleId: firstModule.id, releasesAt: at(-36), deadlineAt: at(firstDeadline) },
      { moduleId: secondModule.id, releasesAt: at(secondRelease), deadlineAt: at(24), lessons: itemOverride },
    ],
  });
  await post('batches', 422, admin, { ...batch('Draft version', 6, -1), versionId: nextVersion.id });
  const mismatched = batch('Invalid module', 6, -1);
  mismatched.modules[1].moduleId = nextVersion.modules[1].id;
  await post('batches', 422, admin, mismatched);

  const january = await post('batches', 201, admin, batch('JAN batch', 6, -1, [
    { lessonId: secondModule.lessons[1].id, releasesAt: at(3) },
  ]));
  const april = await post('batches', 201, admin, batch('APR batch', -4, -2));
  const future = await post('batches', 201, admin, batch('Scheduled batch', 6, 12));
  const learning = id => studentApi + 'enrollments/' + id;
  assert.deepEqual(await call(studentApi + 'enrollments', 200, { actor: learner }), []);
  const grant = id => post('batches/' + id + '/enrollments', 200, admin, { learner: learner.user.email });
  const [enrollment, duplicate] = await Promise.all([grant(january.id), grant(january.id)]);
  assert.equal(enrollment.id, duplicate.id);
  assert.equal(await db.enrollmentEvent.count({ where: { enrollmentId: enrollment.id, action: 'GRANTED' } }), 1);
  const late = await grant(april.id);
  const early = await grant(future.id);
  const reservedGrant = await post('batches/' + future.id + '/enrollments', 200, admin, { learner: newStudent.oneauthSubject });
  assert.equal(reservedGrant.userId, reserved.id);
  await call(adminApi + 'batches/' + future.id, 403, { actor: org, method: 'PATCH', body: { name: 'Revised batch', startsAt: at(-48), endsAt: at(72) } });
  const revised = await call(adminApi + 'batches/' + future.id, 200, { actor: admin, method: 'PATCH', body: {
    name: 'Revised batch', startsAt: at(-48), endsAt: at(72),
  } });
  assert.equal(revised.endsAt, at(72));
  const lecture = await call('/api/v1/admin/lectures', 201, { actor: admin, method: 'POST', body: {
    title: 'Review arrays', description: '', type: 'ONLINE', category: 'DOUBT_SESSION', subject: 'C++', topic: 'Arrays',
    instructor: 'Fixture teacher', timezone: 'UTC', startsAt: at(1), endsAt: at(2), batchIds: [future.id],
  } });
  const calendar = '/api/v1/admin/lectures/calendar?' + new URLSearchParams({ from: at(0), to: at(10), batch: future.id });
  await call(calendar, 403, { actor: org });
  const scheduledLectures = await call(calendar, 200, { actor: admin });
  assert.equal(scheduledLectures.lectures.find(item => item.id === lecture.id).category, 'DOUBT_SESSION');
  assert.equal(scheduledLectures.lectures.find(item => item.id === lecture.id).batches[0].batch.id, future.id);
  await post('batches/' + january.id + '/enrollments', 403, org, { learner: outsider.user.email });

  const start = await call(learning(enrollment.id), 200, { actor: learner });
  assert.equal(start.modules[1].state, 'LOCKED');
  assert.equal('description' in start.modules[1].lessons[0], false);
  const [intro, deferred] = start.modules[0].lessons;
  const [arrays, unreleased, handout] = start.modules[1].lessons;
  const lessonFile = learning(enrollment.id) + '/lessons/' + handout.id + '/file';
  await call(lessonFile, 403, { actor: learner });
  await call(lessonFile, 404, { actor: outsider });
  await call(learning(enrollment.id), 404, { actor: outsider });
  await call(learning(enrollment.id) + '/lessons/' + intro.id, 200, { actor: learner });
  await call(learning(enrollment.id) + '/lessons/' + arrays.id, 403, { actor: learner });
  await call(learning(late.id) + '/lessons/' + intro.id, 404, { actor: learner });
  const review = (id, lesson) => 'enrollments/' + id + '/lessons/' + lesson + '/review';
  await post(review(enrollment.id, intro.id), 403, learner, {});
  await post(review(enrollment.id, deferred.id), 422, admin, {});
  const [evidence, repeated] = await Promise.all([
    post(review(enrollment.id, intro.id), 200, admin, {}),
    post(review(enrollment.id, intro.id), 200, admin, {}),
  ]);
  assert.equal(evidence.completedAt, repeated.completedAt);
  const unlocked = await call(learning(enrollment.id) + '/lessons/' + arrays.id, 200, { actor: learner });
  assert.equal(unlocked.description, 'Protected arrays text');
  await call(learning(enrollment.id) + '/lessons/' + unreleased.id, 403, { actor: learner });
  const allowedResource = start.resources.find(resource => resource.type === 'LINK');
  const privateResource = start.resources.find(resource => resource.type === 'PDF');
  assert.equal((await call(learning(enrollment.id) + '/resources/' + allowedResource.id, 200, { actor: learner })).url, 'https://example.test/reading');
  const privateDetails = await call(learning(enrollment.id) + '/resources/' + privateResource.id, 200, { actor: learner });
  assert.equal(privateDetails.download, true);
  assert.doesNotMatch(JSON.stringify(privateDetails), /file\/private/);
  const headers = { Cookie: 'classroom_session=' + learner.token };
  const downloaded = await fetch(config.APP_ORIGIN + lessonFile, { headers });
  assert.equal(downloaded.status, 200);
  assert.equal(await downloaded.text(), pdf);
  assert.match(downloaded.headers.get('content-disposition'), /^attachment/);
  assert.equal(downloaded.headers.get('cache-control'), 'private, no-store');
  assert.equal(downloaded.headers.get('content-type'), 'application/pdf');
  const head = await fetch(config.APP_ORIGIN + privateDetails.url, { method: 'HEAD', headers });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  const zipResource = start.resources.find(resource => resource.type === 'ZIP');
  const packaged = await fetch(config.APP_ORIGIN + learning(enrollment.id) + '/resources/' + zipResource.id + '/file', { headers });
  assert.equal(packaged.headers.get('content-type'), 'application/zip');
  assert.deepEqual(Buffer.from(await packaged.arrayBuffer()), zip);
  for (const title of ['Outside storage', 'Invalid file type']) {
    const resource = start.resources.find(item => item.title === title);
    await call(learning(enrollment.id) + '/resources/' + resource.id + '/file', 404, { actor: learner });
  }

  const lateOutline = await call(learning(late.id), 200, { actor: learner });
  assert.equal(lateOutline.modules[0].state, 'OVERDUE');
  await post(review(late.id, lateOutline.modules[0].lessons[0].id), 200, admin, {});
  await call(learning(late.id) + '/lessons/' + lateOutline.modules[1].lessons[0].id, 403, { actor: learner });

  const scheduled = await call(learning(early.id), 200, { actor: learner });
  await post(review(early.id, scheduled.modules[0].lessons[0].id), 200, admin, {});
  await call(learning(early.id) + '/lessons/' + scheduled.modules[1].lessons[0].id, 403, { actor: learner });

  const archivePath = adminApi + versionPath + '/archive';
  await call(archivePath, 403, { actor: admin, method: 'PUT', body: { archived: true } });
  await call(adminApi + 'versions/' + nextVersion.id + '/archive', 409, { actor: owner, method: 'PUT', body: { archived: true } });
  const archive = await call(archivePath, 200, { actor: owner, method: 'PUT', body: { archived: true } });
  assert.ok(archive.archivedAt);
  assert.equal((await call(archivePath, 200, { actor: owner, method: 'PUT', body: { archived: true } })).archivedAt, archive.archivedAt);
  await post('batches', 409, admin, batch('Archived batch', 6, -1));
  await call(learning(enrollment.id) + '/lessons/' + arrays.id, 200, { actor: learner });
  assert.equal((await call(archivePath, 200, { actor: owner, method: 'PUT', body: { archived: false } })).archivedAt, null);
  assert.equal(await db.courseVersionEvent.count({ where: { versionId: draft.id } }), 2);
  await post('batches', 201, admin, batch('Restored batch', 6, -1));

  if (process.env.CHROMIUM_EXECUTABLE && process.env.CLASSROOM_SITE_DIR) {
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE });
    try {
      const context = await browser.newContext({ viewport: { width: 410, height: 850 } });
      await context.addCookies([{ name: 'classroom_session', value: learner.token, url: config.APP_ORIGIN }]);
      const page = await context.newPage();
      await page.goto(config.APP_ORIGIN + '/app/classroom');
      await page.locator('li').filter({ hasText: 'JAN batch' }).getByRole('link', { name: 'Open course' }).click();
      await page.getByRole('link', { name: 'Arrays reading' }).click();
      await page.getByText('Protected arrays text').waitFor();
      await page.getByRole('link', { name: 'Previous lesson' }).waitFor();
      await page.getByRole('complementary', { name: 'Chapters' }).getByRole('link', { name: 'Arrays PDF', exact: true }).click();
      const download = page.waitForEvent('download');
      await page.getByRole('link', { name: 'Download lesson PDF' }).click();
      assert.equal((await download).suggestedFilename(), 'Arrays PDF.pdf');

      await page.setViewportSize({ width: 1380, height: 850 });
      await page.goto(config.APP_ORIGIN + '/app/classroom?' + new URLSearchParams({ enrollment: enrollment.id, lesson: deferred.id }));
      const problem = page.getByRole('region', { name: 'Problem details' });
      const code = page.getByRole('textbox', { name: 'Solution code' });
      await code.waitFor();
      assert.equal(await problem.getByText('Practice brief').textContent(), 'Practice brief');
      assert.equal(await page.getByRole('button', { name: 'Submit code' }).isDisabled(), true);
      await page.getByRole('separator', { name: 'Resize problem panel' }).press('ArrowRight');
      assert.equal(await page.getByRole('separator', { name: 'Resize problem panel' }).getAttribute('aria-valuenow'), '45');
      await page.getByLabel('Language').selectOption('js');
      assert.equal(await page.getByRole('textbox', { name: 'Custom input' }).inputValue(), '41');
      await code.fill('console.log(Number(readInput()) + 1);');
      await page.getByRole('button', { name: 'Run code' }).click();
      await page.getByLabel('Program output').filter({ hasText: '42' }).waitFor();
      await page.getByText('Matches sample output', { exact: true }).waitFor();
      await code.fill('while (true) {}');
      await page.getByRole('button', { name: 'Run code' }).click();
      await page.getByText(/Execution (limit exceeded|timed out)/).waitFor();
      await code.fill('console.log("ready");');
      await page.getByRole('button', { name: 'Run code' }).click();
      await page.getByText('ready', { exact: true }).waitFor();
      assert.ok((await code.boundingBox()).x > (await problem.boundingBox()).x);
      await page.getByLabel('Language').selectOption('py');
      await code.fill('print(42)');
      await page.getByText('Draft saved in this browser', { exact: true }).waitFor();
      await page.reload();
      await code.waitFor();
      assert.equal(await page.getByLabel('Language').inputValue(), 'py');
      assert.equal(await code.textContent(), 'print(42)');
      const codeDownload = page.waitForEvent('download');
      await page.getByRole('button', { name: 'Download code' }).click();
      assert.equal((await codeDownload).suggestedFilename(), 'solution.py');
      await page.setViewportSize({ width: 410, height: 850 });
      assert.ok((await code.boundingBox()).y > (await problem.boundingBox()).y);
      await context.close();
      const staff = await browser.newContext();
      await staff.addCookies([{ name: 'classroom_session', value: owner.token, url: config.APP_ORIGIN }]);
      const dashboard = await staff.newPage();
      await dashboard.goto(config.APP_ORIGIN + '/app/admin');
      await dashboard.getByRole('heading', { name: 'Classroom administration' }).waitFor();
      await dashboard.getByText('Daily learner sign-ins').waitFor();
      assert.equal(await dashboard.getByRole('link', { name: 'My courses' }).count(), 0);
      await dashboard.getByRole('link', { name: 'Courses and batches' }).click();
      await dashboard.getByLabel('Course version').selectOption(published.id);
      await dashboard.getByText('Schedule this version').waitFor();
    } finally {
      await browser.close();
    }
  }

  await post('enrollments/' + enrollment.id + '/revoke', 200, admin);
  await post('enrollments/' + enrollment.id + '/revoke', 200, admin);
  assert.equal(await db.enrollmentEvent.count({ where: { enrollmentId: enrollment.id, action: 'REVOKED' } }), 1);
  await call(learning(enrollment.id) + '/lessons/' + arrays.id, 403, { actor: learner });
  await call(learning(enrollment.id) + '/resources/' + allowedResource.id, 403, { actor: learner });
  await call(lessonFile, 403, { actor: learner });
  await call(privateDetails.url, 403, { actor: learner });
  await post('batches/' + january.id + '/enrollments', 409, admin, { learner: learner.user.id });

  const optionalContent = structuredClone(content);
  optionalContent.modules[0].lessons[0].required = false;
  const optionalDraft = await call(adminApi + 'versions/' + nextVersion.id, 200, {
    actor: owner, method: 'PUT', body: optionalContent,
  });
  const optional = await post('versions/' + nextVersion.id + '/publish', 200, owner, { revision: optionalDraft.revision });
  const afterDeadline = await post('batches', 201, admin, {
    ...batch('Late enrollment', -6, -4), versionId: optional.id,
    modules: optional.modules.map((module, index) => ({
      moduleId: module.id, releasesAt: at(-20 + index * 16), deadlineAt: at(index ? 24 : -6),
    })),
  });
  const delayed = await grant(afterDeadline.id);
  const delayedOutline = await call(learning(delayed.id), 200, { actor: learner });
  assert.equal(delayedOutline.modules[0].state, 'OVERDUE');
  assert.equal(delayedOutline.modules[1].state, 'LOCKED');

  const other = await post('batches/' + afterDeadline.id + '/enrollments', 200, admin, { learner: outsider.user.email });
  await db.batch.update({ where: { id: afterDeadline.id }, data: { endsAt: at(-1) } });
  await db.batchModule.updateMany({ where: { batchId: afterDeadline.id }, data: { deadlineAt: at(-1) } });
  await call(learning(delayed.id), 403, { actor: learner });
  await db.enrollment.update({ where: { id: delayed.id }, data: { accessEndsAt: at(48) } });

  const renewed = await call(learning(delayed.id), 200, { actor: learner });
  assert.equal(renewed.status, 'ACTIVE');
  assert.equal(renewed.modules[0].deadlineAt, at(48));
  assert.equal(renewed.modules[1].lessons[0].open, true);
  await call(learning(delayed.id) + '/lessons/' + renewed.modules[1].lessons[0].id, 200, { actor: learner });
  const list = await call(studentApi + 'enrollments', 200, { actor: learner });
  assert.equal(list.find(item => item.id === delayed.id).endsAt, at(48));
  await call(learning(other.id), 403, { actor: outsider });

  const historicalBatch = await db.batch.create({ data: {
    versionId: optional.id, name: 'Historical start cutoff', timezone: 'Asia/Kolkata',
    startsAt: new Date('2024-01-01T23:59:59.999+05:30'), endsAt: new Date('2024-07-01T00:00:00+05:30'),
  } });
  const hidden = await db.enrollment.create({ data: {
    batchId: historicalBatch.id, userId: learner.user.id, accessEndsAt: new Date(at(48)),
  } });
  assert.ok(!(await call(studentApi + 'enrollments', 200, { actor: learner })).some(item => item.id === hidden.id));
  await call(learning(hidden.id), 404, { actor: learner });
  await call(adminApi + 'enrollments/' + hidden.id + '/progress', 200, { actor: admin });
  await db.batch.update({ where: { id: historicalBatch.id }, data: { startsAt: new Date('2024-01-02T00:00:00+05:30') } });
  assert.ok((await call(studentApi + 'enrollments', 200, { actor: learner })).some(item => item.id === hidden.id));

  await post('enrollments/' + delayed.id + '/revoke', 200, admin);
  await call(learning(delayed.id), 403, { actor: learner });
});
