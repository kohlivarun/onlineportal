import { Router, type Request } from 'express';
import { z } from 'zod';
import { requireSession, requireStaff, sameOrigin } from '../auth/access.js';
import { requireOrganizationAdmin } from '../organizations/routes.js';
import { AttendanceStatus, LectureCategory } from '../generated/prisma/client.js';
import { changeLecture, createLecture, learnerAttendance, learnerLecture, lectureBatches, lectureCalendar, lectureList, markAttendance, roster } from './service.js';

import { registerWorkbookRoutes } from './workbook-routes.js';

const id = z.uuid();
const instant = z.iso.datetime({ offset: true }).transform(value => new Date(value));
const timezone = z.string().max(80).refine(value => {
  try { new Intl.DateTimeFormat('en', { timeZone: value }); return true; }
  catch { return false; }
});
const text = (max: number) => z.string().trim().min(1).max(max);
const meeting = z.string().trim().max(2048).refine(value => {
  const url = URL.parse(value);
  return url && url.protocol === 'https:' && !url.username && !url.password && !url.port;
});
const draft = z.object({
  title: text(180), description: z.string().trim().max(4000), type: z.enum(['ONLINE', 'CLASSROOM']),
  instructor: text(120).optional(), subject: text(120).optional(), topic: text(180).optional(),
  category: z.enum(LectureCategory).default('LECTURE'), timezone, startsAt: instant, endsAt: instant,
  batchIds: z.array(id).min(1).max(20), venue: text(240).optional(), meetingUrl: meeting.optional(),
}).strict().refine(row => row.startsAt < row.endsAt && new Set(row.batchIds).size === row.batchIds.length &&
  (row.type === 'ONLINE' ? !row.venue : Boolean(row.venue) && !row.meetingUrl));
const mark = z.object({ status: z.enum(AttendanceStatus), revision: z.number().int().nonnegative().max(2147483646),
  remarks: z.string().trim().max(1000).nullable().transform(value => value || null),
}).strict();
const after = z.object({ after: id.optional() }).strict();

function privateRoutes() {
  const router = Router();
  router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  return router;
}

export function staffLectureRoutes() {
  const router = privateRoutes();
  registerWorkbookRoutes(router, false);
  router.get('/calendar', async (req, res) => {
    await requireStaff(req);
    const { from, to, batch } = z.object({ from: instant, to: instant, batch: id.optional() }).strict()
      .refine(({ from, to }) => to > from && to.getTime() - from.getTime() <= 35 * 86_400_000).parse(req.query);
    res.json(await lectureCalendar(from, to, batch));
  });
  router.get('/', async (req, res) => {
    await requireStaff(req);
    res.json(await lectureList());
  });
  router.get('/batches', async (req, res) => {
    await requireStaff(req);
    res.json(await lectureBatches());
  });
  router.post('/', sameOrigin, async (req, res) => {
    const session = await requireStaff(req);
    res.status(201).json(await createLecture(session.userId, draft.parse(req.body)));
  });
  router.get('/:id/roster', async (req, res) => {
    await requireStaff(req);
    res.json(await roster(id.parse(req.params.id), after.parse(req.query).after));
  });
  router.put('/:id/roster/:userId', sameOrigin, async (req, res) => {
    const session = await requireStaff(req);
    res.json(await markAttendance(id.parse(req.params.id), id.parse(req.params.userId), session.userId, mark.parse(req.body)));
  });
  router.post('/:id/:action', sameOrigin, async (req, res) => {
    const session = await requireStaff(req);
    res.json(await changeLecture(id.parse(req.params.id), session.userId, z.enum(['freeze', 'complete', 'cancel']).parse(req.params.action)));
  });
  return router;
}

export function organizationLectureRoutes() {
  const router = privateRoutes();
  registerWorkbookRoutes(router, true);
  const root = '/:organizationId/batches/:batchId/lectures';
  const scope = (req: Request) => ({ organizationId: id.parse(req.params.organizationId), batchId: id.parse(req.params.batchId) });
  router.get(root, async (req, res) => {
    const session = await requireOrganizationAdmin(req);
    res.json(await lectureList({ scope: scope(req), actorId: session.userId }));
  });
  router.get(root + '/:id/roster', async (req, res) => {
    const session = await requireOrganizationAdmin(req);
    res.json(await roster(id.parse(req.params.id), after.parse(req.query).after, { scope: scope(req), actorId: session.userId }));
  });
  router.put(root + '/:id/roster/:userId', sameOrigin, async (req, res) => {
    const session = await requireOrganizationAdmin(req);
    res.json(await markAttendance(id.parse(req.params.id), id.parse(req.params.userId), session.userId, mark.parse(req.body), scope(req)));
  });
  return router;
}

export function learnerLectureRoutes() {
  const router = privateRoutes();
  router.get('/attendance', async (req, res) => {
    res.json(await learnerAttendance((await requireSession(req)).userId));
  });
  router.get('/lectures/:id', async (req, res) => {
    res.json(await learnerLecture(id.parse(req.params.id), (await requireSession(req)).userId));
  });
  return router;
}
