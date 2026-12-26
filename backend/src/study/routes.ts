import { Router, type Request } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { sameOrigin, requireSession } from '../auth/access.js';
import { accessibleStudyLessons, dashboardStudy } from '../curriculum/access.js';
import { RevisionStatus } from '../generated/prisma/client.js';
import { ApiError } from '../errors.js';
import { markCovered, markOpened, readStudy, samplePlayback, startPlayback, updateStudy } from './service.js';
import type { PlaybackProvider } from './video.js';

const id = z.uuid();
const note = z.string().trim().max(4000).nullable().transform(value => value || null);
const revision = z.enum(RevisionStatus);
const sample = z.object({
  playbackId: id,
  sequence: z.number().int().min(1).max(1_000_000),
  position: z.number().int().min(0).max(28800),
  continuous: z.boolean(),
}).strict();

async function context(req: Request) {
  const session = await requireSession(req);
  return [session.userId, id.parse(req.params.enrollmentId), id.parse(req.params.lessonId)] as const;
}

export function studyRoutes(video?: PlaybackProvider) {
  const router = Router();
  const limited = (windowMs: number, limit: number) => rateLimit({
    windowMs, limit, standardHeaders: 'draft-8', legacyHeaders: false,
    handler: (_req, _res, next) => next(new ApiError(429, 'RATE_LIMITED', 'Try again in a few minutes.')),
  });
  const tickets = limited(5 * 60_000, 30);
  const events = limited(60_000, 120);
  const lesson = '/enrollments/:enrollmentId/lessons/:lessonId';
  router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

  router.get('/study/dashboard', async (req, res) => {
    const session = await requireSession(req);
    res.json(await dashboardStudy(session.userId, id.optional().parse(req.query.enrollmentId)));
  });
  router.get('/enrollments/:enrollmentId/study', async (req, res) => {
    const session = await requireSession(req);
    res.json(await accessibleStudyLessons(id.parse(req.params.enrollmentId), session.userId));
  });
  router.get(lesson + '/study', async (req, res) => {
    res.json(await readStudy(...await context(req)));
  });
  router.put(lesson + '/study', sameOrigin, async (req, res) => {
    const args = await context(req);
    const changes = z.object({ note, revision }).strict().parse(req.body);
    res.json(await updateStudy(...args, changes));
  });
  router.put(lesson + '/note', sameOrigin, async (req, res) => {
    const args = await context(req);
    const changes = z.object({ note }).strict().parse(req.body);
    const updated = await updateStudy(...args, changes);
    res.json({ note: updated.note, noteUpdatedAt: updated.noteUpdatedAt });
  });
  router.put(lesson + '/revision', sameOrigin, async (req, res) => {
    const args = await context(req);
    const changes = z.object({ revision }).strict().parse(req.body);
    const updated = await updateStudy(...args, changes);
    res.json({ revision: updated.revision });
  });
  router.post(lesson + '/covered', sameOrigin, events, async (req, res) => {
    await markCovered(...await context(req));
    res.sendStatus(204);
  });
  router.post(lesson + '/visit', sameOrigin, events, async (req, res) => {
    await markOpened(...await context(req));
    res.sendStatus(204);
  });
  router.post(lesson + '/playback', sameOrigin, tickets, async (req, res) => {
    res.json(await startPlayback(...await context(req), video));
  });
  router.post(lesson + '/playback/sample', sameOrigin, events, async (req, res) => {
    const args = await context(req);
    await samplePlayback(...args, sample.parse(req.body));
    res.sendStatus(204);
  });
  return router;
}
