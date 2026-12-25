import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { config, db } from './classroom.mjs';

const require = createRequire(new URL('../../backend/package.json', import.meta.url));
const { argon2id, hash } = require('argon2');

try {
  const target = new URL(config.DATABASE_URL);
  if (target.pathname !== '/classroom_preview' || !target.searchParams.get('host')?.startsWith('/tmp/')) {
    throw new Error('Use the isolated local Classroom preview.');
  }
  const password = randomBytes(18).toString('base64url');
  const email = `review-student-${randomBytes(5).toString('hex')}@classroom.test`;
  const passwordHash = await hash(password, { type: argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 });
  const startsAt = new Date(Date.now() - 60_000);
  const endsAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

  await db.$transaction(async transaction => {
    const [connected] = await transaction.$queryRaw`SELECT current_database() AS name, current_user AS role, inet_server_addr()::text AS address`;
    if (connected.name !== 'classroom_preview' || connected.role !== 'classroom_review_owner' || connected.address !== null) {
      throw new Error('Unexpected Classroom preview database.');
    }
    const [course] = await transaction.$queryRaw`
      SELECT module."versionId" AS id
      FROM "CourseModule" module JOIN "Lesson" lesson ON lesson."moduleId" = module.id
      WHERE lesson.type = 'NOTES' AND lesson.description <> ''
      GROUP BY module."versionId" ORDER BY count(*) DESC, module."versionId" LIMIT 1
    `;
    if (!course) throw new Error('The review database has no restored lessons with document content.');
    const modules = await transaction.courseModule.findMany({
      where: { versionId: course.id, lessons: { some: { type: 'NOTES', description: { not: '' } } } },
      include: { lessons: { where: { type: 'NOTES', description: { not: '' } }, orderBy: { position: 'asc' } } },
      orderBy: { position: 'asc' },
    });
    const student = await transaction.user.create({ data: {
      email, displayName: 'Local Review Student', verifiedAt: new Date(), credential: { create: { passwordHash } },
    } });
    const batch = await transaction.batch.create({ data: {
      versionId: course.id, name: 'Local review of restored lessons', timezone: 'UTC', startsAt, endsAt,
    } });
    for (const module of modules) {
      const scheduled = await transaction.batchModule.create({ data: {
        batchId: batch.id, versionId: course.id, moduleId: module.id, releasesAt: startsAt, deadlineAt: endsAt,
      } });
      await transaction.batchLesson.createMany({ data: module.lessons.map(lesson => ({
        batchId: batch.id, batchModuleId: scheduled.id, moduleId: module.id, lessonId: lesson.id, releasesAt: startsAt,
      })) });
    }
    await transaction.enrollment.create({ data: { userId: student.id, batchId: batch.id } });
  }, { timeout: 15_000 });
  console.log(`Email: ${email}\nPassword: ${password}`);
} catch (error) {
  console.error('Unable to provision the isolated review account.', error.code ?? error.message);
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
