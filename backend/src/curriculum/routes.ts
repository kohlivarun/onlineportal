import { rateLimit } from 'express-rate-limit';
import { libraryQuery, libraryVideoId, searchVideoLibrary, verifyLibraryVideo } from '../study/video-library.js';
import { renameContent, renameInput } from './content-names.js';
import { sendPrivateFile } from '../study/private-files.js';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db.js';
import { ApiError } from '../errors.js';
import { requireSession, requireStaff, sameOrigin } from '../auth/access.js';
import { createBatch, createVersion, grantEnrollment, outline, publishVersion, revokeEnrollment, saveDraft, setVersionArchive, updateBatchWindow, updateLessonRelease } from './catalog.js';
import { learnerEnrollments, learnerLesson, learnerOutline, learnerResource, learnerLessonFile, learnerResourceFile, recordReview, staffProgress } from './access.js';
import { enrollmentStatus } from './enrollment-window.js';
import { batchContent, saveBatchContent } from './batch-content.js';
import { batchContentInput, batchInput, batchWindowInput, courseInput, draftInput, lessonReleaseInput, uuid } from './validation.js';

export function curriculumRoutes() {
  const router = Router();
  router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

  const videoLibraryLimit = rateLimit({
    windowMs: 60_000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false,
    handler: (_req, _res, next) => next(new ApiError(429, 'RATE_LIMITED', 'Too many video lookups. Try again shortly.')),
  });
  router.use('/video-library', async (req, _res, next) => {
    await requireStaff(req, true);
    next();
  }, videoLibraryLimit);
  router.get('/video-library', async (req, res) => {
    res.json(await searchVideoLibrary(libraryQuery.parse(req.query)));
  });
  router.get('/video-library/:id', async (req, res) => {
    res.json(await verifyLibraryVideo(libraryVideoId.parse(req.params.id)));
  });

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
  router.get('/versions/:id/content-history', async (req, res) => {
    await requireStaff(req);
    const versionId = uuid.parse(req.params.id);
    const version = await db.courseVersion.findUnique({
      where: { id: versionId }, select: { publishedAt: true, revision: true },
    });
    if (!version) throw new ApiError(404, 'NOT_FOUND', 'Course version not found.');
    const entries = await db.courseContentRevision.findMany({
      where: { versionId }, orderBy: { revision: 'desc' }, select: { revision: true, editedAt: true },
    });
    res.json({ ...version, entries });
  });
  router.get('/versions/:id/content-history/:revision', async (req, res) => {
    await requireStaff(req);
    const revision = z.coerce.number().int().nonnegative().max(2147483647).parse(req.params.revision);
    const entry = await db.courseContentRevision.findUnique({
      where: { versionId_revision: { versionId: uuid.parse(req.params.id), revision } },
    });
    if (!entry) throw new ApiError(404, 'NOT_FOUND', 'Content revision not found.');
    res.json(entry);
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
      include: { version: { select: { title: true, number: true, courseId: true } } },
    }));
  });
  router.get('/batches/directory', async (req, res) => {
    await requireStaff(req);
    const courses = await db.course.findMany({
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      select: { id: true, createdAt: true, slug: true, versions: {
        orderBy: { number: 'desc' }, select: {
          title: true, batches: { orderBy: [{ startsAt: 'desc' }, { id: 'asc' }] },
        },
      } },
    });
    res.json(courses.map(course => {
      const version = { title: course.versions[0]?.title ?? course.slug, course: { createdAt: course.createdAt } };
      const batches = course.versions.flatMap(item => item.batches);
      return batches.length ? batches.map(batch => ({ ...batch, version })) : [{ key: course.id, version }];
    }).flat());
  });
  router.post('/batches', sameOrigin, async (req, res) => {
    await requireStaff(req);
    res.status(201).json(await createBatch(batchInput.parse(req.body)));
  });
  router.put('/batches/:id/content-name', sameOrigin, async (req, res) => {
    await requireStaff(req);
    res.json(await renameContent(uuid.parse(req.params.id), renameInput.parse(req.body)));
  });
  router.get('/batches/:id/content', async (req, res) => {
    await requireStaff(req);
    res.json(await batchContent(uuid.parse(req.params.id)));
  });
  router.put('/batches/:id/content', sameOrigin, async (req, res) => {
    await requireStaff(req);
    res.json(await saveBatchContent(uuid.parse(req.params.id), batchContentInput.parse(req.body)));
  });
  router.get('/batches/:id/schedule', async (req, res) => {
    await requireStaff(req);
    const batch = await db.batch.findUnique({ where: { id: uuid.parse(req.params.id) }, include: {
      modules: { where: { removedAt: null }, orderBy: { module: { position: 'asc' } }, include: { module: { select: { title: true } },
        lessons: { where: { removedAt: null }, orderBy: { lesson: { position: 'asc' } }, include: { lesson: { select: { title: true } } } },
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
  router.get('/progress', async (req, res) => {
    await requireStaff(req);
    const { batch, course, q } = z.object({
      batch: uuid.optional(), course: uuid.optional(), q: z.string().trim().max(100).optional(),
    }).strict().parse(req.query);
    const data = await db.$transaction(async tx => {
      const where = {
        ...(batch && { batchId: batch }),
        ...(course && { batch: { version: { courseId: course } } }),
        user: { role: 'STUDENT' as const, ...(q && { OR: [
          { displayName: { contains: q, mode: 'insensitive' as const } },
          { identities: { some: { provider: 'ONEAUTH' as const, subject: q } } },
        ] }) },
      };
      const rows = await tx.enrollment.findMany({
        where, take: 101, orderBy: [{ grantedAt: 'desc' }, { id: 'asc' }],
        select: { id: true, revokedAt: true, accessEndsAt: true, batchId: true,
          user: { select: { displayName: true } },
          batch: { select: { name: true, startsAt: true, endsAt: true, version: { select: { title: true } } } },
          _count: { select: { completions: { where: { lesson: { removedAt: null } } } } },
        },
      });
      const visible = rows.slice(0, 100);
      const totals = await tx.batchLesson.groupBy({
        by: ['batchId'], where: { removedAt: null, batchId: { in: [...new Set(visible.map(row => row.batchId))] } }, _count: { _all: true },
      });
      const lessonCounts = new Map(totals.map(row => [row.batchId, row._count._all]));
      const now = new Date();
      return {
        truncated: rows.length > visible.length,
        rows: visible.map(row => ({
          id: row.id, learner: row.user.displayName, batch: row.batch.name, course: row.batch.version.title,
          status: enrollmentStatus(row, now), completed: row._count.completions, total: lessonCounts.get(row.batchId) ?? 0,
        })),
      };
    }, { isolationLevel: 'RepeatableRead' });
    res.json(data);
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
