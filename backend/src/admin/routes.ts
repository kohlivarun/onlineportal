import { activityDays, runningBatches, runningBatchDetails, studentBatchDetails } from './running-batches.js';
import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db.js';
import { requireStaff, sameOrigin } from '../auth/access.js';
import { ApiError } from '../errors.js';
import { enrollmentEndingAfter } from '../curriculum/enrollment-window.js';
import { encryptMfaSecret, mfaReady } from '../auth/staff-mfa.js';

const accountFields = {
  id: true, displayName: true, role: true, verifiedAt: true, suspendedAt: true,
  identities: { where: { provider: 'ONEAUTH' as const }, select: { subject: true } },
};
const day = 86_400_000;

export function platformAdminRoutes() {
  const router = Router();
  router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

  router.get('/running-batches', async (req, res) => {
    await requireStaff(req);
    res.json({ batches: await runningBatches(), activityDays });
  });

  router.get('/running-batches/:id', async (req, res) => {
    await requireStaff(req);
    const page = z.coerce.number().int().min(1).max(1_000_000).default(1).parse(req.query.page);
    res.json(await runningBatchDetails(z.uuid().parse(req.params.id), page));
  });

  router.get('/running-batches/:id/students/:enrollmentId', async (req, res) => {
    await requireStaff(req);
    res.json(await studentBatchDetails(z.uuid().parse(req.params.id), z.uuid().parse(req.params.enrollmentId)));
  });

  router.get('/overview', async (req, res) => {
    await requireStaff(req);
    const now = new Date();
    const since = new Date(now.getTime() - 14 * day);
    const data = await db.$transaction(async tx => {
      const students = await tx.user.count({ where: { role: 'STUDENT', suspendedAt: null } });
      const courses = await tx.course.count();
      const activeBatches = await tx.batch.count({ where: { startsAt: { lte: now }, endsAt: { gt: now } } });
      const activeEnrollments = await tx.enrollment.count({ where: {
        revokedAt: null, user: { role: 'STUDENT', suspendedAt: null }, batch: { startsAt: { lte: now } }, ...enrollmentEndingAfter(now),
      } });
      const engagement = await tx.user.count({ where: {
        role: 'STUDENT', suspendedAt: null, loginActivity: { some: { createdAt: { gte: since } } },
      } });
      const activity = await tx.$queryRaw<{ day: string; learners: number }[]>`
        WITH dates AS (
          SELECT day::date FROM generate_series(
            (now() AT TIME ZONE 'UTC')::date - 13, (now() AT TIME ZONE 'UTC')::date, interval '1 day'
          ) AS series(day)
        ) SELECT dates.day::text AS day, count(DISTINCT u.id)::int AS learners
        FROM dates LEFT JOIN "LoginActivity" a
          ON a."createdAt" >= (dates.day::timestamp AT TIME ZONE 'UTC')
          AND a."createdAt" < ((dates.day + 1)::timestamp AT TIME ZONE 'UTC')
        LEFT JOIN "User" u ON u.id = a."userId" AND u.role = 'STUDENT' AND u."suspendedAt" IS NULL
        GROUP BY dates.day ORDER BY dates.day`;
      const upcoming = await tx.lecture.findMany({
        where: { status: 'SCHEDULED', startsAt: { gte: now } },
        orderBy: [{ startsAt: 'asc' }, { id: 'asc' }], take: 6,
        select: { id: true, title: true, startsAt: true, timezone: true, type: true },
      });
      return { students, courses, activeBatches, activeEnrollments, engagement, activity, upcoming };
    });
    res.json(data);
  });

  router.get('/users', async (req, res) => {
    await requireStaff(req, true);
    const { q } = z.object({ q: z.string().trim().max(100).default('') }).strict().parse(req.query);
    res.json(await db.user.findMany({
      where: q ? { OR: [
        { displayName: { contains: q, mode: 'insensitive' } },
        { identities: { some: { provider: 'ONEAUTH', subject: q } } },
      ] } : {},
      select: accountFields, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], take: 50,
    }));
  });

  router.post('/users', sameOrigin, async (req, res) => {
    const staff = await requireStaff(req, true);
    const { displayName, oneauthSubject } = z.object({
      displayName: z.string().trim().min(1).max(100), oneauthSubject: z.string().trim().regex(/^[1-9]\d{0,18}$/),
    }).strict().parse(req.body);
    const user = await db.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('classroom.oneauth'), hashtext(${oneauthSubject}))`;
      const existing = await tx.authIdentity.findUnique({
        where: { provider_subject: { provider: 'ONEAUTH', subject: oneauthSubject } }, select: { id: true },
      });
      if (existing) throw new ApiError(409, 'ACCOUNT_EXISTS', 'This OneAuth ID already has a Classroom account.');
      return tx.user.create({
        data: { displayName, role: 'STUDENT', identities: { create: { provider: 'ONEAUTH', subject: oneauthSubject } },
          staffEvents: { create: { role: 'STUDENT', operator: staff.userId } } },
        select: accountFields,
      });
    });
    res.status(201).json(user);
  });

  router.put('/users/:id/role', sameOrigin, async (req, res) => {
    const staff = await requireStaff(req, true);
    if (!staff.mfaAt || Date.now() - staff.mfaAt.getTime() > 5 * 60_000) {
      throw new ApiError(403, 'RECENT_MFA_REQUIRED', 'Sign out and sign in with your authenticator before changing staff roles.');
    }
    const id = z.uuid().parse(req.params.id);
    const grant = z.discriminatedUnion('role', [
      z.object({ role: z.literal('STUDENT') }).strict(),
      z.object({ role: z.enum(['ADMIN', 'ORG_ADMIN']),
        authenticatorSecret: z.string().regex(/^(?:[A-Z2-7]{8}){4,16}$/) }).strict(),
    ]).parse(req.body);
    if (grant.role !== 'STUDENT' && !mfaReady()) {
      throw new ApiError(503, 'MFA_UNAVAILABLE', 'Staff authenticator enrollment is unavailable.');
    }
    const result = await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${id}::uuid FOR UPDATE`;
      const account = await tx.user.findUnique({ where: { id }, select: accountFields });
      if (!account || account.role === 'SUPER_ADMIN' || !account.identities.length || !account.verifiedAt || account.suspendedAt) {
        throw new ApiError(422, 'ACCOUNT_NOT_ELIGIBLE', 'Choose a verified, active OneAuth account eligible for staff administration.');
      }
      if (grant.role === 'STUDENT' && account.role === 'STUDENT') return account;
      if (grant.role === 'STUDENT') {
        await tx.staffMfa.deleteMany({ where: { userId: id } });
      } else {
        const encryptedKey = encryptMfaSecret(id, grant.authenticatorSecret);
        await tx.staffMfa.upsert({ where: { userId: id }, create: { userId: id, encryptedKey },
          update: { encryptedKey, lastCounter: null } });
      }
      await tx.session.deleteMany({ where: { userId: id } });
      await tx.staffOAuthChallenge.deleteMany({ where: { userId: id } });
      await tx.staffProvisionEvent.create({ data: { userId: id, role: grant.role, operator: staff.userId } });
      return tx.user.update({ where: { id }, data: { role: grant.role }, select: accountFields });
    });
    res.json(result);
  });
  return router;
}
