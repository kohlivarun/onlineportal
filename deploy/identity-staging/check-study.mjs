// Creates fixtures only in the private staging database.
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { db } from './dist/db.js';

const [target] = await db.$queryRaw`SELECT current_database() AS database, current_user AS role`;
assert.deepEqual(target, { database: 'classroom_stage', role: 'classroom_stage_app' });
const origin = 'http://127.0.0.1:18140';

async function learner(label) {
  const user = await db.user.create({ data: { displayName: label, verifiedAt: new Date() } });
  const token = randomBytes(32).toString('base64url');
  await db.session.create({ data: {
    userId: user.id, tokenDigest: createHash('sha256').update(token).digest('hex'),
    expiresAt: new Date(Date.now() + 60_000),
  } });
  return { id: user.id, cookie: 'classroom_session=' + token };
}

async function request(path, status, actor, method = 'GET', body) {
  const response = await fetch(origin + path, {
    method, headers: { Origin: origin, Cookie: actor.cookie, ...(body && { 'Content-Type': 'application/json' }) },
    ...(body && { body: JSON.stringify(body) }),
  });
  assert.equal(response.status, status, method + ' ' + path);
  return response.headers.get('content-type')?.includes('application/json') ? response.json() : null;
}

try {
  const owner = await learner('Synthetic study learner');
  const outsider = await learner('Synthetic outside learner');
  const now = Date.now();
  const at = minutes => new Date(now + minutes * 60_000);
  const course = await db.course.create({ data: {
    slug: 'phase3-stage-study-' + randomBytes(5).toString('hex'),
    versions: { create: {
      title: 'Synthetic study course', description: '', number: 1, publishedAt: at(-60),
      modules: { create: {
        title: 'Stage module', position: 0, lessons: { create: [
          { title: 'Synthetic reading', description: '', type: 'NOTES', required: true, position: 0 },
          { title: 'Synthetic video', description: '', type: 'VIDEO', required: false, position: 1,
            durationSeconds: 120, assetRef: 'synthetic-vdocipher-stage' },
        ] },
      } },
    } },
  }, include: { versions: { include: { modules: { include: { lessons: { orderBy: { position: 'asc' } } } } } } } });
  const version = course.versions[0];
  const [module] = version.modules;
  const batch = await db.batch.create({ data: {
    versionId: version.id, name: 'Synthetic study batch', timezone: 'Asia/Kolkata', startsAt: at(-30), endsAt: at(60),
  } });
  const release = await db.batchModule.create({ data: {
    batchId: batch.id, versionId: version.id, moduleId: module.id, releasesAt: at(-20), deadlineAt: at(40),
  } });
  const scheduled = [];
  for (const lesson of module.lessons) {
    scheduled.push(await db.batchLesson.create({ data: {
      batchId: batch.id, batchModuleId: release.id, moduleId: module.id, lessonId: lesson.id, releasesAt: at(-20),
    } }));
  }
  const enrollment = await db.enrollment.create({ data: { userId: owner.id, batchId: batch.id } });
  const base = '/api/v1/learning/enrollments/' + enrollment.id;
  const reading = base + '/lessons/' + scheduled[0].id;
  const video = base + '/lessons/' + scheduled[1].id;

  await request(reading + '/visit', 204, owner, 'POST');
  await request(reading + '/study', 200, owner, 'PUT', { note: 'Private staging test note', revision: 'UNDERSTOOD' });
  assert.equal((await request(reading + '/study', 200, owner)).note, 'Private staging test note');
  assert.equal((await request(base + '/study', 200, owner)).find(item => item.id === scheduled[0].id).revision, 'UNDERSTOOD');
  await request(reading + '/study', 404, outsider);
  const outline = await request(base, 200, owner);
  assert.equal(outline.modules[0].doneCount, 0);
  const media = await request(video, 200, owner);
  assert.equal('assetRef' in media, false);
  if (!process.env.VDOCIPHER_API_SECRET) await request(video + '/playback', 503, owner, 'POST');

  await request(reading + '/note', 200, owner, 'PUT', { note: null });
  assert.equal((await request(reading + '/study', 200, owner)).note, null);
  console.log('Staging study smoke passed: private notes, revision, resume record, and separation from completion.');
  console.log('Live VdoCipher configured:', Boolean(process.env.VDOCIPHER_API_SECRET));
} finally {
  await db.$disconnect();
}
