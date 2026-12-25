import { sendPrivateFile } from '../study/private-files.js';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db.js';
import { ApiError } from '../errors.js';
import { requireSession, requireStaff, sameOrigin } from '../auth/access.js';
import { createBatch, createVersion, grantEnrollment, outline, publishVersion, revokeEnrollment, saveDraft, setVersionArchive, updateBatchWindow, updateLessonRelease } from './catalog.js';
import { learnerEnrollments, learnerLesson, learnerOutline, learnerResource, learnerLessonFile, learnerResourceFile, recordReview, staffProgress } from './access.js';
import { batchInput, batchWindowInput, courseInput, draftInput, lessonReleaseInput, uuid } from './validation.js';

export function curriculumRoutes() {
  const router = Router();
  router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

  router.get('/courses', async (req, res) => {
    await requireStaff(req);
    res.json(await db.course.findMany({
      orderBy: { createdAt: 'desc' }, take: 250,
      include: { versions: { orderBy: { number: 'desc' }, take: 100 } },
    }));
  });
  router.post('/courses', sameOrigin, async (req, res) => {
    await requireStaff(req, true);
    const { slug, title, description } = courseInput.parse(req.body);
    const course = await db.course.create({
      data: { slug, versions: { create: { title, description, number: 1 } } },
      include: { versions: true },
    });
    res.status(201).json(course);
  });
  router.post('/courses/:id/versions', sameOrigin, async (req, res) => {
    await requireStaff(req, true);
    res.status(201).json(await createVersion(uuid.parse(req.params.id)));
  });
  router.get('/versions/:id', async (req, res) => {
    await requireStaff(req);
    const version = await db.courseVersion.findUnique({ where: { id: uuid.parse(req.params.id) }, include: outline });
    if (!version) throw new ApiError(404, 'NOT_FOUND', 'Course version not found.');
    res.json(version);
  });
  router.put('/versions/:id', sameOrigin, async (req, res) => {
    await requireStaff(req, true);
    res.json(await saveDraft(uuid.parse(req.params.id), draftInput.parse(req.body)));
  });
  router.post('/versions/:id/publish', sameOrigin, async (req, res) => {
    await requireStaff(req, true);
    const { revision } = z.object({ revision: z.number().int().nonnegative() }).strict().parse(req.body);
    res.json(await publishVersion(uuid.parse(req.params.id), revision));
  });
  router.put('/versions/:id/archive', sameOrigin, async (req, res) => {
    const staff = await requireStaff(req, true);
    const { archived } = z.object({ archived: z.boolean() }).strict().parse(req.body);
    res.json(await setVersionArchive(uuid.parse(req.params.id), staff.userId, archived));
  });
  router.get('/batches', async (req, res) => {
    await requireStaff(req);
    res.json(await db.batch.findMany({
      orderBy: { startsAt: 'desc' }, take: 500,
      include: { version: { select: { title: true, number: true } } },
    }));
  });
  router.post('/batches', sameOrigin, async (req, res) => {
    await requireStaff(req);
    res.status(201).json(await createBatch(batchInput.parse(req.body)));
  });
  router.get('/batches/:id/schedule', async (req, res) => {
    await requireStaff(req);
    const batch = await db.batch.findUnique({ where: { id: uuid.parse(req.params.id) }, include: {
      modules: { orderBy: { module: { position: 'asc' } }, include: { module: { select: { title: true } },
        lessons: { orderBy: { lesson: { position: 'asc' } }, include: { lesson: { select: { title: true } } } },
      } },
    } });
    if (!batch) throw new ApiError(404, 'NOT_FOUND', 'Batch not found.');
    res.json(batch);
  });
  router.patch('/batches/:id', sameOrigin, async (req, res) => {
    await requireStaff(req);
    res.json(await updateBatchWindow(uuid.parse(req.params.id), batchWindowInput.parse(req.body)));
  });
  router.put('/batches/:id/lessons/:lessonId/release', sameOrigin, async (req, res) => {
    await requireStaff(req);
    const { releasesAt } = lessonReleaseInput.parse(req.body);
    res.json(await updateLessonRelease(uuid.parse(req.params.id), uuid.parse(req.params.lessonId), releasesAt));
  });
  router.get('/batches/:id/enrollments', async (req, res) => {
    await requireStaff(req);
    const batch = await db.batch.findUnique({
      where: { id: uuid.parse(req.params.id) },
      include: {
        version: { select: { title: true, number: true } },
        learners: {
          orderBy: { grantedAt: 'desc' }, take: 100,
          include: { user: { select: { id: true, email: true, displayName: true } } },
        },
      },
    });
    if (!batch) throw new ApiError(404, 'NOT_FOUND', 'Batch not found.');
    res.json(batch);
  });
  router.post('/batches/:id/enrollments', sameOrigin, async (req, res) => {
    const staff = await requireStaff(req);
    const body = z.object({ learner: z.union([uuid, z.string().trim().regex(/^[1-9]\d{0,18}$/), z.string().trim().pipe(z.email().max(254))]) }).strict().parse(req.body);
    res.json(await grantEnrollment(uuid.parse(req.params.id), body.learner, staff.userId));
  });
  router.post('/enrollments/:id/revoke', sameOrigin, async (req, res) => {
    const staff = await requireStaff(req);
    res.json(await revokeEnrollment(uuid.parse(req.params.id), staff.userId));
  });
  router.get('/enrollments/:id/progress', async (req, res) => {
    await requireStaff(req);
    res.json(await staffProgress(uuid.parse(req.params.id)));
  });
  router.post('/enrollments/:id/lessons/:lessonId/review', sameOrigin, async (req, res) => {
    const staff = await requireStaff(req);
    z.object({}).strict().parse(req.body ?? {});
    res.json(await recordReview(uuid.parse(req.params.id), uuid.parse(req.params.lessonId), staff.userId));
  });
  return router;
}

export function learnerRoutes(privateFilesRoot?: string) {
  const router = Router();
  router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  router.get('/enrollments', async (req, res) => {
    const session = await requireSession(req);
    res.json(await learnerEnrollments(session.userId));
  });
  router.get('/enrollments/:id', async (req, res) => {
    const session = await requireSession(req);
    res.json(await learnerOutline(uuid.parse(req.params.id), session.userId));
  });
  router.get('/enrollments/:id/lessons/:lessonId', async (req, res) => {
    const session = await requireSession(req);
    res.json(await learnerLesson(uuid.parse(req.params.id), uuid.parse(req.params.lessonId), session.userId, Boolean(privateFilesRoot)));
  });
  router.get('/enrollments/:id/lessons/:lessonId/file', async (req, res) => {
    const session = await requireSession(req);
    const asset = await learnerLessonFile(uuid.parse(req.params.id), uuid.parse(req.params.lessonId), session.userId);
    await sendPrivateFile(req, res, privateFilesRoot, asset);
  });
  router.get('/enrollments/:id/resources/:resourceId/file', async (req, res) => {
    const session = await requireSession(req);
    const asset = await learnerResourceFile(uuid.parse(req.params.id), uuid.parse(req.params.resourceId), session.userId);
    await sendPrivateFile(req, res, privateFilesRoot, asset);
  });
  router.get('/enrollments/:id/resources/:resourceId', async (req, res) => {
    const session = await requireSession(req);
    res.json(await learnerResource(uuid.parse(req.params.id), uuid.parse(req.params.resourceId), session.userId, Boolean(privateFilesRoot)));
  });
  return router;
}
