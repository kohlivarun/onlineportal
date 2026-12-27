import type { Prisma } from '../generated/prisma/client.js';
import { db } from '../db.js';
import { ApiError } from '../errors.js';
import { enrollmentEnd, enrollmentEndingAfter, enrollmentStatus } from '../curriculum/enrollment-window.js';

export const activityDays = 14;
const pageSize = 50;

export function runningBatches() {
  return db.$queryRaw<{
    id: string; name: string; course: string; startsAt: Date; endsAt: Date; timezone: string;
    assigned: number; active: number;
  }[]>`
    WITH running AS (
      SELECT id, name, "versionId", "startsAt", "endsAt", timezone
      FROM "Batch" WHERE "startsAt" <= now() AND "endsAt" > now()
    ), counts AS (
      SELECT e."batchId", count(*)::int AS assigned,
        count(*) FILTER (WHERE EXISTS (
          SELECT 1 FROM "LoginActivity" log
          WHERE log."userId" = e."userId" AND log."createdAt" >= now() - ${activityDays} * interval '1 day'
        ))::int AS active
      FROM "Enrollment" e JOIN running b ON b.id = e."batchId"
      JOIN "User" u ON u.id = e."userId"
      WHERE e."revokedAt" IS NULL AND COALESCE(e."accessEndsAt", b."endsAt") > now()
        AND u.role = 'STUDENT' AND u."suspendedAt" IS NULL
      GROUP BY e."batchId"
    )
    SELECT b.id, b.name, v.title AS course, b."startsAt", b."endsAt", b.timezone,
      COALESCE(c.assigned, 0) AS assigned, COALESCE(c.active, 0) AS active
    FROM running b JOIN "CourseVersion" v ON v.id = b."versionId"
    LEFT JOIN counts c ON c."batchId" = b.id
    ORDER BY b."endsAt", v.title, b.name, b.id
  `;
}

export function runningBatchDetails(id: string, page: number) {
  return db.$transaction(async tx => {
    const batch = await tx.batch.findUnique({
      where: { id },
      select: { id: true, name: true, delivery: true, createdAt: true, startsAt: true, endsAt: true, timezone: true,
        version: { select: { title: true, number: true, course: { select: { createdAt: true } } } } },
    });
    if (!batch) throw new ApiError(404, 'NOT_FOUND', 'Batch not found.');
    const now = new Date();
    const since = new Date(now.getTime() - activityDays * 86_400_000);
    const student = { role: 'STUDENT' as const, suspendedAt: null };
    const access: Prisma.EnrollmentWhereInput = { batchId: id, revokedAt: null, user: student, ...enrollmentEndingAfter(now) };
    const activeAccess: Prisma.EnrollmentWhereInput = { ...access,
      user: { ...student, loginActivity: { some: { createdAt: { gte: since } } } },
    };
    const [assigned, active, rows] = await Promise.all([
      tx.enrollment.count({ where: access }),
      tx.enrollment.count({ where: activeAccess }),
      tx.enrollment.findMany({
        where: access, skip: (page - 1) * pageSize, take: pageSize,
        orderBy: [{ user: { displayName: 'asc' } }, { id: 'asc' }],
        select: { id: true, user: { select: { displayName: true,
          loginActivity: { where: { createdAt: { gte: since } }, take: 1, select: { createdAt: true } },
        } } },
      }),
    ]);
    return {
      batch, assigned, active, inactive: assigned - active, activityDays,
      students: rows.map(({ id, user }, index) => ({
        id, number: (page - 1) * pageSize + index + 1, name: user.displayName, active: user.loginActivity.length > 0,
      })),
      hasNext: page * pageSize < assigned,
    };
  }, { isolationLevel: 'RepeatableRead' });
}

export async function studentBatchDetails(batchId: string, enrollmentId: string) {
  const selected = await db.enrollment.findFirst({
    where: { id: enrollmentId, batchId, user: { role: 'STUDENT' } },
    select: {
      user: { select: { displayName: true, email: true, suspendedAt: true, loginActivity: {
        orderBy: { createdAt: 'desc' }, take: 1, select: { createdAt: true },
      } } },
      grantedAt: true, revokedAt: true, accessEndsAt: true,
      batch: { select: {
        name: true, startsAt: true, endsAt: true, timezone: true, delivery: true,
        version: { select: { number: true, title: true } },
      } },
      userId: true,
    },
  });
  if (!selected) throw new ApiError(404, 'NOT_FOUND', 'Student enrollment not found in this batch.');
  const enrollments = await db.enrollment.findMany({
    where: { userId: selected.userId },
    orderBy: [{ batch: { startsAt: 'desc' } }, { id: 'asc' }],
    select: { id: true, batchId: true, revokedAt: true, accessEndsAt: true,
      batch: { select: { name: true, startsAt: true, endsAt: true, version: { select: { title: true } } } } },
  });
  const now = new Date();
  return {
    name: selected.user.displayName, email: selected.user.email, batch: selected.batch,
    status: selected.user.suspendedAt ? 'SUSPENDED' : enrollmentStatus(selected, now),
    grantedAt: selected.grantedAt, accessEndsAt: enrollmentEnd(selected),
    lastSignIn: selected.user.loginActivity[0]?.createdAt ?? null,
    enrollments: enrollments.map(row => ({
      id: row.id, batchId: row.batchId, course: row.batch.version.title, batch: row.batch.name,
      status: enrollmentStatus(row, now),
    })),
  };
}
