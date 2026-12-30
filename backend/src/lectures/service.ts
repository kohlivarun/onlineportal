import { db } from '../db.js';
import { ApiError } from '../errors.js';
import { Prisma, type AttendanceStatus, type LectureCategory, type LectureType } from '../generated/prisma/client.js';
import { enrollmentEndingAfter, firstVisibleBatchStart, learnerBatchWindow } from '../curriculum/enrollment-window.js';
import { lockOrganization, requireOrganizationBatch, type OrganizationScope } from '../organizations/policy.js';

import { attendancePercent } from './trends.js';

const missing = () => new ApiError(404, 'NOT_FOUND', 'Lecture or roster entry not found.');
const conflict = (message: string) => new ApiError(409, 'LECTURE_CONFLICT', message);
const rosterLimit = 5000;
export const rosterPageSize = 50;
const meta = {
  id: true, title: true, description: true, instructor: true, type: true, subject: true, topic: true, category: true, timezone: true,
  startsAt: true, endsAt: true, status: true, rosterFrozenAt: true,
} as const;

type NewLecture = {
  title: string; description: string; type: LectureType; timezone: string;
  instructor?: string; subject?: string; topic?: string; category: LectureCategory;
  venue?: string; meetingUrl?: string; startsAt: Date; endsAt: Date; batchIds: string[];
};

export async function createLecture(actorId: string, { batchIds, ...lecture }: NewLecture) {
  return db.$transaction(async transaction => {
    await transaction.$queryRaw`SELECT id FROM "Batch" WHERE id IN (${Prisma.join(batchIds.map(id => Prisma.sql`${id}::uuid`))}) ORDER BY id FOR SHARE`;
    const batches = await transaction.batch.findMany({
      where: { id: { in: batchIds } }, select: { startsAt: true, endsAt: true },
    });
    if (batches.length !== batchIds.length) throw missing();
    if (batches.some(batch => lecture.startsAt < batch.startsAt || lecture.endsAt > batch.endsAt)) {
      throw new ApiError(422, 'LECTURE_WINDOW', 'The lecture must fit within every selected batch.');
    }
    return transaction.lecture.create({
      data: { ...lecture, batches: { create: batchIds.map(batchId => ({ batchId })) },
        events: { create: { action: 'CREATED', actorId } } },
      select: meta,
    });
  });
}

export async function lockLecture(transaction: Prisma.TransactionClient, id: string) {
  await transaction.$queryRaw`SELECT id FROM "Lecture" WHERE id = ${id}::uuid FOR UPDATE`;
  const lecture = await transaction.lecture.findUnique({ where: { id }, select: meta });
  if (!lecture) throw missing();
  return lecture;
}

export async function lectureList(organization?: { scope: OrganizationScope; actorId: string }) {
  return db.$transaction(async transaction => {
    if (organization) await requireOrganizationBatch(transaction, organization.scope, organization.actorId);
    const rows = await transaction.lecture.findMany({
      where: organization ? { batches: { some: { batchId: organization.scope.batchId } } } : {},
      select: meta, orderBy: [{ startsAt: 'desc' }, { id: 'desc' }], take: 101,
    });
    return { lectures: rows.slice(0, 100), truncated: rows.length > 100 };
  }, { isolationLevel: 'RepeatableRead' });
}

export async function lectureBatches() {
  return db.batch.findMany({
    select: { id: true, name: true, startsAt: true, endsAt: true, timezone: true, version: { select: { title: true } } },
    orderBy: [{ startsAt: 'desc' }, { id: 'asc' }], take: 500,
  });
}

export async function lectureCalendar(from: Date, to: Date, batch?: string) {
  const rows = await db.lecture.findMany({
    where: { startsAt: { lt: to }, endsAt: { gt: from }, ...(batch && { batches: { some: { batchId: batch } } }) },
    orderBy: [{ startsAt: 'asc' }, { id: 'asc' }], take: 501,
    select: { ...meta, batches: { select: { batch: {
      select: { id: true, name: true, version: { select: { title: true } } },
    } } } },
  });
  return { lectures: rows.slice(0, 500), truncated: rows.length > 500 };
}

async function scopedLecture(transaction: Prisma.TransactionClient, lectureId: string, organization?: { scope: OrganizationScope; actorId: string }) {
  if (organization) await requireOrganizationBatch(transaction, organization.scope, organization.actorId);
  const lecture = await transaction.lecture.findFirst({
    where: { id: lectureId, ...(organization && { batches: { some: { batchId: organization.scope.batchId } } }) },
    select: { ...meta, ...(!organization && { venue: true, batches: {
      select: { batch: { select: { id: true, name: true, version: { select: { title: true } } } } },
    } }) },
  });
  if (!lecture) throw missing();
  return lecture;
}

const scopeLinks = (scope?: OrganizationScope) => scope ? {
  batchId: scope.batchId, enrollment: { organizationId: scope.organizationId },
} : {};

export async function roster(lectureId: string, after?: string, organization?: { scope: OrganizationScope; actorId: string }) {
  return db.$transaction(async transaction => {
    const lecture = await scopedLecture(transaction, lectureId, organization);
    const scope = organization?.scope;
    const where = { lectureId, ...(scope && { enrollments: { some: scopeLinks(scope) } }) };
    const counts = await transaction.lectureRoster.groupBy({ by: ['status'], where, _count: { _all: true } });
    const rows = await transaction.lectureRoster.findMany({
      where: { ...where, ...(after && { userId: { gt: after } }) }, orderBy: { userId: 'asc' }, take: rosterPageSize + 1,
      select: {
        userId: true, status: true, revision: true, remarks: true, markedAt: true,
        user: { select: { displayName: true } },
        enrollments: {
          where: scopeLinks(scope), select: { batchId: true, enrollmentId: true },
        },
        ...(scope && { _count: { select: { enrollments: { where: {
          OR: [{ enrollment: { organizationId: null } }, { enrollment: { organizationId: { not: scope.organizationId } } }],
        } } } } }),
      },
    });
    return {
      lecture, counts: Object.fromEntries(counts.map(row => [row.status, row._count._all])),
      rows: rows.slice(0, rosterPageSize).map(({ _count, remarks, user, ...row }) => {
        const canMark = lecture.status !== 'CANCELLED' && !(_count?.enrollments);
        return { ...row, displayName: user.displayName, canMark, remarks: scope && !canMark ? null : remarks };
      }),
      next: rows.length > rosterPageSize ? rows[rosterPageSize - 1].userId : null,
    };
  }, { isolationLevel: 'RepeatableRead' });
}

async function freezeRoster(transaction: Prisma.TransactionClient, lecture: Awaited<ReturnType<typeof lockLecture>>, actorId: string, now: Date) {
  if (lecture.rosterFrozenAt) return;
  if (now < lecture.startsAt) throw conflict('The roster can be frozen at or after the lecture start.');
  const enrollment = await transaction.enrollment.findMany({
    where: {
      batch: { lectures: { some: { lectureId: lecture.id } } },
      grantedAt: { lte: lecture.startsAt }, OR: [{ revokedAt: null }, { revokedAt: { gt: lecture.startsAt } }],
      user: { role: 'STUDENT', verifiedAt: { lte: lecture.startsAt },
        OR: [{ suspendedAt: null }, { suspendedAt: { gt: lecture.startsAt } }] },
    },
    select: { id: true, userId: true, batchId: true }, take: rosterLimit + 1,
  });
  if (enrollment.length > rosterLimit) throw new ApiError(422, 'ROSTER_LIMIT', 'The lecture exceeds the supported roster size.');
  const users = [...new Set(enrollment.map(row => row.userId))];
  if (users.length) {
    await transaction.lectureRoster.createMany({ data: users.map(userId => ({ lectureId: lecture.id, userId })) });
    await transaction.lectureRosterLink.createMany({ data: enrollment.map(row => ({
      lectureId: lecture.id, enrollmentId: row.id, userId: row.userId, batchId: row.batchId,
    })) });
  }
  await transaction.lecture.update({ where: { id: lecture.id }, data: { rosterFrozenAt: now } });
  await transaction.lectureEvent.create({
    data: { lectureId: lecture.id, actorId, action: 'ROSTER_FROZEN', details: { learners: users.length, enrollmentLinks: enrollment.length } },
  });
}

export async function changeLecture(lectureId: string, actorId: string, action: 'freeze' | 'complete' | 'cancel') {
  return db.$transaction(async transaction => {
    const lecture = await lockLecture(transaction, lectureId);
    const now = new Date();
    if (action === 'cancel' && lecture.status === 'CANCELLED' || action === 'complete' && lecture.status === 'COMPLETED') return lecture;
    if (lecture.status !== 'SCHEDULED') throw conflict('The lecture is already finalized.');
    if (action === 'complete' && now < lecture.endsAt) throw conflict('Complete the lecture after its scheduled end.');
    if (action !== 'cancel') await freezeRoster(transaction, lecture, actorId, now);
    if (action === 'freeze') return transaction.lecture.findUniqueOrThrow({ where: { id: lectureId }, select: meta });
    const status = action === 'cancel' ? 'CANCELLED' : 'COMPLETED';
    await transaction.lectureEvent.create({ data: { lectureId, actorId, action: status } });
    return transaction.lecture.update({ where: { id: lectureId }, data: { status }, select: meta });
  });
}

export async function markAttendance(lectureId: string, userId: string, actorId: string, change: {
  status: AttendanceStatus; revision: number; remarks: string | null;
}, scope?: OrganizationScope) {
  return db.$transaction(async transaction => {
    if (scope) {
      await lockOrganization(transaction, scope.organizationId);
      await requireOrganizationBatch(transaction, scope, actorId);
    }
    const lecture = await lockLecture(transaction, lectureId);
    const entry = await transaction.lectureRoster.findFirst({
      where: { lectureId, userId, ...(scope && { enrollments: { some: scopeLinks(scope) } }) },
      select: {
        status: true, revision: true, remarks: true,
        enrollments: { select: { enrollment: { select: { organizationId: true } } } },
      },
    });
    if (!entry) throw missing();
    if (lecture.status === 'CANCELLED') throw conflict('Attendance cannot be changed for a cancelled lecture.');
    if (scope && entry.enrollments.some(link => link.enrollment.organizationId !== scope.organizationId)) {
      throw new ApiError(403, 'SHARED_ATTENDANCE', 'A platform administrator must mark attendance for this shared roster entry.');
    }
    if (entry.revision !== change.revision) throw conflict('Attendance has changed. Reload the roster before saving.');
    if (entry.status === change.status && entry.remarks === change.remarks) return { status: entry.status, revision: entry.revision };
    const updated = await transaction.lectureRoster.update({
      where: { lectureId_userId: { lectureId, userId } },
      data: { status: change.status, remarks: change.remarks,
        markedById: actorId, markedAt: new Date(), revision: { increment: 1 } },
      select: { status: true, revision: true },
    });
    await transaction.lectureEvent.create({
      data: { lectureId, actorId, action: 'ATTENDANCE_MARKED', details: {
        userId, previousStatus: entry.status, status: updated.status, previousRemarks: entry.remarks,
        remarks: change.remarks, revision: updated.revision, source: scope ? 'INSTITUTION_MANUAL' : 'PLATFORM_MANUAL',
        ...(scope && scope),
      } },
    });
    return updated;
  });
}

export async function learnerLecture(id: string, userId: string) {
  const now = new Date();
  const lecture = await db.lecture.findFirst({
    where: { id, status: { not: 'CANCELLED' }, batches: { some: { batch: {
      startsAt: { gte: firstVisibleBatchStart, lte: now }, learners: { some: { userId, revokedAt: null, ...enrollmentEndingAfter(now) } },
    } } } },
    select: { ...meta, venue: true, meetingUrl: true },
  });
  if (!lecture) throw missing();
  return { ...lecture, meetingUrl: lecture.status === 'SCHEDULED' && lecture.startsAt <= now && now < lecture.endsAt ? lecture.meetingUrl : null };
}

export async function learnerAttendance(userId: string) {
  const enrollmentScope = { userId, enrollments: { some: { enrollment: { batch: learnerBatchWindow } } } };
  const where = { ...enrollmentScope, lecture: { status: 'COMPLETED' as const } };
  return db.$transaction(async transaction => {
    const counts = await transaction.lectureRoster.groupBy({ where, by: ['status'], _count: { _all: true } });
    const totals = Object.fromEntries(counts.map(row => [row.status, row._count._all]));
    const percent = attendancePercent(totals.PRESENT ?? 0, totals.LATE ?? 0, totals.ABSENT ?? 0);
    const history = await transaction.lectureRoster.findMany({
      where: enrollmentScope, orderBy: [{ lecture: { startsAt: 'desc' } }, { lectureId: 'asc' }], take: 101,
      select: { status: true, lecture: { select: { id: true, title: true, startsAt: true, timezone: true, status: true } } },
    });
    return { totals, percent,
      history: history.slice(0, 100), truncated: history.length > 100 };
  }, { isolationLevel: 'RepeatableRead' });
}
