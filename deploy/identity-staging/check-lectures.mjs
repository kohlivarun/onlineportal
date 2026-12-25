// Run in the private staging app container. Writes synthetic staging fixtures only.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { unzipSync, zipSync, strFromU8, strToU8 } from 'fflate';
import { workbookMime } from './dist/lectures/workbook.js';
import { db } from './dist/db.js';

const origin = 'http://127.0.0.1:18140';
const at = hours => new Date(Date.now() + hours * 3_600_000);
const ticket = randomBytes(5).toString('hex');

async function actor(displayName, role = 'STUDENT') {
  const user = await db.user.create({ data: { displayName, role, verifiedAt: at(-20) } });
  const token = randomBytes(32).toString('base64url');
  await db.session.create({ data: {
    userId: user.id, tokenDigest: createHash('sha256').update(token).digest('hex'),
    expiresAt: at(0.025), mfaAt: role === 'STUDENT' ? null : new Date(),
  } });
  return { ...user, cookie: 'classroom_session=' + token };
}

async function request(path, status, user, method = 'GET', body) {
  const response = await fetch(origin + path, {
    method, headers: { Origin: origin, Cookie: user.cookie, ...(body && { 'Content-Type': 'application/json' }) },
    ...(body && { body: JSON.stringify(body) }),
  });
  const payload = response.headers.get('content-type')?.includes('application/json') ? await response.json() : null;
  assert.equal(response.status, status, method + ' ' + path + ': ' + JSON.stringify(payload));
  return payload;
}

try {
  const [target] = await db.$queryRaw`SELECT current_database() AS database, current_user AS role`;
  assert.deepEqual(target, { database: 'classroom_stage', role: 'classroom_stage_app' });
  const staff = await actor('Synthetic lecture admin', 'ADMIN');
  const learner = await actor('Synthetic shared learner');
  const outsider = await actor('Synthetic outside learner');
  const course = await db.course.create({ data: {
    slug: 'phase6-lecture-' + ticket,
    versions: { create: { number: 1, title: 'Synthetic lecture course', description: '', publishedAt: at(-20) } },
  }, include: { versions: { select: { id: true } } } });
  const batches = [];
  for (const name of ['Synthetic batch A', 'Synthetic batch B']) {
    const batch = await db.batch.create({ data: {
      name, versionId: course.versions[0].id, timezone: 'Asia/Kolkata', startsAt: at(-12), endsAt: at(12),
    } });
    batches.push(batch.id);
    await db.enrollment.create({ data: { userId: learner.id, batchId: batch.id, grantedAt: at(-8) } });
  }
  const admin = '/api/v1/admin/lectures';
  const lecture = await request(admin, 201, staff, 'POST', {
    title: 'Synthetic shared lecture', description: '', type: 'CLASSROOM', venue: 'Stage classroom',
    timezone: 'Asia/Kolkata', startsAt: at(-2).toISOString(), endsAt: at(-1).toISOString(), batchIds: batches,
  });
  const path = admin + '/' + lecture.id;
  await request(path + '/freeze', 200, staff, 'POST');
  const roster = await request(path + '/roster', 200, staff);
  assert.equal(roster.rows.length, 1);
  assert.equal(roster.rows[0].enrollments.length, 2);
  await request(path + '/roster/' + learner.id, 200, staff, 'PUT', { status: 'PRESENT', revision: 0, remarks: null });
  await request(path + '/roster/' + learner.id, 409, staff, 'PUT', { status: 'ABSENT', revision: 0, remarks: null });
  await request(path + '/complete', 200, staff, 'POST');
  const sheetPath = path + '/batches/' + batches[0];
  const template = await fetch(origin + sheetPath + '/attendance-template', {
    method: 'POST', headers: { Origin: origin, Cookie: staff.cookie },
  });
  assert.equal(template.status, 200);
  assert.match(template.headers.get('content-disposition'), /classroom-attendance\.xlsx/);
  const files = unzipSync(new Uint8Array(await template.arrayBuffer()));
  const tab = 'xl/worksheets/sheet2.xml';
  files[tab] = strToU8(strFromU8(files[tab]).replace('>PRESENT</t>', '>LATE</t>'));
  const upload = await fetch(origin + sheetPath + '/attendance-imports/preview', {
    method: 'POST', headers: { Origin: origin, Cookie: staff.cookie, 'Content-Type': workbookMime }, body: zipSync(files),
  });
  assert.equal(upload.status, 200);
  const preview = await upload.json();
  assert.equal(preview.changes.length, 1);
  const confirm = sheetPath + '/attendance-imports/' + preview.id + '/confirm';
  const committed = await request(confirm, 200, staff, 'POST');
  assert.equal(committed.changed, 1);
  assert.deepEqual(await request(confirm, 200, staff, 'POST'), committed);
  assert.equal((await request(sheetPath + '/attendance-imports', 200, staff)).rows.length, 1);
  const window = new URLSearchParams({ from: at(-48).toISOString().slice(0, 10), to: at(48).toISOString().slice(0, 10) });
  const trend = await request(admin + '/batches/' + batches[0] + '/attendance-trend?' + window, 200, staff);
  assert.equal(trend.totals.late, 1);
  const history = '/api/v1/learning/attendance';
  assert.equal((await request(history, 200, learner)).percent, 100);
  assert.deepEqual((await request(history, 200, outsider)).history, []);
  await request('/app/attendance', 200, learner);
  console.log('Shared lecture smoke passed: restricted staging role, deduplicated roster, audited attendance, stale write denial, atomic workbook import, trend and private history.');
} finally {
  await db.$disconnect();
}
