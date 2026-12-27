import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { setTimeout } from 'node:timers/promises';
import test from 'node:test';
import { chromium } from 'playwright-core';
import { createApp } from '../dist/app.js';
import { config } from '../dist/config.js';
import { db } from '../dist/db.js';

const settings = '/api/v1/admin/organizations';
const curriculum = '/api/v1/admin/curriculum';
const institutions = '/api/v1/organizations';
const learning = '/api/v1/learning/enrollments/';
const projectUrl = config.APP_ORIGIN;

test('tenant-scoped seats, enrollment, reporting and release overrides', async t => {
  const target = new URL(config.DATABASE_URL);
  assert.equal(target.hostname, '127.0.0.1');
  assert.equal(target.pathname, '/classroom_test');
  const server = createApp({ providers: {} }).listen(config.PORT, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await db.$disconnect();
  });

  async function account(role, key) {
    const person = await db.user.create({ data: {
      role, displayName: key, email: key + '@example.test', verifiedAt: new Date(),
    } });
    const token = randomBytes(32).toString('base64url');
    await db.session.create({ data: {
      userId: person.id, tokenDigest: createHash('sha256').update(token).digest('hex'),
      expiresAt: new Date(Date.now() + 120_000), mfaAt: role === 'STUDENT' ? null : new Date(),
    } });
    return { ...person, token };
  }

  async function http(path, { actor, method = 'GET', body, origin = projectUrl } = {}) {
    const response = await fetch(projectUrl + path, {
      method, redirect: 'manual', headers: {
        Origin: origin, ...(actor && { Cookie: 'classroom_session=' + actor.token }),
        ...(body && { 'Content-Type': 'application/json' }),
      },
      ...(body && { body: JSON.stringify(body) }),
    });
    const data = response.headers.get('content-type')?.includes('application/json') ? await response.json() : null;
    return { status: response.status, data };
  }

  async function call(path, expected, options) {
    const { status, data } = await http(path, options);
    assert.equal(status, expected, options?.method + ' ' + path + ': ' + JSON.stringify(data));
    return data;
  }

  const write = (path, expected, actor, body, method = 'POST') => call(path, expected, { actor, method, body });
  const [master, platformAdmin, adminA, adminB, learnerA1, learnerA2, learnerB, direct] = await Promise.all([
    account('SUPER_ADMIN', 'institution-owner'), account('ADMIN', 'institution-platform-admin'),
    account('ORG_ADMIN', 'manager-a'), account('ORG_ADMIN', 'manager-b'),
    account('STUDENT', 'member-a-one'), account('STUDENT', 'member-a-two'),
    account('STUDENT', 'member-b'), account('STUDENT', 'direct-learner'),
  ]);

  const course = await write(curriculum + '/courses', 201, master, {
    slug: 'shared-batch-institution-test', title: 'Shared institution course', description: '',
  });
  const draft = curriculum + '/versions/' + course.versions[0].id;
  const saved = await write(draft, 200, master, {
    revision: 0, title: 'Shared institution course', description: '', resources: [],
    modules: [{ title: 'Module', lessons: [
      { title: 'Shared reading', description: 'Scope-checked body', required: true, type: 'NOTES' },
      { title: 'Supplemental', description: '', required: false, type: 'NOTES' },
    ] }],
  }, 'PUT');
  const published = await write(draft + '/publish', 200, master, { revision: saved.revision });
  const [unit] = published.modules;
  const time = Date.now();
  const at = offset => new Date(time + offset).toISOString();
  const later = 9_000;
  const batchConfig = {
    versionId: published.id, timezone: 'Asia/Kolkata', startsAt: at(-3_600_000), endsAt: at(7_200_000),
    modules: [{
      moduleId: unit.id, releasesAt: at(-600_000), deadlineAt: at(5_400_000),
      lessons: [{ lessonId: unit.lessons[0].id, releasesAt: at(later) }],
    }],
  };
  const batch = await write(curriculum + '/batches', 201, platformAdmin, { ...batchConfig, name: 'Shared JAN' });
  const otherBatch = await write(curriculum + '/batches', 201, platformAdmin, { ...batchConfig, name: 'Unassigned APR' });
  const north = await write(settings, 201, master, { name: 'North Institution', slug: 'north-institution' });
  const south = await write(settings, 201, master, { name: 'South Institution', slug: 'south-institution' });
  await write(settings, 403, platformAdmin, { name: 'Forbidden', slug: 'forbidden' });

  const add = (org, member) => write(settings + '/' + org.id + '/members', 200, master, { email: member.email });
  await add(north, adminA);
  await add(north, learnerA1);
  await add(north, learnerA2);
  await add(south, adminB);
  await add(south, learnerB);

  const orgA = institutions + '/' + north.id;
  const orgB = institutions + '/' + south.id;
  const scopedA = orgA + '/batches/' + batch.id;
  const scopedB = orgB + '/batches/' + batch.id;
  const quotaPath = org => settings + '/' + org.id + '/batches/' + batch.id + '/quota';
  await write(quotaPath(north), 403, adminA, { quota: 8 }, 'PUT');
  await write(quotaPath(north), 200, master, { quota: 1 }, 'PUT');
  await write(quotaPath(south), 200, master, { quota: 1 }, 'PUT');
  const visible = await call(institutions, 200, { actor: adminA });
  assert.deepEqual(visible.map(org => org.id), [north.id]);
  await call(institutions, 403, { actor: learnerA1 });
  await call(orgB, 404, { actor: adminA });
  await call(orgA + '/batches/' + otherBatch.id, 404, { actor: adminA });
  await write(curriculum + '/batches', 403, adminA, { ...batchConfig, name: 'Unauthorized' });
  await write(scopedA + '/enrollments', 422, adminA, { learnerId: learnerB.id });
  const race = await Promise.all([learnerA1, learnerA2].map(learner => http(scopedA + '/enrollments', {
    actor: adminA, method: 'POST', body: { learnerId: learner.id },
  })));
  assert.deepEqual(race.map(entry => entry.status).sort(), [200, 409]);
  assert.equal(race.find(entry => entry.status === 409).data.code, 'QUOTA_EXHAUSTED');
  const a = race.find(entry => entry.status === 200).data;
  const winner = a.userId === learnerA1.id ? learnerA1 : learnerA2;
  const loser = a.userId === learnerA1.id ? learnerA2 : learnerA1;
  assert.equal((await write(scopedA + '/enrollments', 200, adminA, { learnerId: winner.id })).id, a.id);
  assert.equal(await db.enrollmentEvent.count({ where: { enrollmentId: a.id } }), 1);
  const b = await write(scopedB + '/enrollments', 200, adminB, { learnerId: learnerB.id });
  const regular = await write(curriculum + '/batches/' + batch.id + '/enrollments', 200, platformAdmin, { learner: direct.id });
  const [section] = await call(scopedA + '/content-names', 200, { actor: adminA });
  const rename = { kind: 'lesson', id: section.lessons[0].id, title: 'Institution-specific lesson' };
  await write(scopedB + '/content-names', 404, adminA, rename, 'PUT');
  await write(curriculum + '/batches/' + batch.id + '/content-name', 403, adminA, rename, 'PUT');
  await write(curriculum + '/batches/' + batch.id + '/content-name', 200, platformAdmin,
    { kind: 'section', id: section.id, title: 'Batch section name' }, 'PUT');
  await write(scopedA + '/content-names', 200, adminA, rename, 'PUT');
  const outline = (actor, enrollment) => call('/api/v1/learning/enrollments/' + enrollment.id, 200, { actor });
  assert.equal((await outline(winner, a)).modules[0].lessons[0].title, rename.title);
  assert.equal((await outline(learnerB, b)).modules[0].lessons[0].title, section.lessons[0].title);
  assert.equal((await outline(direct, regular)).modules[0].title, 'Batch section name');

  const roster = await call(scopedA, 200, { actor: adminA });
  assert.deepEqual(roster.enrollments.map(item => item.userId), [winner.id]);
  assert.deepEqual(roster.eligible.map(item => item.id), [loser.id]);
  assert.deepEqual([roster.active, roster.revoked, roster.consumed, roster.remaining], [1, 0, 1, 0]);

  const filtered = await call(scopedA + '?pageSize=1&q=' + encodeURIComponent(winner.displayName.toUpperCase()), 200, { actor: adminA });
  assert.equal(filtered.enrolledPage.total, 1);
  assert.equal(filtered.enrollments[0].userId, winner.id);
  assert.equal(filtered.eligiblePage.total, 1);
  const excluded = await call(scopedA + '?q=' + learnerB.displayName + '&eligibleQ=' + learnerB.displayName, 200, { actor: adminA });
  assert.deepEqual(excluded.enrollments, []);
  assert.deepEqual(excluded.eligible, []);
  assert.equal((await call(scopedA + '?q=%25', 200, { actor: adminA })).enrolledPage.total, 0);
  await call(scopedA + '?pageSize=101', 400, { actor: adminA });
  await call(scopedA + '?status=revoked', 200, { actor: adminA });

  const report = () => call(orgA, 200, { actor: adminA });
  const metrics = async () => (await report()).batches.find(item => item.batch.id === batch.id).metrics;
  const daily = scopedA + '/activity';
  const exportPath = scopedA + '/roster-export';
  await call(scopedB + '/activity', 404, { actor: adminA });
  await write(scopedB + '/roster-export', 404, adminA);
  await call(daily, 403, { actor: learnerB });
  assert.deepEqual(await metrics(), {
    batchId: batch.id, enrolled: 1, active: 0, inactive: 0, never: 1,
    dailyLogin: 0, dailyLearning: 0, completionPercent: 0,
  });

  await db.loginActivity.create({ data: {
    userId: winner.id, method: 'PASSWORD', createdAt: new Date(time - 15 * 86_400_000),
  } });
  assert.equal((await metrics()).inactive, 1);
  await db.loginActivity.createMany({
    data: [winner, winner, learnerB, direct].map(user => ({ userId: user.id, method: 'PASSWORD' })),
  });
  const [shared, supplemental] = roster.lessons;
  const release = scopedA + '/lessons/' + shared.id + '/release';
  await write(scopedB + '/lessons/' + shared.id + '/release', 404, adminA, { releasesAt: at(3_600_000) }, 'PUT');
  await write(release, 422, adminA, { releasesAt: at(1000) }, 'PUT');
  await write(release, 422, adminA, { releasesAt: at(5_400_000) }, 'PUT');
  await write(release, 200, adminA, { releasesAt: at(3_600_000) }, 'PUT');
  await write(release, 200, adminA, { releasesAt: at(3_600_000) }, 'PUT');
  assert.equal(await db.organizationEvent.count({ where: { organizationId: north.id, action: 'RELEASE_SET' } }), 1);

  const learnerLesson = enrollment => learning + enrollment.id + '/lessons/' + shared.id;
  const checklist = enrollment => scopedA + '/enrollments/' + enrollment.id;
  await call(checklist(b) + '/progress', 404, { actor: adminA });
  await write(checklist(b) + '/revoke', 404, adminA);
  await call(learning + a.id + '/lessons/' + supplemental.id + '/visit', 204, { actor: winner, method: 'POST' });
  await call(learning + a.id + '/lessons/' + supplemental.id + '/note', 200, {
    actor: winner, method: 'PUT', body: { note: 'Private study note must stay private' },
  });
  await write(curriculum + '/enrollments/' + a.id + '/lessons/' + supplemental.id + '/review', 200, platformAdmin, {});
  const progress = await call(checklist(a) + '/progress', 200, { actor: adminA });
  assert.equal(progress.activity.loginStatus, 'ACTIVE');
  const [untouched, viewed] = progress.modules[0].lessons;
  assert.equal(untouched.firstOpenedAt, null);
  assert.ok(viewed.firstOpenedAt && viewed.lastOpenedAt && viewed.completedAt);
  assert.doesNotMatch(JSON.stringify(progress), /Private study note|noteUpdatedAt|assetRef|reviewerId/);
  const exportedProgress = await fetch(projectUrl + checklist(a) + '/progress-export', {
    method: 'POST', headers: { Origin: projectUrl, Cookie: 'classroom_session=' + adminA.token },
  });
  assert.equal(exportedProgress.status, 200);
  assert.equal(exportedProgress.headers.get('cache-control'), 'no-store');
  const progressCsv = await exportedProgress.text();
  assert.match(progressCsv, /First opened|Shared reading/);
  assert.doesNotMatch(progressCsv, /Private study note|@example.test|Scope-checked body/);
  await write(checklist(b) + '/progress-export', 404, adminA);

  const today = (await call(daily, 200, { actor: adminA })).days;
  assert.equal(today.length, 14);
  assert.equal(today.at(-1).login, 1);
  assert.equal(today.at(-1).learning, 1);
  assert.equal((await metrics()).active, 1);
  assert.equal((await metrics()).dailyLearning, 1);

  const maliciousName = ' =1+"untrusted"';
  await db.user.update({ where: { id: winner.id }, data: { displayName: maliciousName } });
  const download = await fetch(projectUrl + exportPath, {
    method: 'POST', headers: { Origin: projectUrl, Cookie: 'classroom_session=' + adminA.token },
  });
  assert.equal(download.status, 200);
  assert.match(download.headers.get('content-type'), /^text\/csv/);
  assert.equal(download.headers.get('cache-control'), 'no-store');
  assert.match(download.headers.get('content-disposition'), /attachment/);
  const csv = await download.text();
  assert.ok(csv.includes(a.id) && csv.includes("\"' =1+\"\"untrusted\"\"\""));
  assert.ok(!csv.includes(b.id) && !csv.includes(regular.id) && !csv.includes('@example.test'));
  assert.equal(await db.organizationEvent.count({ where: {
    organizationId: north.id, targetId: batch.id, actorId: adminA.id, action: 'REPORT_EXPORTED',
  } }), 1);
  await db.user.update({ where: { id: winner.id }, data: { displayName: winner.displayName } });
  await call(exportPath, 403, { actor: adminA, method: 'POST', origin: 'https://other.example.test' });
  await setTimeout(Math.max(0, time + later - Date.now() + 50));
  await call(learnerLesson(a), 403, { actor: winner });
  await call(learnerLesson(b), 200, { actor: learnerB });
  await call(learnerLesson(regular), 200, { actor: direct });
  await write(release, 422, adminA, { releasesAt: at(4_000_000) }, 'PUT');
  await write(curriculum + '/enrollments/' + a.id + '/lessons/' + shared.id + '/review', 403, platformAdmin, {});

  if (process.env.CHROMIUM_EXECUTABLE && process.env.CLASSROOM_SITE_DIR) {
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE });
    try {
      const context = await browser.newContext({ viewport: { width: 420, height: 850 } });
      await context.addCookies([{ name: 'classroom_session', value: adminA.token, url: projectUrl }]);
      const page = await context.newPage();
      const dashboard = await page.goto(projectUrl + '/app/organizations');
      assert.equal(dashboard.status(), 200);
      await page.getByRole('heading', { name: 'Institution dashboard' }).waitFor({ timeout: 6000 });
      await page.getByRole('combobox', { name: /^Institution/ }).selectOption(north.id, { timeout: 6000 });
      await page.getByRole('heading', { name: 'Batch overview' }).waitFor();
      await page.getByRole('combobox', { name: /^Authorized batch/ }).selectOption(batch.id, { timeout: 6000 });
      await page.getByText('1/1 seats used', { exact: false }).waitFor();
      assert.equal(await page.getByText(learnerB.displayName, { exact: true }).count(), 0);
      await page.getByRole('button', { name: 'View progress' }).click();
      await page.getByRole('cell', { name: rename.title }).waitFor();
      await page.getByRole('heading', { name: 'Daily activity' }).waitFor();
      const downloadPromise = page.waitForEvent('download');
      await page.getByRole('button', { name: 'Download roster CSV' }).click();
      assert.equal((await downloadPromise).suggestedFilename(), 'institution-batch-roster.csv');
    } finally {
      await browser.close();
    }
  }

  await write(checklist(a) + '/revoke', 200, adminA);
  await write(checklist(a) + '/revoke', 200, adminA);
  const used = await call(scopedA, 200, { actor: adminA });
  assert.deepEqual([used.active, used.revoked, used.remaining], [0, 1, 0]);
  assert.equal((await metrics()).enrolled, 0);
  assert.ok((await call(daily, 200, { actor: adminA })).days.every(row => row.login === 0 && row.learning === 0));
  await write(quotaPath(north), 409, master, { quota: 0 }, 'PUT');
  await write(scopedA + '/enrollments', 409, adminA, { learnerId: loser.id });
  assert.equal(await db.enrollmentEvent.count({ where: { enrollmentId: a.id, action: 'REVOKED' } }), 1);
  await write(settings + '/' + south.id + '/members/' + learnerB.id, 204, master, undefined, 'DELETE');
  await call(learnerLesson(b), 403, { actor: learnerB });
  await call(learnerLesson(regular), 200, { actor: direct });
  await write(settings + '/' + north.id + '/members/' + adminA.id, 204, master, undefined, 'DELETE');
  await call(scopedA, 404, { actor: adminA });
  await call(daily, 404, { actor: adminA });
  await write(exportPath, 404, adminA);
});
