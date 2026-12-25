import { raw, type Request, type Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { sameOrigin, requireStaff } from '../auth/access.js';
import { ApiError } from '../errors.js';
import { requireOrganizationAdmin } from '../organizations/routes.js';
import { confirmAttendance, downloadAttendance, importErrors, importHistory, previewAttendance } from './imports.js';
import { attendanceTrend } from './trends.js';
import { workbookBytes, workbookMime } from './workbook.js';

const uuid = z.uuid();
const context = async (req: Request, institution: boolean) => {
  const session = await (institution ? requireOrganizationAdmin(req) : requireStaff(req));
  return {
    actorId: session.userId, lectureId: uuid.parse(req.params.id), batchId: uuid.parse(req.params.batchId),
    organizationId: institution ? uuid.parse(req.params.organizationId) : null,
  };
};
const body = raw({ type: workbookMime, limit: workbookBytes, inflate: false });
const range = z.object({ from: z.iso.date(), to: z.iso.date() }).strict().refine(({ from, to }) =>
  from >= '2000-01-01' && to <= '2100-01-01' && from < to && Date.parse(to) - Date.parse(from) <= 90 * 86_400_000,
);

export function registerWorkbookRoutes(router: Router, institution: boolean) {
  const limited = rateLimit({ windowMs: 60_000, limit: 20, standardHeaders: 'draft-8', legacyHeaders: false,
    keyGenerator: (_req, res) => res.locals.attendance.actorId,
    handler: (_req, _res, next) => next(new ApiError(429, 'RATE_LIMITED', 'Wait a minute before uploading another workbook.')),
  });
  const path = institution ? '/:organizationId/batches/:batchId/lectures/:id' : '/:id/batches/:batchId';
  const trendPath = institution ? '/:organizationId/batches/:batchId/lecture-attendance-trend' : '/batches/:batchId/attendance-trend';

  router.get(trendPath, async (req: Request, res) => {
    const session = await (institution ? requireOrganizationAdmin(req) : requireStaff(req));
    const { from, to } = range.parse(req.query);
    res.json(await attendanceTrend(uuid.parse(req.params.batchId), session.userId, from, to,
      institution ? uuid.parse(req.params.organizationId) : undefined));
  });
  router.post(path + '/attendance-template', sameOrigin, async (req, res) => {
    const actor = await context(req, institution);
    const file = await downloadAttendance(actor);
    res.attachment('classroom-attendance.xlsx').type(workbookMime).send(file);
  });
  router.get(path + '/attendance-imports', async (req, res) => {
    res.json(await importHistory(await context(req, institution)));
  });
  router.post(path + '/attendance-imports/preview', sameOrigin, async (req, res, next) => {
    res.locals.attendance = await context(req, institution);
    next();
  }, limited, (req, res, next) => body(req, res, error => {
    next(error?.type === 'encoding.unsupported' ?
      new ApiError(415, 'INVALID_UPLOAD', 'Upload an .xlsx workbook directly.') : error);
  }), async (req, res) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length) {
      throw new ApiError(415, 'INVALID_UPLOAD', 'Choose an .xlsx attendance workbook.');
    }
    res.json(await previewAttendance(res.locals.attendance, req.body));
  });
  router.get(path + '/attendance-imports/:importId/errors', async (req, res) => {
    const actor = await context(req, institution);
    const csv = await importErrors(actor, uuid.parse(req.params.importId));
    res.attachment('classroom-attendance-errors.csv').type('text/csv').send(csv);
  });
  router.post(path + '/attendance-imports/:importId/confirm', sameOrigin, async (req, res) => {
    const actor = await context(req, institution);
    res.json(await confirmAttendance(actor, uuid.parse(req.params.importId)));
  });
}
