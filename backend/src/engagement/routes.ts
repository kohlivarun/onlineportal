import { Router, type Request } from 'express';
import { z } from 'zod';
import { requireSession, requireStaff, sameOrigin } from '../auth/access.js';
import { BatchEventKind } from '../generated/prisma/client.js';
import { learnerCalendar } from './calendar.js';
import { learningActivity } from './activity.js';
import { changeEventStatus, createEvent, eventAudience, learnerAnnouncements, learnerEvent, learnerNotifications, readAnnouncement, staffEvents, staffNotifications } from './events.js';

const id = z.uuid();
const instant = z.iso.datetime({ offset: true }).transform(value => new Date(value));
const bounds = z.object({ from: instant, to: instant, enrollmentId: id.optional() }).strict()
  .refine(({ from, to }) => to > from && to.getTime() - from.getTime() <= 45 * 86_400_000);
const draft = z.object({
  kind: z.enum(BatchEventKind),
  title: z.string().trim().min(1).max(180),
  description: z.string().trim().max(4000),
  startsAt: instant,
  endsAt: instant,
  meetingUrl: z.string().max(2048).refine(value => {
    const url = URL.parse(value);
    return url && url.protocol === 'https:' && !url.username && !url.password && !url.port;
  }).optional(),
  targetEnrollmentId: id.optional(), targetOrganizationId: id.optional(),
  targetEnrollmentIds: z.array(id).min(1).max(100).optional(),
}).strict().refine(event => (!event.meetingUrl || ['WEBINAR', 'GENERAL'].includes(event.kind)) &&
  [event.targetEnrollmentId, event.targetOrganizationId, event.targetEnrollmentIds].filter(Boolean).length <= 1 &&
  (!(event.targetEnrollmentId || event.targetOrganizationId || event.targetEnrollmentIds) || event.kind === 'ANNOUNCEMENT'));

async function enrollmentContext(req: Request) {
  const session = await requireSession(req);
  return [session.userId, id.parse(req.params.enrollmentId)] as const;
}

function privateRouter() {
  const router = Router();
  router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  return router;
}

export function engagementRoutes() {
  const router = privateRouter();
  router.get('/calendar', async (req, res) => {
    const session = await requireSession(req);
    const { from, to, enrollmentId } = bounds.parse(req.query);
    res.json(await learnerCalendar(session.userId, from, to, enrollmentId));
  });
  router.get('/notifications', async (req, res) => {
    res.json(await learnerNotifications((await requireSession(req)).userId));
  });
  router.get('/activity', async (req, res) => {
    const session = await requireSession(req);
    res.json(await learningActivity(session.userId));
  });
  router.get('/enrollments/:enrollmentId/announcements', async (req, res) => {
    res.json(await learnerAnnouncements(...await enrollmentContext(req)));
  });
  router.get('/enrollments/:enrollmentId/events/:eventId', async (req, res) => {
    res.json(await learnerEvent(...await enrollmentContext(req), id.parse(req.params.eventId)));
  });
  router.post('/enrollments/:enrollmentId/events/:eventId/read', sameOrigin, async (req, res) => {
    res.json(await readAnnouncement(...await enrollmentContext(req), id.parse(req.params.eventId)));
  });
  return router;
}

export function engagementAdminRoutes() {
  const router = privateRouter();
  const events = '/batches/:batchId/events';
  router.get('/notifications', async (req, res) => {
    await requireStaff(req);
    const page = z.coerce.number().int().min(1).max(1_000_000).default(1).parse(req.query.page);
    res.json(await staffNotifications(page));
  });
  router.get('/batches/:batchId/audience', async (req, res) => {
    await requireStaff(req);
    const { q } = z.object({ q: z.string().trim().max(120).default('') }).strict().parse(req.query);
    res.json(await eventAudience(id.parse(req.params.batchId), q));
  });
  router.get(events, async (req, res) => {
    await requireStaff(req);
    res.json(await staffEvents(id.parse(req.params.batchId)));
  });
  router.post(events, sameOrigin, async (req, res) => {
    const session = await requireStaff(req);
    const publishNow = z.literal('true').optional().parse(req.query.publish) === 'true';
    res.status(201).json(await createEvent(id.parse(req.params.batchId), session.userId, draft.parse(req.body), publishNow));
  });
  router.post(events + '/:eventId/:action', sameOrigin, async (req, res) => {
    const session = await requireStaff(req);
    const action = z.enum(['publish', 'cancel']).parse(req.params.action);
    res.json(await changeEventStatus(id.parse(req.params.batchId), id.parse(req.params.eventId), session.userId, action));
  });
  return router;
}
