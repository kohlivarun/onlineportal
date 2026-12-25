// Creates synthetic fixtures only in the private staging database.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { db } from './dist/db.js';

const origin = 'http://127.0.0.1:18140';

async function actor(displayName, staff = false) {
  const user = await db.user.create({ data: {
    displayName, verifiedAt: new Date(), role: staff ? 'ADMIN' : 'STUDENT',
  } });
  const token = randomBytes(32).toString('base64url');
  await db.session.create({ data: {
    userId: user.id, tokenDigest: createHash('sha256').update(token).digest('hex'),
    expiresAt: new Date(Date.now() + 60_000), mfaAt: staff ? new Date() : null,
  } });
  return { id: user.id, cookie: 'classroom_session=' + token };
}

async function request(path, status, user, method = 'GET', body) {
  const response = await fetch(origin + path, {
    redirect: 'manual', method, headers: { Origin: origin, Cookie: user.cookie, ...(body && { 'Content-Type': 'application/json' }) },
    ...(body && { body: JSON.stringify(body) }),
  });
  assert.equal(response.status, status, method + ' ' + path);
  return response.headers.get('content-type')?.includes('application/json') ? response.json() : null;
}

try {
  const [target] = await db.$queryRaw`SELECT current_database() AS database, current_user AS role`;
  assert.deepEqual(target, { database: 'classroom_stage', role: 'classroom_stage_app' });
  const learner = await actor('Synthetic calendar learner');
  const outsider = await actor('Synthetic calendar outsider');
  const staff = await actor('Synthetic calendar admin', true);
  const now = Date.now();
  const at = minutes => new Date(now + minutes * 60_000);
  const course = await db.course.create({ data: {
    slug: 'phase4-calendar-' + randomBytes(5).toString('hex'),
    versions: { create: { title: 'Synthetic calendar course', description: '', number: 1, publishedAt: at(-60) } },
  }, include: { versions: { select: { id: true } } } });
  const batch = await db.batch.create({ data: {
    versionId: course.versions[0].id, name: 'Synthetic calendar batch', timezone: 'Asia/Kolkata',
    startsAt: at(-30), endsAt: at(60),
  } });
  const enrollment = await db.enrollment.create({ data: { batchId: batch.id, userId: learner.id } });
  const admin = '/api/v1/admin/engagement/batches/' + batch.id + '/events';
  const learning = '/api/v1/learning';
  const enrollmentPath = learning + '/enrollments/' + enrollment.id;
  const calendar = learning + '/calendar?' + new URLSearchParams({
    enrollmentId: enrollment.id, from: at(-60).toISOString(), to: at(120).toISOString(),
  });
  const event = await request(admin, 201, staff, 'POST', {
    kind: 'ANNOUNCEMENT', title: 'Synthetic staging notice', description: 'A test announcement.',
    startsAt: at(-1).toISOString(), endsAt: at(15).toISOString(),
  });
  await request('/app/calendar', 200, learner);
  assert.equal((await request(calendar, 200, learner)).entries.some(item => item.eventId === event.id), false);
  await request(admin + '/' + event.id + '/publish', 200, staff, 'POST');
  assert.equal((await request(calendar, 200, learner)).entries.some(item => item.eventId === event.id), true);
  await request(calendar, 404, outsider);
  const unread = await request(enrollmentPath + '/announcements', 200, learner);
  assert.equal(unread.announcements[0].readAt, null);
  const receiptPath = enrollmentPath + '/events/' + event.id + '/read';
  const receipt = await request(receiptPath, 200, learner, 'POST');
  assert.ok(receipt.readAt);
  assert.deepEqual(await request(receiptPath, 200, learner, 'POST'), receipt);
  assert.equal((await request(learning + '/activity', 200, learner)).current, 0);
  await request(admin + '/' + event.id + '/cancel', 200, staff, 'POST');
  assert.deepEqual((await request(enrollmentPath + '/announcements', 200, learner)).announcements, []);
  console.log('Staging calendar smoke passed: restricted role, publication, ownership denial, receipts, cancellation and activity.');
} finally {
  await db.$disconnect();
}
