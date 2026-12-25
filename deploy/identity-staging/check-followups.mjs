// Uses only synthetic fixtures in the private staging database.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { db } from './dist/db.js';

const origin = 'http://127.0.0.1:18140';
const stem = randomBytes(6).toString('hex');
const now = Date.now();
const at = minutes => new Date(now + minutes * 60_000);

async function actor(role, label) {
  const user = await db.user.create({ data: { role, displayName: label, verifiedAt: at(-120) } });
  const token = randomBytes(32).toString('base64url');
  await db.session.create({ data: {
    userId: user.id, tokenDigest: createHash('sha256').update(token).digest('hex'),
    expiresAt: at(2), mfaAt: role === 'STUDENT' ? null : new Date(),
  } });
  return { id: user.id, cookie: 'classroom_session=' + token };
}

async function request(path, status, user, method = 'GET', body) {
  const response = await fetch(origin + path, {
    method, redirect: 'manual', headers: { Origin: origin, Cookie: user.cookie,
      ...(body && { 'Content-Type': 'application/json' }) },
    ...(body && { body: JSON.stringify(body) }),
  });
  const json = response.headers.get('content-type')?.includes('application/json');
  const data = json ? await response.json() : null;
  assert.equal(response.status, status, method + ' ' + path + ' ' + JSON.stringify(data));
  return json ? data : response;
}

try {
  const [target] = await db.$queryRaw`SELECT current_database() AS name, current_user AS role`;
  assert.deepEqual(target, { name: 'classroom_stage', role: 'classroom_stage_app' });
  const [master, manager, student, other] = await Promise.all([
    actor('SUPER_ADMIN', 'Synthetic archive admin'), actor('ORG_ADMIN', 'Synthetic institution admin'),
    actor('STUDENT', 'Synthetic institution learner'), actor('STUDENT', 'Synthetic direct learner'),
  ]);
  const course = await db.course.create({ data: {
    slug: 'followups-' + stem,
    versions: { create: { title: 'Synthetic follow-up course', number: 1, description: '', publishedAt: at(-180),
      resources: { create: { title: 'Synthetic private PDF', type: 'PDF', position: 0, reference: 'staging-probe.pdf' } },
    } },
  }, include: { versions: { include: { resources: true } } } });
  const version = course.versions[0];
  const batch = await db.batch.create({ data: { name: 'Synthetic reused batch', versionId: version.id, timezone: 'Asia/Kolkata',
    startsAt: at(-80), endsAt: at(80) } });
  const organization = await db.organization.create({ data: { slug: 'followup-org-' + stem, name: 'Synthetic follow-up institution' } });
  await db.organizationMember.createMany({ data: [manager, student].map(row => ({ userId: row.id, organizationId: organization.id })) });
  await db.organizationBatch.create({ data: { organizationId: organization.id, batchId: batch.id, quota: 2 } });
  const enrollment = await db.enrollment.create({ data: { userId: student.id, batchId: batch.id, organizationId: organization.id, grantedAt: at(-60) } });
  const direct = await db.enrollment.create({ data: { userId: other.id, batchId: batch.id, grantedAt: at(-60) } });
  const studentPath = '/api/v1/learning/enrollments/' + enrollment.id;
  const resource = await request(studentPath + '/resources/' + version.resources[0].id, 200, student);
  const pdf = await request(resource.url, 200, student);
  assert.match(await pdf.text(), /^%PDF-/);
  assert.equal(pdf.headers.get('cache-control'), 'private, no-store');
  await request(resource.url, 404, other);

  const archive = '/api/v1/admin/curriculum/versions/' + version.id + '/archive';
  assert.ok((await request(archive, 200, master, 'PUT', { archived: true })).archivedAt);
  await request(studentPath, 200, student);
  assert.equal((await request(archive, 200, master, 'PUT', { archived: false })).archivedAt, null);
  const institution = '/api/v1/organizations/' + organization.id + '/batches/' + batch.id;
  const roster = await request(institution + '?pageSize=1&q=' + encodeURIComponent('institution learner'), 200, manager);
  assert.equal(roster.enrolledPage.total, 1);
  const csv = await request(institution + '/enrollments/' + enrollment.id + '/progress-export', 200, manager, 'POST');
  assert.match(await csv.text(), /Reviewed \(UTC\)/);
  await request(institution + '/enrollments/' + direct.id + '/progress-export', 404, manager, 'POST');

  const events = '/api/v1/admin/engagement/batches/' + batch.id + '/events';
  const notice = await request(events, 201, master, 'POST', {
    kind: 'ANNOUNCEMENT', title: 'Synthetic scoped announcement', description: '',
    targetOrganizationId: organization.id, startsAt: at(-10).toISOString(), endsAt: at(50).toISOString(),
  });
  await request(events + '/' + notice.id + '/publish', 200, master, 'POST');
  assert.equal((await request('/api/v1/learning/notifications', 200, student)).announcements[0]?.id, notice.id);
  assert.equal((await request('/api/v1/learning/notifications', 200, other)).announcements.length, 0);
  await request(studentPath + '/events/' + notice.id + '/read', 200, student, 'POST');
  console.log('Follow-up staging checks passed: protected file, archive and restore, scoped export and announcements.');
} finally {
  await db.$disconnect();
}
