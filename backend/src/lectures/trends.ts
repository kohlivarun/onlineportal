import { db } from '../db.js';
import { ApiError } from '../errors.js';
import { Prisma } from '../generated/prisma/client.js';
import { requireOrganizationBatch } from '../organizations/policy.js';

type Totals = { present: number; late: number; absent: number; excused: number; unmarked: number };
type LectureTotals = Totals & { id: string; title: string; at: Date; date: string; status: string };
const empty = (): Totals => ({ present: 0, late: 0, absent: 0, excused: 0, unmarked: 0 });

export function attendancePercent(present: number, late: number, absent: number) {
  const denominator = present + late + absent;
  return denominator ? Math.round(1000 * (present + late) / denominator) / 10 : null;
}

export async function attendanceTrend(batchId: string, actorId: string, from: string, to: string, organizationId?: string) {
  return db.$transaction(async transaction => {
    if (organizationId) await requireOrganizationBatch(transaction, { organizationId, batchId }, actorId);
    const batch = await transaction.batch.findUnique({
      where: { id: batchId }, select: { timezone: true, name: true },
    });
    if (!batch) throw new ApiError(404, 'NOT_FOUND', 'Batch not found.');
    const institution = organizationId ? Prisma.sql`AND enrollment."organizationId" = ${organizationId}::uuid` : Prisma.empty;
    const lectures = await transaction.$queryRaw<LectureTotals[]>`
      SELECT lecture.id, lecture.title, lecture."startsAt" AS at, lecture.status::text,
        to_char(timezone(${batch.timezone}::text, lecture."startsAt"), 'YYYY-MM-DD') AS date,
        count(*) FILTER (WHERE attendance.status = 'PRESENT')::int AS present,
        count(*) FILTER (WHERE attendance.status = 'LATE')::int AS late,
        count(*) FILTER (WHERE attendance.status = 'ABSENT')::int AS absent,
        count(*) FILTER (WHERE attendance.status = 'EXCUSED')::int AS excused,
        count(*) FILTER (WHERE attendance.status = 'NOT_MARKED')::int AS unmarked
      FROM "LectureBatch" audience JOIN "Lecture" lecture ON lecture.id = audience."lectureId"
      LEFT JOIN LATERAL (
        SELECT roster.status FROM "LectureRosterLink" link
        JOIN "Enrollment" enrollment ON enrollment.id = link."enrollmentId"
        JOIN "LectureRoster" roster ON roster."lectureId" = link."lectureId" AND roster."userId" = link."userId"
        WHERE link."lectureId" = lecture.id AND link."batchId" = audience."batchId" ${institution}
      ) attendance ON true
      WHERE audience."batchId" = ${batchId}::uuid AND lecture.status IN ('COMPLETED', 'CANCELLED')
        AND lecture."startsAt" >= (${from}::date::timestamp AT TIME ZONE ${batch.timezone}::text)
        AND lecture."startsAt" < (${to}::date::timestamp AT TIME ZONE ${batch.timezone}::text)
      GROUP BY lecture.id ORDER BY lecture."startsAt" DESC, lecture.id ASC LIMIT 501
    `;
    if (lectures.length > 500) throw new ApiError(422, 'REPORT_LIMIT', 'Too many lectures in this range. Choose a shorter range.');
    const days = new Map<string, Totals>();
    const totals = empty();
    for (const lecture of lectures) {
      if (lecture.status !== 'COMPLETED') continue;
      const day = days.get(lecture.date) ?? empty();
      for (const field of Object.keys(totals) as (keyof Totals)[]) {
        totals[field] += lecture[field];
        day[field] += lecture[field];
      }
      days.set(lecture.date, day);
    }
    const withPercent = <T extends Totals>(row: T) => ({
      ...row, percent: attendancePercent(row.present, row.late, row.absent),
    });
    return {
      ...batch, from, to, totals: withPercent(totals),
      days: [...days].map(([date, counts]) => withPercent({ date, ...counts })),
      lectures: lectures.map(row => row.status === 'CANCELLED' ? { ...row, ...empty(), percent: null } : withPercent(row)),
    };
  }, { isolationLevel: 'RepeatableRead' });
}
