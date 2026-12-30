import { db } from '../db.js';
import { ApiError } from '../errors.js';
import type { BatchEventKind, Prisma } from '../generated/prisma/client.js';
import { enrollmentEndingAfter, enrollmentStatus, firstVisibleBatchStart, learnerBatchWindow } from '../curriculum/enrollment-window.js';

const missing = () => new ApiError(404, 'NOT_FOUND', 'This batch, enrollment, or event was not found.');
const inactive = () => new ApiError(403, 'ACCESS_UNAVAILABLE', 'Your batch is not active.');
const invalidWindow = () => new ApiError(400, 'INVALID_EVENT_WINDOW', 'The event must start and finish within the batch.');
const visible = { publishedAt: { not: null }, canceledAt: null } as const;

const eventFields = {
  id: true, kind: true, title: true, description: true, startsAt: true, endsAt: true,
} as const;

export function audience(enrollmentId: string, organizationId: string | null): Prisma.BatchEventWhereInput[] {
  return [
    { targetEnrollmentId: null, targetOrganizationId: null, recipients: { none: {} } },
    { recipients: { some: { enrollmentId } } },
    { targetEnrollmentId: enrollmentId },
    ...(organizationId ? [{ targetOrganizationId: organizationId }] : []),
  ];
}

const memberSelection = { select: { revokedAt: true, organization: { select: { disabledAt: true } } } } as const;
function activeOrganization(row: { organizationId: string | null; organizationMember: {
  revokedAt: Date | null; organization: { disabledAt: Date | null };
} | null }) {
  return row.organizationMember && !row.organizationMember.revokedAt && !row.organizationMember.organization.disabledAt
    ? row.organizationId : null;
}

const staffFields = {
  ...eventFields, meetingUrl: true, createdAt: true, publishedAt: true, canceledAt: true,
  targetEnrollment: { select: { id: true, user: { select: { displayName: true } } } },
  recipients: { select: { enrollment: { select: { id: true, user: { select: { displayName: true } } } } } },
  targetOrganization: { select: { organization: { select: { id: true, name: true } } } },
} as const;

export async function staffNotifications(page: number) {
  const pageSize = 50;
  const rows = await db.batchEvent.findMany({
    where: { canceledAt: null },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    skip: (page - 1) * pageSize, take: pageSize + 1,
    select: { ...staffFields, batch: { select: {
      id: true, name: true, timezone: true, version: { select: { title: true } },
    } } },
  });
  return { events: rows.slice(0, pageSize), hasNext: rows.length > pageSize };
}

export async function staffEvents(batchId: string) {
  const batch = await db.batch.findUnique({
    where: { id: batchId }, select: { timezone: true, startsAt: true, endsAt: true },
  });
  if (!batch) throw missing();
  const events = await db.batchEvent.findMany({
    where: { batchId, canceledAt: null }, select: staffFields, orderBy: [{ startsAt: 'desc' }, { id: 'desc' }], take: 101,
  });
  return { ...batch, events: events.slice(0, 100), truncated: events.length > 100 };
}

export async function eventAudience(batchId: string, q: string) {
  const term = q.replace(/[\\%_]/g, '\\$&');
  const [students, organizations] = await Promise.all([
    db.enrollment.findMany({
      where: { batchId, revokedAt: null, user: { role: 'STUDENT', suspendedAt: null,
        ...(term && { OR: [{ displayName: { contains: term, mode: 'insensitive' } },
          { email: { contains: term, mode: 'insensitive' } }] }) } },
      select: { id: true, user: { select: { displayName: true, email: true } } },
      orderBy: [{ user: { displayName: 'asc' } }, { id: 'asc' }], take: 51,
    }),
    db.organizationBatch.findMany({
      where: { batchId, organization: { disabledAt: null,
        ...(term && { name: { contains: term, mode: 'insensitive' } }) } },
      select: { organization: { select: { id: true, name: true } } },
      orderBy: [{ organization: { name: 'asc' } }, { organizationId: 'asc' }], take: 51,
    }),
  ]);
  return { students: students.slice(0, 50), organizations: organizations.slice(0, 50).map(row => row.organization),
    truncated: students.length > 50 || organizations.length > 50 };
}

type EventDraft = {
  kind: BatchEventKind; title: string; description: string; startsAt: Date; endsAt: Date; meetingUrl?: string;
  targetEnrollmentId?: string; targetOrganizationId?: string; targetEnrollmentIds?: string[];
};

export async function createEvent(batchId: string, actorId: string, draft: EventDraft, publishNow = false) {
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Batch" WHERE id = ${batchId}::uuid FOR SHARE`;
    const batch = await tx.batch.findUnique({ where: { id: batchId }, select: { startsAt: true, endsAt: true } });
    if (!batch) throw missing();
    if (draft.startsAt < batch.startsAt || draft.endsAt > batch.endsAt || draft.startsAt >= draft.endsAt) throw invalidWindow();
    if (draft.targetEnrollmentId && !await tx.enrollment.findFirst({
      where: { id: draft.targetEnrollmentId, batchId, revokedAt: null, user: { role: 'STUDENT', suspendedAt: null } },
      select: { id: true },
    })) throw missing();
    if (draft.targetOrganizationId && !await tx.organizationBatch.findFirst({
      where: { organizationId: draft.targetOrganizationId, batchId, organization: { disabledAt: null } },
      select: { batchId: true },
    })) throw missing();
    const now = new Date();
    if (publishNow && draft.endsAt <= now) throw new ApiError(409, 'EVENT_UNAVAILABLE', 'Choose an end time in the future.');
    const { targetEnrollmentIds, ...fields } = draft;
    const ids = [...new Set(targetEnrollmentIds)];
    if (ids.length && await tx.enrollment.count({
      where: { id: { in: ids }, batchId, revokedAt: null, user: { role: 'STUDENT', suspendedAt: null } },
    }) !== ids.length) throw missing();
    return tx.batchEvent.create({
      data: { batchId, createdById: actorId, ...fields,
        ...(publishNow && { publishedAt: now, publishedById: actorId }),
        // An older release still treats this as learner-targeted during a rollback.
        ...(ids.length && { targetEnrollmentId: ids[0],
          recipients: { createMany: { data: ids.map(enrollmentId => ({ enrollmentId })) } } }),
      },
      select: staffFields,
    });
  });
}

export async function changeEventStatus(batchId: string, id: string, actorId: string, action: 'publish' | 'cancel') {
  return db.$transaction(async transaction => {
    const now = new Date();
    const publishing = action === 'publish';
    await transaction.batchEvent.updateMany({
      where: { id, batchId, canceledAt: null, ...(publishing && { publishedAt: null, endsAt: { gt: now } }) },
      data: publishing ? { publishedAt: now, publishedById: actorId } : { canceledAt: now, canceledById: actorId },
    });
    const event = await transaction.batchEvent.findUnique({
      where: { id_batchId: { id, batchId } }, select: staffFields,
    });
    if (!event) throw missing();
    if (publishing && (event.canceledAt || !event.publishedAt)) {
      throw new ApiError(409, 'EVENT_UNAVAILABLE', 'This event has ended or was canceled.');
    }
    return event;
  });
}

async function activeEnrollment(transaction: Prisma.TransactionClient, enrollmentId: string, userId: string, now: Date) {
  const enrollment = await transaction.enrollment.findFirst({
    where: { id: enrollmentId, userId, batch: learnerBatchWindow },
    select: { batchId: true, organizationId: true, organizationMember: memberSelection, revokedAt: true, accessEndsAt: true,
      batch: { select: { startsAt: true, endsAt: true } } },
  });
  if (!enrollment) throw missing();
  if (enrollmentStatus(enrollment, now) !== 'ACTIVE') throw inactive();
  return { batchId: enrollment.batchId, organizationId: activeOrganization(enrollment) };
}

export async function learnerEvent(userId: string, enrollmentId: string, eventId: string) {
  return db.$transaction(async transaction => {
    const now = new Date();
    const { batchId, organizationId } = await activeEnrollment(transaction, enrollmentId, userId, now);
    const event = await transaction.batchEvent.findFirst({
      where: {
        id: eventId, batchId, ...visible,
        AND: [{ OR: [{ kind: { not: 'ANNOUNCEMENT' } }, { startsAt: { lte: now } }] },
          { OR: audience(enrollmentId, organizationId) }],
      },
      select: { ...eventFields, publishedAt: true, meetingUrl: true, batch: { select: { name: true, version: { select: { title: true } } } } },
    });
    if (!event) throw missing();
    const { batch, ...details } = event;
    return { ...details, courseTitle: batch.version.title, batchName: batch.name,
      meetingUrl: event.startsAt <= now && now < event.endsAt ? event.meetingUrl : null };
  }, { isolationLevel: 'RepeatableRead' });
}

export async function learnerAnnouncements(userId: string, enrollmentId: string) {
  return db.$transaction(async transaction => {
    const now = new Date();
    const { batchId, organizationId } = await activeEnrollment(transaction, enrollmentId, userId, now);
    const rows = await transaction.batchEvent.findMany({
      where: { batchId, ...visible, kind: 'ANNOUNCEMENT', startsAt: { lte: now }, OR: audience(enrollmentId, organizationId) },
      select: { ...eventFields, readers: { where: { enrollmentId }, select: { readAt: true } } },
      orderBy: [{ startsAt: 'desc' }, { id: 'desc' }], take: 101,
    });
    return {
      announcements: rows.slice(0, 100).map(({ readers, ...event }) => ({ ...event, readAt: readers[0]?.readAt ?? null })),
      truncated: rows.length > 100,
    };
  }, { isolationLevel: 'RepeatableRead' });
}

export async function readAnnouncement(userId: string, enrollmentId: string, eventId: string) {
  return db.$transaction(async transaction => {
    await transaction.$queryRaw`
      SELECT id FROM "Enrollment" WHERE id = ${enrollmentId}::uuid AND "userId" = ${userId}::uuid FOR UPDATE
    `;
    const now = new Date();
    const { batchId, organizationId } = await activeEnrollment(transaction, enrollmentId, userId, now);
    const rows = await transaction.$queryRaw<{ id: string }[]>`
      SELECT id FROM "BatchEvent" WHERE id = ${eventId}::uuid AND "batchId" = ${batchId}::uuid
        AND kind = 'ANNOUNCEMENT' AND "publishedAt" IS NOT NULL AND "canceledAt" IS NULL
        AND "startsAt" <= ${now.toISOString()}::timestamptz
        AND (("targetEnrollmentId" IS NULL AND "targetOrganizationId" IS NULL AND NOT EXISTS (
          SELECT 1 FROM "AnnouncementRecipient" WHERE "eventId" = "BatchEvent".id
        )) OR "targetEnrollmentId" = ${enrollmentId}::uuid OR "targetOrganizationId" = ${organizationId}::uuid
          OR EXISTS (SELECT 1 FROM "AnnouncementRecipient" WHERE "eventId" = "BatchEvent".id AND "enrollmentId" = ${enrollmentId}::uuid))
      FOR SHARE
    `;
    if (!rows.length) throw missing();
    return transaction.announcementRead.upsert({
      where: { enrollmentId_batchEventId: { enrollmentId, batchEventId: eventId } },
      create: { enrollmentId, batchId, batchEventId: eventId }, update: {}, select: { readAt: true },
    });
  });
}


export async function learnerNotifications(userId: string) {
  return db.$transaction(async transaction => {
    const now = new Date();
    const enrollments = await transaction.enrollment.findMany({
      where: { userId, revokedAt: null, batch: { startsAt: { gte: firstVisibleBatchStart, lte: now } }, ...enrollmentEndingAfter(now) },
      select: { id: true, batchId: true, organizationId: true, organizationMember: memberSelection,
        batch: { select: { name: true, version: { select: { title: true } } } } },
      orderBy: [{ grantedAt: 'desc' }, { id: 'asc' }], take: 101,
    });
    const scoped = new Map(enrollments.slice(0, 100).map(row => [row.batchId, row]));
    if (!scoped.size) return { announcements: [], events: [], truncated: false };
    const rows = await transaction.batchEvent.findMany({
      where: { ...visible, AND: [
        { OR: [{ kind: { not: 'ANNOUNCEMENT' } }, { startsAt: { lte: now } }] },
        { OR: [...scoped.values()].map(row => ({ batchId: row.batchId, OR: audience(row.id, activeOrganization(row)) })) },
      ] },
      orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }], take: 101,
      select: { ...eventFields, publishedAt: true, batchId: true, readers: {
        where: { enrollmentId: { in: [...scoped.values()].map(row => row.id) } }, select: { readAt: true },
      } },
    });
    const items = rows.slice(0, 100).map(({ batchId, readers, ...event }) => {
      const enrollment = scoped.get(batchId)!;
      return { ...event, enrollmentId: enrollment.id, courseTitle: enrollment.batch.version.title,
        batchName: enrollment.batch.name, readAt: readers[0]?.readAt ?? null };
    });
    return {
      announcements: items.filter(item => item.kind === 'ANNOUNCEMENT'),
      events: items.filter(item => item.kind !== 'ANNOUNCEMENT'),
      truncated: enrollments.length > 100 || rows.length > 100,
    };
  }, { isolationLevel: 'RepeatableRead' });
}
