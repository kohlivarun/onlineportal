import { organizationContentNames, renameContent, renameInput } from '../curriculum/content-names.js';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { requireSession, requireStaff, sameOrigin } from '../auth/access.js';
import { db } from '../db.js';
import { ApiError } from '../errors.js';
import { grantEnrollment, revokeEnrollment } from '../curriculum/catalog.js';
import { batchTrend, exportRoster, rowsToCsv } from './reporting.js';
import { staffProgress } from '../curriculum/access.js';
import {
  createOrganization, grantMembership, organizationDashboard, organizationRoster, organizationSettings,
  revokeMembership, setBatchQuota, setOrganizationRelease,
} from './service.js';

const id = z.uuid();
const email = z.string().trim().toLowerCase().pipe(z.email().max(254));
const scope = (req: Request) => ({ organizationId: id.parse(req.params.organizationId), batchId: id.parse(req.params.batchId) });

const page = z.string().regex(/^[1-9]\d{0,5}$/).transform(Number);
const rosterQuery = z.object({
  q: z.string().trim().max(120).default(''), eligibleQ: z.string().trim().max(120).default(''),
  page: page.default(1), eligiblePage: page.default(1),
  pageSize: page.refine(value => value <= 100).default(100),
  status: z.enum(['all', 'enrolled', 'revoked']).default('all'),
}).strict();

export async function requireOrganizationAdmin(req: Request) {
  const session = await requireSession(req);
  if (!session.mfaAt || session.user.role !== 'ORG_ADMIN') {
    throw new ApiError(403, 'ORGANIZATION_ADMIN_REQUIRED', 'An institution administrator session is required.');
  }
  return session;
}

function privateRoutes() {
  const router = Router();
  router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  return router;
}

export function organizationSettingsRoutes() {
  const router = privateRoutes();
  router.get('/', async (req, res) => {
    await requireStaff(req, true);
    res.json(await db.organization.findMany({ orderBy: { name: 'asc' }, take: 100 }));
  });
  router.post('/', sameOrigin, async (req, res) => {
    const staff = await requireStaff(req, true);
    const input = z.object({
      slug: z.string().trim().min(2).max(100).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
      name: z.string().trim().min(1).max(180), contactEmail: email.optional(),
    }).strict().parse(req.body);
    res.status(201).json(await createOrganization(input, staff.userId));
  });
  router.get('/:organizationId', async (req, res) => {
    await requireStaff(req, true);
    res.json(await organizationSettings(id.parse(req.params.organizationId)));
  });
  router.post('/:organizationId/members', sameOrigin, async (req, res) => {
    const staff = await requireStaff(req, true);
    const input = z.object({ email }).strict().parse(req.body);
    res.json(await grantMembership(id.parse(req.params.organizationId), input.email, staff.userId));
  });
  router.delete('/:organizationId/members/:userId', sameOrigin, async (req, res) => {
    const staff = await requireStaff(req, true);
    await revokeMembership(id.parse(req.params.organizationId), id.parse(req.params.userId), staff.userId);
    res.sendStatus(204);
  });
  router.put('/:organizationId/batches/:batchId/quota', sameOrigin, async (req, res) => {
    const staff = await requireStaff(req, true);
    const input = z.object({ quota: z.number().int().min(0).max(100_000) }).strict().parse(req.body);
    res.json(await setBatchQuota(scope(req), input.quota, staff.userId));
  });
  return router;
}

export function organizationRoutes() {
  const router = privateRoutes();
  router.get('/', async (req, res) => {
    const session = await requireOrganizationAdmin(req);
    const rows = await db.organizationMember.findMany({
      where: { userId: session.userId, revokedAt: null, organization: { disabledAt: null } },
      orderBy: { organization: { name: 'asc' } }, take: 100,
      select: { organization: { select: { id: true, name: true, slug: true } } },
    });
    res.json(rows.map(row => row.organization));
  });
  router.get('/:organizationId', async (req, res) => {
    const session = await requireOrganizationAdmin(req);
    res.json(await organizationDashboard(id.parse(req.params.organizationId), session.userId));
  });
  router.get('/:organizationId/batches/:batchId', async (req, res) => {
    const session = await requireOrganizationAdmin(req);
    res.json(await organizationRoster(scope(req), session.userId, rosterQuery.parse(req.query)));
  });
  router.get('/:organizationId/batches/:batchId/content-names', async (req, res) => {
    const session = await requireOrganizationAdmin(req);
    res.json(await organizationContentNames(scope(req), session.userId));
  });
  router.put('/:organizationId/batches/:batchId/content-names', sameOrigin, async (req, res) => {
    const session = await requireOrganizationAdmin(req);
    const target = scope(req);
    res.json(await renameContent(target.batchId, renameInput.parse(req.body), { scope: target, actor: session.userId }));
  });
  router.get('/:organizationId/batches/:batchId/activity', async (req, res) => {
    const session = await requireOrganizationAdmin(req);
    res.json(await batchTrend(scope(req), session.userId));
  });
  router.post('/:organizationId/batches/:batchId/roster-export', sameOrigin, async (req, res) => {
    const session = await requireOrganizationAdmin(req);
    const csv = await exportRoster(scope(req), session.userId);
    res.attachment('institution-batch-roster.csv').type('text/csv').send(csv);
  });
  router.post('/:organizationId/batches/:batchId/enrollments', sameOrigin, async (req, res) => {
    const session = await requireOrganizationAdmin(req);
    const target = scope(req);
    const input = z.object({ learnerId: id }).strict().parse(req.body);
    res.json(await grantEnrollment(target.batchId, input.learnerId, session.userId, target.organizationId));
  });
  router.post('/:organizationId/batches/:batchId/enrollments/:enrollmentId/revoke', sameOrigin, async (req, res) => {
    const session = await requireOrganizationAdmin(req);
    res.json(await revokeEnrollment(id.parse(req.params.enrollmentId), session.userId, scope(req)));
  });
  router.get('/:organizationId/batches/:batchId/enrollments/:enrollmentId/progress', async (req, res) => {
    const session = await requireOrganizationAdmin(req);
    res.json(await staffProgress(id.parse(req.params.enrollmentId), { scope: scope(req), actorId: session.userId }));
  });
  router.post('/:organizationId/batches/:batchId/enrollments/:enrollmentId/progress-export', sameOrigin, async (req, res) => {
    const session = await requireOrganizationAdmin(req);
    const progress = await staffProgress(id.parse(req.params.enrollmentId), {
      scope: scope(req), actorId: session.userId, auditExport: true,
    });
    const rows: (string | number | null)[][] = [
      ['Enrollment ID', 'Module', 'Module status', 'Lesson', 'Type', 'Required', 'Release (UTC)',
        'First opened (UTC)', 'Last opened (UTC)', 'Reviewed (UTC)'],
      ...progress.modules.flatMap(module => module.lessons.map(lesson => [
        progress.id, module.title, module.state, lesson.title, lesson.type, lesson.required ? 'Yes' : 'No',
        lesson.releasesAt.toISOString(), 'firstOpenedAt' in lesson && lesson.firstOpenedAt instanceof Date ? lesson.firstOpenedAt.toISOString() : null,
        'lastOpenedAt' in lesson && lesson.lastOpenedAt instanceof Date ? lesson.lastOpenedAt.toISOString() : null,
        lesson.completedAt?.toISOString() ?? null,
      ])),
    ];
    res.attachment('institution-learner-progress.csv').type('text/csv').send(rowsToCsv(rows));
  });
  router.put('/:organizationId/batches/:batchId/lessons/:lessonId/release', sameOrigin, async (req, res) => {
    const session = await requireOrganizationAdmin(req);
    const { releasesAt } = z.object({ releasesAt: z.iso.datetime({ offset: true }).transform(value => new Date(value)) })
      .strict().parse(req.body);
    res.json(await setOrganizationRelease(scope(req), id.parse(req.params.lessonId), releasesAt, session.userId));
  });
  return router;
}
