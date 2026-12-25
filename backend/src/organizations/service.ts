import { db } from '../db.js';
import { ApiError } from '../errors.js';
import { lockOrganization, organizationNotFound, requireOrganization, requireOrganizationBatch, type OrganizationScope } from './policy.js';

import { batchMetrics, loginWindowDays } from './reporting.js';

import type { Prisma } from '../generated/prisma/client.js';

const learnerSelect = { id: true, email: true, displayName: true, role: true } as const;
const batchDetails = { version: { select: { title: true, number: true } } } as const;
const lockedRelease = () => new ApiError(422, 'INVALID_RELEASE',
  'Choose a release between the published lesson release and the module deadline, before the lesson opens.');

export async function createOrganization(data: { slug: string; name: string; contactEmail?: string }, actorId: string) {
  return db.organization.create({ data: {
    ...data, events: { create: { actorId, action: 'ORGANIZATION_CREATED' } },
  } });
}

export async function grantMembership(organizationId: string, email: string, actorId: string) {
  return db.$transaction(async transaction => {
    await lockOrganization(transaction, organizationId);
    const organization = await transaction.organization.findFirst({ where: { id: organizationId, disabledAt: null } });
    if (!organization) throw organizationNotFound();
    const user = await transaction.user.findUnique({ where: { email } });
    if (!user?.verifiedAt || user.suspendedAt || !['STUDENT', 'ORG_ADMIN'].includes(user.role)) {
      throw new ApiError(422, 'INVALID_MEMBER', 'Choose a verified learner or institution administrator.');
    }

    const where = { organizationId_userId: { organizationId, userId: user.id } };
    const existing = await transaction.organizationMember.findUnique({ where, include: { user: { select: learnerSelect } } });
    if (existing && !existing.revokedAt) return existing;
    const membership = await transaction.organizationMember.upsert({
      where, create: { organizationId, userId: user.id }, update: { revokedAt: null },
      include: { user: { select: learnerSelect } },
    });
    await transaction.organizationEvent.create({
      data: { organizationId, actorId, action: 'MEMBER_GRANTED', targetId: user.id },
    });
    return membership;
  });
}

export async function revokeMembership(organizationId: string, userId: string, actorId: string) {
  return db.$transaction(async transaction => {
    await lockOrganization(transaction, organizationId);
    const member = await transaction.organizationMember.findUnique({ where: { organizationId_userId: { organizationId, userId } } });
    if (!member) throw organizationNotFound();
    if (member.revokedAt) return;
    const now = new Date();
    await transaction.organizationMember.update({
      where: { organizationId_userId: { organizationId, userId } }, data: { revokedAt: now },
    });
    const enrollments = await transaction.$queryRaw<{ id: string }[]>`
      UPDATE "Enrollment" SET "revokedAt" = ${now}
      WHERE "organizationId" = ${organizationId}::uuid AND "userId" = ${userId}::uuid AND "revokedAt" IS NULL
      RETURNING id
    `;
    if (enrollments.length) await transaction.enrollmentEvent.createMany({
      data: enrollments.map(({ id }) => ({ enrollmentId: id, actorId, action: 'REVOKED' })),
    });
    await transaction.organizationEvent.create({
      data: { organizationId, actorId, action: 'MEMBER_REVOKED', targetId: userId },
    });
  });
}

export async function setBatchQuota(scope: OrganizationScope, quota: number, actorId: string) {
  return db.$transaction(async transaction => {
    await lockOrganization(transaction, scope.organizationId);
    const organization = await transaction.organization.findFirst({ where: { id: scope.organizationId, disabledAt: null } });
    const batch = await transaction.batch.findUnique({ where: { id: scope.batchId } });
    if (!organization || !batch) throw organizationNotFound();
    const consumed = await transaction.enrollment.count({ where: scope });
    if (quota < consumed) {
      throw new ApiError(409, 'QUOTA_BELOW_USAGE', 'Quota cannot be lowered below the number of recorded enrollments.');
    }
    const where = { organizationId_batchId: scope };
    const old = await transaction.organizationBatch.findUnique({ where });
    if (old?.quota === quota) return old;
    const grant = await transaction.organizationBatch.upsert({
      where, create: { ...scope, quota }, update: { quota },
    });
    await transaction.organizationEvent.create({
      data: { organizationId: scope.organizationId, actorId, targetId: scope.batchId,
        action: 'QUOTA_SET', details: { previous: old?.quota ?? null, quota } },
    });
    return grant;
  });
}

export async function organizationSettings(id: string) {
  const organization = await db.organization.findUnique({
    where: { id },
    include: {
      members: { orderBy: { user: { displayName: 'asc' } }, take: 100, include: { user: { select: learnerSelect } } },
      batches: { orderBy: { batch: { startsAt: 'desc' } }, take: 100, include: { batch: { include: batchDetails } } },
    },
  });
  if (!organization) throw organizationNotFound();
  return organization;
}

export async function organizationDashboard(organizationId: string, actorId: string) {
  return db.$transaction(async transaction => {
    const organization = await requireOrganization(transaction, organizationId, actorId);
    const grants = await transaction.organizationBatch.findMany({
      where: { organizationId }, orderBy: [{ batch: { startsAt: 'desc' } }, { batchId: 'asc' }], take: 101,
      include: { batch: { include: batchDetails }, _count: { select: { enrollments: true } } },
    });
    const displayed = grants.slice(0, 100);
    const now = new Date();
    const metrics = await batchMetrics(transaction, organizationId, displayed.map(row => row.batchId), now);
    return {
      ...organization, loginWindowDays, truncated: grants.length > 100,
      batches: displayed.map(({ batch, quota, _count }) => ({
        batch, status: now < batch.startsAt ? 'UPCOMING' : now >= batch.endsAt ? 'ENDED' : 'ACTIVE',
        quota, consumed: _count.enrollments, remaining: quota - _count.enrollments, metrics: metrics.get(batch.id)!,
      })),
    };
  }, { isolationLevel: 'RepeatableRead' });
}

export type RosterQuery = {
  q: string; eligibleQ: string; page: number; eligiblePage: number; pageSize: number;
  status: 'all' | 'enrolled' | 'revoked';
};

function rosterSearch(value: string): Prisma.UserWhereInput {
  if (!value) return {};
  const escaped = value.replace(/[\\%_]/g, '\\$&');
  return { OR: [
    { displayName: { contains: escaped, mode: 'insensitive' } },
    { email: { contains: escaped, mode: 'insensitive' } },
  ] };
}

export async function organizationRoster(scope: OrganizationScope, actorId: string, query: RosterQuery) {
  return db.$transaction(async transaction => {
    const grant = await requireOrganizationBatch(transaction, scope, actorId);
    const batch = await transaction.batch.findUniqueOrThrow({ where: { id: scope.batchId }, include: batchDetails });
    const enrolledWhere: Prisma.EnrollmentWhereInput = {
      ...scope, user: rosterSearch(query.q), ...(query.status === 'enrolled' && { revokedAt: null }),
      ...(query.status === 'revoked' && { revokedAt: { not: null } }),
    };
    const eligibleWhere: Prisma.OrganizationMemberWhereInput = {
      organizationId: scope.organizationId, revokedAt: null,
      user: { role: 'STUDENT', verifiedAt: { not: null }, suspendedAt: null, ...rosterSearch(query.eligibleQ),
        enrollments: { none: { batchId: scope.batchId, organizationId: scope.organizationId } } },
    };
    const enrolledCount = await transaction.enrollment.count({ where: enrolledWhere });
    const eligibleCount = await transaction.organizationMember.count({ where: eligibleWhere });
    const pagination = (page: number, count: number) => ({ total: count,
      page: Math.max(1, Math.min(page, Math.ceil(count / query.pageSize))), pageSize: query.pageSize });
    const enrolledPage = pagination(query.page, enrolledCount);
    const eligiblePage = pagination(query.eligiblePage, eligibleCount);
    const enrolled = await transaction.enrollment.findMany({
      where: enrolledWhere, orderBy: [{ grantedAt: 'desc' }, { id: 'asc' }],
      skip: (enrolledPage.page - 1) * query.pageSize, take: query.pageSize, include: { user: { select: learnerSelect } },
    });
    const total = await transaction.enrollment.count({ where: scope });
    const active = await transaction.enrollment.count({ where: { ...scope, revokedAt: null } });
    const eligible = await transaction.organizationMember.findMany({
      where: eligibleWhere, orderBy: [{ user: { displayName: 'asc' } }, { userId: 'asc' }],
      skip: (eligiblePage.page - 1) * query.pageSize, take: query.pageSize, select: { user: { select: learnerSelect } },
    });
    const lessons = await transaction.batchLesson.findMany({
      where: { batchId: scope.batchId }, orderBy: [{ batchModule: { module: { position: 'asc' } } }, { lesson: { position: 'asc' } }],
      select: {
        id: true, releasesAt: true, lesson: { select: { title: true } },
        batchModule: { select: { deadlineAt: true } },
        organizationReleases: { where: { organizationId: scope.organizationId }, select: { releasesAt: true } },
      },
    });
    return {
      batch, quota: grant.quota, consumed: total, active, revoked: total - active, remaining: grant.quota - total,
      enrollments: enrolled, eligible: eligible.map(item => item.user), enrolledPage, eligiblePage,
      lessons: lessons.map(({ id, releasesAt, lesson, batchModule, organizationReleases }) => ({
        id, title: lesson.title, baseRelease: releasesAt, deadline: batchModule.deadlineAt,
        releasesAt: organizationReleases[0]?.releasesAt ?? releasesAt,
        editable: releasesAt > new Date(),
      })),
    };
  }, { isolationLevel: 'RepeatableRead' });
}

export async function setOrganizationRelease(scope: OrganizationScope, lessonId: string, releasesAt: Date, actorId: string) {
  return db.$transaction(async transaction => {
    await lockOrganization(transaction, scope.organizationId);
    await requireOrganizationBatch(transaction, scope, actorId);
    await transaction.$queryRaw`SELECT id FROM "Batch" WHERE id = ${scope.batchId}::uuid FOR SHARE`;
    const lesson = await transaction.batchLesson.findFirst({
      where: { id: lessonId, batchId: scope.batchId }, include: { batchModule: true },
    });
    if (!lesson) throw organizationNotFound();
    const now = new Date();
    if (lesson.releasesAt <= now || releasesAt < lesson.releasesAt || releasesAt >= lesson.batchModule.deadlineAt) {
      throw lockedRelease();
    }
    const where = { organizationId_batchLessonId: { organizationId: scope.organizationId, batchLessonId: lessonId } };
    const previous = await transaction.organizationLessonRelease.findUnique({ where });
    const before = previous?.releasesAt ?? lesson.releasesAt;
    if (before.getTime() !== releasesAt.getTime()) {
      await transaction.organizationLessonRelease.upsert({
        where, create: { ...scope, batchLessonId: lessonId, releasesAt }, update: { releasesAt },
      });
      await transaction.organizationEvent.create({
        data: { organizationId: scope.organizationId, actorId, targetId: lessonId, action: 'RELEASE_SET',
          details: { batchId: scope.batchId, previous: before.toISOString(), releasesAt: releasesAt.toISOString() } },
      });
    }
    return { id: lessonId, releasesAt };
  });
}
