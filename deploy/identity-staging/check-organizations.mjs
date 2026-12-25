// Run in the private staging app container. This probe writes only stage fixtures.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { db } from './dist/db.js';

const [target] = await db.$queryRaw`SELECT current_database() AS database, current_user AS role`;
assert.deepEqual(target, { database: 'classroom_stage', role: 'classroom_stage_app' });
const testId = randomBytes(5).toString('hex');
const origin = 'http://127.0.0.1:18140';
const admin = '/api/v1/admin/';
const orgApi = '/api/v1/organizations/';

async function fixture(role, label) {
  const email = label + '-' + testId + '@example.test';
  const user = await db.user.create({ data: { role, email, displayName: 'Synthetic ' + label, verifiedAt: new Date() } });
  const token = randomBytes(32).toString('base64url');
  await db.session.create({ data: {
    userId: user.id, tokenDigest: createHash('sha256').update(token).digest('hex'),
    expiresAt: new Date(Date.now() + 75_000), mfaAt: role === 'STUDENT' ? null : new Date(),
  } });
  return { ...user, cookie: 'classroom_session=' + token };
}

async function request(path, status, actor, method = 'GET', body) {
  const response = await fetch(origin + path, { method, headers: {
    Origin: origin, Cookie: actor.cookie, ...(body && { 'Content-Type': 'application/json' }),
  }, ...(body && { body: JSON.stringify(body) }) });
  assert.equal(response.status, status, method + ' ' + path);
  const format = response.headers.get('content-type') ?? '';
  if (format.includes('text/csv')) return response.text();
  return format.includes('application/json') ? response.json() : null;
}

try {
  const owner = await fixture('SUPER_ADMIN', 'org-probe-owner');
  const managerA = await fixture('ORG_ADMIN', 'org-probe-north');
  const managerB = await fixture('ORG_ADMIN', 'org-probe-south');
  const learnerA = await fixture('STUDENT', 'org-probe-learner-north');
  const learnerB = await fixture('STUDENT', 'org-probe-learner-south');
  const course = await request(admin + 'curriculum/courses', 201, owner, 'POST', {
    slug: 'organization-stage-' + testId, title: 'Synthetic organization probe', description: '',
  });
  const version = admin + 'curriculum/versions/' + course.versions[0].id;
  const draft = await request(version, 200, owner, 'PUT', {
    revision: 0, title: course.versions[0].title, description: '', resources: [],
    modules: [{ title: 'Stage module', lessons: [{ title: 'Shared lesson', description: '', type: 'NOTES', required: true }] }],
  });
  const published = await request(version + '/publish', 200, owner, 'POST', { revision: draft.revision });
  const now = Date.now();
  const at = minutes => new Date(now + minutes * 60_000).toISOString();
  const batch = await request(admin + 'curriculum/batches', 201, owner, 'POST', {
    versionId: published.id, name: 'Synthetic shared batch', timezone: 'Asia/Kolkata', startsAt: at(-20), endsAt: at(60),
    modules: [{ moduleId: published.modules[0].id, releasesAt: at(-10), deadlineAt: at(40),
      lessons: [{ lessonId: published.modules[0].lessons[0].id, releasesAt: at(5) }] }],
  });
  async function org(label, manager, learner) {
    const row = await request(admin + 'organizations', 201, owner, 'POST', {
      slug: 'stage-' + label + '-' + testId, name: 'Synthetic ' + label + ' institution',
    });
    const settings = admin + 'organizations/' + row.id;
    await request(settings + '/members', 200, owner, 'POST', { email: manager.email });
    await request(settings + '/members', 200, owner, 'POST', { email: learner.email });
    await request(settings + '/batches/' + batch.id + '/quota', 200, owner, 'PUT', { quota: 1 });
    const path = orgApi + row.id + '/batches/' + batch.id;
    const enrollment = await request(path + '/enrollments', 200, manager, 'POST', { learnerId: learner.id });
    return { id: row.id, settings, path, enrollment };
  }
  const north = await org('north', managerA, learnerA);
  const south = await org('south', managerB, learnerB);
  const a = await request(north.path, 200, managerA);
  const b = await request(south.path, 200, managerB);
  assert.equal(a.enrollments.length, 1);
  assert.equal(a.enrollments[0].userId, learnerA.id);
  assert.equal(a.remaining, 0);
  await request(south.path, 404, managerA);
  await request(north.path + '/enrollments/' + south.enrollment.id + '/progress', 404, managerA);
  await db.loginActivity.createMany({
    data: [learnerA, learnerA, learnerB].map(item => ({ userId: item.id, method: 'PASSWORD' })),
  });
  const dashboard = await request(orgApi + north.id, 200, managerA);
  assert.equal(dashboard.batches[0].metrics.enrolled, 1);
  assert.equal(dashboard.batches[0].metrics.dailyLogin, 1);
  const trend = await request(north.path + '/activity', 200, managerA);
  assert.equal(trend.days.length, 14);
  assert.equal(trend.days.at(-1).login, 1);
  await request(south.path + '/activity', 404, managerA);
  await request(south.path + '/roster-export', 404, managerA, 'POST');
  const csv = await request(north.path + '/roster-export', 200, managerA, 'POST');
  assert.ok(csv.includes(north.enrollment.id) && !csv.includes(south.enrollment.id));
  assert.equal(await db.organizationEvent.count({ where: {
    organizationId: north.id, actorId: managerA.id, action: 'REPORT_EXPORTED',
  } }), 1);
  const report = await request(north.path + '/enrollments/' + north.enrollment.id + '/progress', 200, managerA);
  assert.equal(report.activity.loginStatus, 'ACTIVE');
  assert.equal(report.modules[0].lessons[0].firstOpenedAt, null);

  const lesson = a.lessons[0];
  await request(north.path + '/lessons/' + lesson.id + '/release', 200, managerA, 'PUT', { releasesAt: at(15) });
  const learnerRoute = '/api/v1/learning/enrollments/';
  const scoped = await request(learnerRoute + north.enrollment.id, 200, learnerA);
  const shared = await request(learnerRoute + south.enrollment.id, 200, learnerB);
  assert.equal(scoped.modules[0].lessons[0].releasesAt, at(15));
  assert.equal(shared.modules[0].lessons[0].releasesAt, b.lessons[0].releasesAt);
  await request(north.settings + '/members/' + learnerA.id, 204, owner, 'DELETE');
  await request(learnerRoute + north.enrollment.id, 403, learnerA);
  await request(learnerRoute + south.enrollment.id, 200, learnerB);
  await request('/app/organizations', 200, managerA);
  console.log('Staging institution smoke passed: restricted database role, quota, activity, isolated progress and audited CSV, release overrides and revocation.');
} finally {
  await db.$disconnect();
}
