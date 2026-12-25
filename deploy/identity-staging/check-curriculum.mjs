// Run in the isolated staging application container to test its restricted database role.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { db } from './dist/db.js';

const [target] = await db.$queryRaw`SELECT current_database() AS database, current_user AS role`;
assert.deepEqual(target, { database: 'classroom_stage', role: 'classroom_stage_app' });

const origin = 'http://127.0.0.1:18140';
const admin = '/api/v1/admin/curriculum/';
const learning = '/api/v1/learning/enrollments/';
const run = randomBytes(5).toString('hex');

async function fixture(role) {
  const user = await db.user.create({
    data: { role, displayName: 'Synthetic curriculum ' + role, verifiedAt: new Date() },
  });
  const token = randomBytes(32).toString('base64url');
  await db.session.create({
    data: {
      userId: user.id, tokenDigest: createHash('sha256').update(token).digest('hex'),
      expiresAt: new Date(Date.now() + 60_000),
      mfaAt: role === 'STUDENT' ? null : new Date(),
    },
  });
  return { id: user.id, cookie: 'classroom_session=' + token };
}

async function request(path, status, actor, method = 'GET', body) {
  const result = await fetch(origin + path, {
    method, headers: { Origin: origin, Cookie: actor.cookie,
      ...(body !== undefined && { 'Content-Type': 'application/json' }),
    },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  assert.equal(result.status, status, method + ' ' + path);
  return result.json();
}

try {
  const master = await fixture('SUPER_ADMIN');
  const learner = await fixture('STUDENT');
  const course = await request(admin + 'courses', 201, master, 'POST', {
    slug: 'staging-curriculum-' + run, title: 'Synthetic staging curriculum', description: 'Automated stage verification',
  });
  const versionUrl = admin + 'versions/' + course.versions[0].id;
  const lesson = title => ({ title, type: 'NOTES', description: title + ' content', required: true });
  const firstDraft = await request(versionUrl, 200, master, 'PUT', {
    revision: 0, title: course.versions[0].title, description: '', resources: [],
    modules: [{ title: 'Introduction', lessons: [lesson('Introduction')] }, { title: 'Arrays', lessons: [lesson('Arrays')] }],
  });
  const revised = await request(versionUrl, 200, master, 'PUT', {
    revision: firstDraft.revision, title: firstDraft.title, description: 'Revised', resources: [],
    modules: [{ title: 'Introduction', lessons: [lesson('Introduction')] }, { title: 'Arrays', lessons: [lesson('Arrays')] }],
  });
  const published = await request(versionUrl + '/publish', 200, master, 'POST', { revision: revised.revision });
  const next = await request(admin + 'courses/' + course.id + '/versions', 201, master, 'POST');
  assert.equal(next.number, 2);
  assert.notEqual(next.modules[0].id, published.modules[0].id);
  const time = Date.now();
  const at = hours => new Date(time + hours * 3600_000).toISOString();
  const batch = await request(admin + 'batches', 201, master, 'POST', {
    versionId: published.id, name: 'Synthetic batch', timezone: 'Asia/Kolkata', startsAt: at(-8), endsAt: at(8),
    modules: published.modules.map((module, index) => ({
      moduleId: module.id, releasesAt: at(-4 + index), deadlineAt: at(2 + index),
    })),
  });
  const entry = await request(admin + 'batches/' + batch.id + '/enrollments', 200, master, 'POST', { learner: learner.id });
  const outline = await request(learning + entry.id, 200, learner);
  const first = outline.modules[0].lessons[0].id;
  const second = outline.modules[1].lessons[0].id;
  const path = learning + entry.id + '/lessons/' + second;
  await request(path, 403, learner);
  await request(admin + 'enrollments/' + entry.id + '/lessons/' + first + '/review', 200, master, 'POST', {});
  const unlocked = await request(path, 200, learner);
  assert.equal(unlocked.description, 'Arrays content');
  await request(admin + 'enrollments/' + entry.id + '/revoke', 200, master, 'POST');
  await request(path, 403, learner);
  console.log('Staging app role verified: versioned publishing, batch creation, enrollment, prerequisite unlock and revocation.');
} finally {
  await db.$disconnect();
}
