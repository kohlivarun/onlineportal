import { db } from '../db.js';
import { ApiError } from '../errors.js';
import { Prisma } from '../generated/prisma/client.js';
import { lockOrganization, requireOrganizationBatch, type OrganizationScope } from './policy.js';

export const loginWindowDays = 14;
export const loginCutoff = (now: Date) => new Date(now.getTime() - loginWindowDays * 86_400_000);
export const loginStatus = (lastLogin: Date | null, now: Date) =>
  !lastLogin ? 'NEVER' : lastLogin >= loginCutoff(now) ? 'ACTIVE' : 'INACTIVE';

export const reportLearner = {
  revokedAt: null,
  organizationMember: { revokedAt: null },
  user: { role: 'STUDENT', verifiedAt: { not: null }, suspendedAt: null },
} as const;

export function recentLogin(now: Date) {
  return { where: { createdAt: { lte: now } }, orderBy: { createdAt: 'desc' }, take: 1, select: { createdAt: true } } as const;
}

type BatchMetrics = {
  batchId: string; enrolled: number; active: number; inactive: number; never: number;
  dailyLogin: number; dailyLearning: number; completionPercent: number | null;
};

export async function batchMetrics(transaction: Prisma.TransactionClient, organizationId: string, batches: string[], now: Date) {
  if (!batches.length) return new Map<string, BatchMetrics>();
  const ids = Prisma.join(batches.map(id => Prisma.sql`${id}::uuid`));
  const rows = await transaction.$queryRaw<BatchMetrics[]>`
    WITH scopes AS (
      SELECT batch.id, batch.timezone,
        date_trunc('day', ${now.toISOString()}::timestamptz AT TIME ZONE batch.timezone)
          AT TIME ZONE batch.timezone AS today
      FROM "Batch" batch WHERE batch.id IN (${ids})
    ),
    learners AS (
      SELECT enrollment.id, enrollment."batchId", enrollment."userId", enrollment."grantedAt"
      FROM "Enrollment" enrollment
      JOIN scopes ON scopes.id = enrollment."batchId"
      JOIN "OrganizationMember" member ON member."organizationId" = enrollment."organizationId"
        AND member."userId" = enrollment."userId" AND member."revokedAt" IS NULL
      JOIN "User" learner ON learner.id = enrollment."userId" AND learner.role = 'STUDENT'
        AND learner."verifiedAt" IS NOT NULL AND learner."suspendedAt" IS NULL
      WHERE enrollment."organizationId" = ${organizationId}::uuid AND enrollment."revokedAt" IS NULL
    ),
    activity AS (
      SELECT learners.*, login.last_login, reviews.required_done, reviews.learned_today
      FROM learners JOIN scopes ON scopes.id = learners."batchId"
      LEFT JOIN LATERAL (
        SELECT event."createdAt" AS last_login FROM "LoginActivity" event
        WHERE event."userId" = learners."userId" AND event."createdAt" <= ${now.toISOString()}::timestamptz
        ORDER BY event."createdAt" DESC LIMIT 1
      ) login ON true
      CROSS JOIN LATERAL (
        SELECT count(*) FILTER (WHERE lesson.required) AS required_done,
          coalesce(bool_or(review."completedAt" >= scopes.today), false) AS learned_today
        FROM "LessonCompletion" review
        JOIN "BatchLesson" scheduled ON scheduled.id = review."batchLessonId"
        JOIN "Lesson" lesson ON lesson.id = scheduled."lessonId"
        WHERE review."enrollmentId" = learners.id AND review."batchId" = learners."batchId"
          AND review."completedAt" BETWEEN learners."grantedAt" AND ${now.toISOString()}::timestamptz
      ) reviews
    ),
    required AS (
      SELECT scheduled."batchId", count(*) AS total FROM "BatchLesson" scheduled
      JOIN scopes ON scopes.id = scheduled."batchId"
      JOIN "Lesson" lesson ON lesson.id = scheduled."lessonId" AND lesson.required
      GROUP BY scheduled."batchId"
    )
    SELECT scopes.id AS "batchId", count(activity.id)::int AS enrolled,
      count(*) FILTER (WHERE last_login >= ${loginCutoff(now).toISOString()}::timestamptz)::int AS active,
      count(*) FILTER (WHERE last_login < ${loginCutoff(now).toISOString()}::timestamptz)::int AS inactive,
      count(activity.id) FILTER (WHERE last_login IS NULL)::int AS never,
      count(*) FILTER (WHERE last_login >= greatest(scopes.today, activity."grantedAt"))::int AS "dailyLogin",
      count(*) FILTER (WHERE learned_today)::int AS "dailyLearning",
      round(100.0 * sum(required_done) / nullif(required.total * count(activity.id), 0), 1)::float8 AS "completionPercent"
    FROM scopes LEFT JOIN activity ON activity."batchId" = scopes.id
    LEFT JOIN required ON required."batchId" = scopes.id
    GROUP BY scopes.id, scopes.today, required.total
  `;
  return new Map(rows.map(row => [row.batchId, row]));
}

export async function batchTrend(scope: OrganizationScope, actorId: string) {
  return db.$transaction(async transaction => {
    await requireOrganizationBatch(transaction, scope, actorId);
    const now = new Date().toISOString();
    const days = await transaction.$queryRaw<{ date: string; login: number; learning: number }[]>`
      WITH calendar AS (
        SELECT timezone,
          (${now}::timestamptz AT TIME ZONE timezone)::date + day_offset.day AS day
        FROM "Batch" CROSS JOIN generate_series(1 - ${loginWindowDays}::int, 0) AS day_offset(day)
        WHERE id = ${scope.batchId}::uuid
      ),
      days AS (
        SELECT day, day::timestamp AT TIME ZONE timezone AS start_at,
          (day + 1)::timestamp AT TIME ZONE timezone AS end_at FROM calendar
      ),
      learners AS (
        SELECT enrollment.id, enrollment."userId", enrollment."grantedAt"
        FROM "Enrollment" enrollment
        JOIN "OrganizationMember" member ON member."organizationId" = enrollment."organizationId"
          AND member."userId" = enrollment."userId" AND member."revokedAt" IS NULL
        JOIN "User" learner ON learner.id = enrollment."userId" AND learner.role = 'STUDENT'
          AND learner."verifiedAt" IS NOT NULL AND learner."suspendedAt" IS NULL
        WHERE enrollment."organizationId" = ${scope.organizationId}::uuid
          AND enrollment."batchId" = ${scope.batchId}::uuid AND enrollment."revokedAt" IS NULL
      ),
      logins AS (
        SELECT days.day, count(DISTINCT learners.id)::int AS total FROM days
        JOIN "LoginActivity" event ON event."createdAt" >= days.start_at AND event."createdAt" < days.end_at
          AND event."createdAt" <= ${now}::timestamptz
        JOIN learners ON learners."userId" = event."userId" AND event."createdAt" >= learners."grantedAt"
        GROUP BY days.day
      ),
      completions AS (
        SELECT days.day, count(DISTINCT learners.id)::int AS total FROM days
        JOIN "LessonCompletion" review ON review."completedAt" >= days.start_at AND review."completedAt" < days.end_at
          AND review."completedAt" <= ${now}::timestamptz
        JOIN learners ON learners.id = review."enrollmentId" AND review."completedAt" >= learners."grantedAt"
        WHERE review."batchId" = ${scope.batchId}::uuid GROUP BY days.day
      )
      SELECT to_char(days.day, 'YYYY-MM-DD') AS date, coalesce(logins.total, 0) AS login,
        coalesce(completions.total, 0) AS learning
      FROM days LEFT JOIN logins USING (day) LEFT JOIN completions USING (day) ORDER BY days.day
    `;
    return { days };
  }, { isolationLevel: 'RepeatableRead' });
}

function csvCell(value: string | number | null) {
  const text = String(value ?? '');
  const safe = /^[\s\uFEFF]*[=+\-@＝＋－＠]|^[\t\r\n]/u.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export function rowsToCsv(rows: (string | number | null)[][]) {
  return rows.map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

export async function exportRoster(scope: OrganizationScope, actorId: string) {
  const maxRows = 5000;
  return db.$transaction(async transaction => {
    await lockOrganization(transaction, scope.organizationId);
    await requireOrganizationBatch(transaction, scope, actorId);
    const now = new Date();
    const rows = await transaction.enrollment.findMany({
      where: { ...scope, ...reportLearner },
      orderBy: [{ user: { displayName: 'asc' } }, { id: 'asc' }], take: maxRows + 1,
      select: {
        id: true, grantedAt: true,
        user: { select: { displayName: true, loginActivity: recentLogin(now) } },
        _count: { select: { completions: { where: { completedAt: { lte: now } } } } },
      },
    });
    if (rows.length > maxRows) throw new ApiError(422, 'EXPORT_LIMIT', 'This batch has too many learners for a single download.');
    await transaction.organizationEvent.create({
      data: { organizationId: scope.organizationId, actorId, action: 'REPORT_EXPORTED',
        targetId: scope.batchId, details: { report: 'BATCH_ROSTER', rowCount: rows.length } },
    });
    const headings = ['Enrollment ID', 'Learner', 'Granted at (UTC)', 'Last login (UTC)', 'Login status', 'Reviewed lessons'];
    return rowsToCsv([headings, ...rows.map(row => {
      const last = row.user.loginActivity[0]?.createdAt ?? null;
      return [row.id, row.user.displayName, row.grantedAt.toISOString(), last?.toISOString() ?? null,
        loginStatus(last, now), row._count.completions];
    })]);
  });
}
