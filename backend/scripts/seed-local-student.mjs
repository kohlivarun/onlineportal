import { randomBytes } from 'node:crypto';
import { argon2id, hash } from 'argon2';
import { config } from '../dist/config.js';
import { db } from '../dist/db.js';

const loopback = new Set(['127.0.0.1', 'localhost', '[::1]']);
try {
  const target = new URL(config.DATABASE_URL);
  if (process.env.NODE_ENV === 'production' || config.ONEAUTH_ONLY ||
      !loopback.has(target.hostname) || target.pathname !== '/classroom_dev' ||
      [...target.searchParams.keys()].some(key => key !== 'sslmode')) {
    throw new Error('Use a local classroom_dev database with local password sign-in enabled.');
  }
  const password = randomBytes(18).toString('base64url');
  const passwordHash = await hash(password, { type: argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 });
  const suffix = randomBytes(5).toString('hex');
  const email = `student-${suffix}@classroom.test`;
  const now = new Date();
  const startsAt = new Date(now.getTime() - 60_000);
  const endsAt = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);

  await db.$transaction(async transaction => {
    const [connected] = await transaction.$queryRaw`SELECT current_database() AS name, host(inet_server_addr()) AS address`;
    if (connected.name !== 'classroom_dev' || !['127.0.0.1', '::1'].includes(connected.address)) {
      throw new Error('The connected database must be classroom_dev on the local PostgreSQL listener.');
    }
    const student = await transaction.user.create({ data: {
      email, displayName: 'Local Demo Student', verifiedAt: now,
      credential: { create: { passwordHash } },
    } });
    const version = await transaction.courseVersion.create({ data: {
      course: { create: { slug: `local-demo-${suffix}` } },
      number: 1, title: 'Classroom Demo Course', description: '', publishedAt: startsAt,
      modules: { create: { position: 0, title: 'Getting started', lessons: { create: [
        { position: 0, type: 'NOTES', title: 'Welcome to Classroom', required: true,
          description: 'This sample lesson is available in your local Classroom development database.' },
        { position: 1, type: 'MCQ', title: 'Arrays checkpoint', required: false,
          description: 'Sample MCQ quiz for reviewing the assessment schedule.', durationSeconds: 900 },
        { position: 2, type: 'CODING_QUESTION', title: 'Array traversal coding round', required: false,
          description: 'Sample timed coding round.', durationSeconds: 1800 },
        { position: 3, type: 'CODING_QUESTION', title: 'Rotate an array', required: false,
          description: 'Write a program that rotates an array one position to the right.' },
        { position: 4, type: 'DATA_SCIENCE_ASSIGNMENT', title: 'Explore a dataset', required: false,
          description: 'Describe the distributions of two numeric columns in a dataset.' },
      ] } } },
    }, include: { modules: { include: { lessons: true } } } });
    const batch = await transaction.batch.create({ data: {
      versionId: version.id, name: 'Local demo batch', timezone: 'UTC', startsAt, endsAt,
    } });
    const [module] = version.modules;
    const scheduled = await transaction.batchModule.create({ data: {
      batchId: batch.id, versionId: version.id, moduleId: module.id, releasesAt: startsAt, deadlineAt: endsAt,
    } });
    await transaction.batchLesson.createMany({ data: module.lessons.map(lesson => ({
      batchModuleId: scheduled.id, moduleId: module.id, batchId: batch.id, lessonId: lesson.id, releasesAt: startsAt,
    })) });
    await transaction.enrollment.create({ data: { userId: student.id, batchId: batch.id } });
  });
  console.log('Local student email:', email);
  console.log('Local student password:', password);
} catch (error) {
  console.error(error.code ? `Local student setup failed (${error.code}). Check the development database and migrations.` : error.message);
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
