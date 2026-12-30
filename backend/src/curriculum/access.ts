import { contentName, nameOverrides } from './content-names.js';
import { db } from '../db.js';
import { ApiError } from '../errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { deferred } from './validation.js';
import { enrollmentEnd, enrollmentEndingAfter, enrollmentStatus, firstVisibleBatchStart, learnerBatchWindow } from './enrollment-window.js';
import { requireOrganizationBatch, type OrganizationScope } from '../organizations/policy.js';

import { loginStatus, recentLogin, reportLearner } from '../organizations/reporting.js';
import { watchCoverage } from '../study/coverage.js';

const plan = {
  studyStates: { where: { coveredAt: { not: null } }, select: { batchLessonId: true } },
  completions: { select: { batchLessonId: true, completedAt: true } },
  organizationMember: { select: { revokedAt: true, organization: { select: { disabledAt: true } } } },
  organizationGrant: { select: { contentNames: true, releases: { select: { batchLessonId: true, releasesAt: true } } } },
  batch: {
    include: {
      version: { include: { resources: { orderBy: { position: 'asc' } } } },
      modules: {
        where: { removedAt: null },
        orderBy: { module: { position: 'asc' } },
        include: {
          module: { select: { title: true } },
          lessons: {
            where: { removedAt: null },
            orderBy: { lesson: { position: 'asc' } },
            include: { lesson: { select: { id: true, title: true, description: true, required: true, type: true, assetRef: true, durationSeconds: true } } },
          },
        },
      },
    },
  },
} as const satisfies Prisma.EnrollmentInclude;

type Delivery = Prisma.EnrollmentGetPayload<{ include: typeof plan }>;

const notFound = () => new ApiError(404, 'NOT_FOUND', 'This enrollment or content was not found.');
const forbidden = (reason: string) => new ApiError(403, 'ACCESS_UNAVAILABLE', reason);
import { privateFilesUnavailable, type PrivateAsset } from '../study/private-files.js';

function readPlan(enrollment: Delivery, now: Date) {
  const status = enrollmentStatus(enrollment, now);
  const policy = enrollment.batch.restrictPrevious;
  const names = nameOverrides(enrollment.organizationMember && !enrollment.organizationMember.revokedAt &&
    !enrollment.organizationMember.organization.disabledAt ? enrollment.organizationGrant?.contentNames : undefined);
  const covered = new Set(enrollment.studyStates.map(item => item.batchLessonId));
  let previousCovered = true;
  const originalEnd = enrollment.batch.endsAt;
  const accessEnd = enrollmentEnd(enrollment);
  const evidence = new Map(enrollment.completions.map(item => [item.batchLessonId, item.completedAt]));
  const organizationReleases = new Map(enrollment.organizationGrant?.releases.map(item =>
    [item.batchLessonId, item.releasesAt]));
  let predecessorCompletedAt: Date | undefined = new Date(
    Math.max(enrollment.batch.startsAt.getTime(), enrollment.grantedAt.getTime()),
  );

  return enrollment.batch.modules.map(module => {
    const deadlineAt = module.deadlineAt.getTime() === originalEnd.getTime() && accessEnd > originalEnd
      ? accessEnd : module.deadlineAt;
    const prerequisiteMet = policy === null ? Boolean(predecessorCompletedAt) : !policy || previousCovered;
    const opened = status === 'ACTIVE' && module.releasesAt <= now && prerequisiteMet;
    const required = module.lessons.filter(item => item.lesson.required);
    const done = required.flatMap(item => {
      const completed = evidence.get(item.id);
      return completed ? [completed] : [];
    });
    const candidate = predecessorCompletedAt && done.length === required.length
      ? new Date(Math.max(predecessorCompletedAt.getTime(), module.releasesAt.getTime(), ...done.map(date => date.getTime())))
      : undefined;
    const completedOnTime = candidate && candidate <= now && candidate <= deadlineAt ? candidate : undefined;

    const state = status === 'UPCOMING' || module.releasesAt > now ? 'UPCOMING'
      : !prerequisiteMet ? 'LOCKED'
      : completedOnTime ? 'COMPLETED_ON_TIME'
      : now > deadlineAt ? 'OVERDUE'
      : done.length ? 'IN_PROGRESS' : 'AVAILABLE';
    const reason = status !== 'ACTIVE' ? status
      : module.releasesAt > now ? 'RELEASE_NOT_REACHED'
      : !prerequisiteMet ? 'PREREQUISITE_INCOMPLETE' : null;
    predecessorCompletedAt = completedOnTime;

    return {
      id: module.id, title: contentName(names, module.id, module.titleOverride ?? module.module.title), releasesAt: module.releasesAt, deadlineAt,
      state, reason, completedOnTime: completedOnTime ?? null,
      requiredCount: required.length, doneCount: done.length,
      lessons: module.lessons.map(item => {
        const releasesAt = organizationReleases.get(item.id) ?? item.releasesAt;
        const end = item.deadlineAt ?? deadlineAt;
        const isCovered = covered.has(item.id) || evidence.has(item.id);
        const open = opened && releasesAt <= now && (policy === null || now < end) && (!policy || previousCovered);
        previousCovered &&= isCovered;
        return {
          id: item.id, title: contentName(names, item.id, item.titleOverride ?? item.lesson.title), type: item.lesson.type, required: item.lesson.required, releasesAt,
          deadlineAt: end, open, covered: isCovered, restrictPrevious: policy === true,
          completedAt: evidence.get(item.id) ?? null, awaitingProvider: deferred(item.lesson.type),
          description: item.lesson.description,
          assetRef: item.lesson.assetRef, durationSeconds: item.lesson.durationSeconds,
        };
      }),
    };
  });
}

export async function calendarEnrollments(
  transaction: Prisma.TransactionClient, userId: string, now: Date, from: Date, to: Date, enrollmentId?: string,
) {
  const rows = enrollmentId ? [await load(transaction, enrollmentId, userId)] : await transaction.enrollment.findMany({
    where: { userId, revokedAt: null, batch: { startsAt: { gte: firstVisibleBatchStart, lt: to } }, ...enrollmentEndingAfter(now, from) },
    include: plan, orderBy: [{ batch: { startsAt: 'asc' } }, { id: 'asc' }], take: 13,
  });
  if (enrollmentId && !['ACTIVE', 'UPCOMING'].includes(enrollmentStatus(rows[0], now))) {
    throw forbidden('Your access to this batch has ended.');
  }
  return {
    capped: rows.length > 12,
    enrollments: rows.slice(0, 12).map(row => ({
      id: row.id, batchId: row.batchId, title: row.batch.version.title, name: row.batch.name,
      organizationId: row.organizationMember && !row.organizationMember.revokedAt && !row.organizationMember.organization.disabledAt
        ? row.organizationId : null,
      timezone: row.batch.timezone, startsAt: row.batch.startsAt, endsAt: enrollmentEnd(row),
      modules: readPlan(row, now),
    })),
  };
}

async function load(transaction: Prisma.TransactionClient, id: string, userId?: string, scope?: OrganizationScope) {
  const enrollment = await transaction.enrollment.findFirst({
    where: { id, ...(userId && { userId, batch: learnerBatchWindow }), ...scope }, include: plan,
  });
  if (!enrollment) throw notFound();
  return enrollment;
}

const learnerArchiveCutoff = new Date('2023-01-01T23:59:59.999+05:30');

export async function learnerEnrollments(userId: string) {
  const now = new Date();
  const rows = await db.enrollment.findMany({
    where: { userId, batch: learnerBatchWindow, ...enrollmentEndingAfter(learnerArchiveCutoff) }, orderBy: { grantedAt: 'desc' }, take: 100,
    include: {
      batch: { include: { version: { select: { courseId: true, title: true, number: true } } } },
      _count: { select: { completions: { where: { lesson: { removedAt: null } } } } },
    },
  });
  const batches = await db.batchLesson.groupBy({
    by: ['batchId'], where: { removedAt: null, batchId: { in: rows.map(row => row.batchId) } }, _count: { _all: true },
  });
  const lessonCounts = new Map(batches.map(batch => [batch.batchId, batch._count._all]));
  return rows.map(row => ({
    id: row.id, courseId: row.batch.version.courseId, title: row.batch.version.title, version: row.batch.version.number,
    name: row.batch.name, startsAt: row.batch.startsAt, endsAt: enrollmentEnd(row), status: enrollmentStatus(row, now),
    totalLessons: lessonCounts.get(row.batchId) ?? 0, completedLessons: row._count.completions,
  }));
}

export async function learnerOutline(id: string, userId: string) {
  return db.$transaction(async transaction => {
    const enrollment = await load(transaction, id, userId);
    const now = new Date();
    const status = enrollmentStatus(enrollment, now);
    if (status === 'REVOKED' || status === 'ENDED') throw forbidden('Your access to this batch has ended.');
    return {
      id, status, title: enrollment.batch.version.title, name: enrollment.batch.name, timezone: enrollment.batch.timezone,
      modules: readPlan(enrollment, now).map(module => ({
        ...module, lessons: module.lessons.map(({ description: _description, assetRef: _assetRef, ...lesson }) => lesson),
      })),
      resources: status === 'ACTIVE' ? enrollment.batch.version.resources.map(({ id, title, type }) => ({ id, title, type })) : [],
    };
  }, { isolationLevel: 'RepeatableRead' });
}

function accessibleLesson(enrollment: Delivery, lessonId: string, now: Date) {
  for (const module of readPlan(enrollment, now)) {
    const lesson = module.lessons.find(item => item.id === lessonId);
    if (lesson) {
      if (!lesson.open) throw forbidden('This lesson is locked or outside your enrollment window.');
      return lesson;
    }
  }
  throw notFound();
}

export async function learnerLesson(enrollmentId: string, lessonId: string, userId: string, filesConfigured = false) {
  return withLearnerLesson(enrollmentId, lessonId, userId, async (_transaction, { assetRef, ...lesson }) =>
    lesson.type === 'PDF' ? { ...lesson, canDownload: filesConfigured && Boolean(assetRef) } : lesson);
}

export async function withLearnerLesson<T>(
  enrollmentId: string, lessonId: string, userId: string,
  callback: (transaction: Prisma.TransactionClient, lesson: ReturnType<typeof accessibleLesson>, batch: Delivery['batch'], accessEnd: Date) => Promise<T>,
  writable = false,
) {
  return db.$transaction(async transaction => {
    if (writable) await transaction.$queryRaw`
      SELECT id FROM "Enrollment" WHERE id = ${enrollmentId}::uuid AND "userId" = ${userId}::uuid FOR UPDATE
    `;
    const enrollment = await load(transaction, enrollmentId, userId);
    const lesson = accessibleLesson(enrollment, lessonId, new Date());
    return callback(transaction, lesson, enrollment.batch, enrollmentEnd(enrollment));
  }, { isolationLevel: writable ? 'ReadCommitted' : 'RepeatableRead' });
}

export async function dashboardStudy(userId: string, enrollmentId?: string) {
  const now = new Date();
  return db.$transaction(async transaction => {
    const enrollment = {
      userId, ...(enrollmentId && { id: enrollmentId }), revokedAt: null, ...enrollmentEndingAfter(now),
      batch: { startsAt: { gte: firstVisibleBatchStart, lte: now } },
    };
    const select = { enrollmentId: true, batchLessonId: true, revision: true, videoSecond: true } as const;
    const orderBy = [{ lastOpenedAt: { sort: 'desc', nulls: 'last' } }, { enrollmentId: 'asc' }, { batchLessonId: 'asc' }] as const;
    const [recent, flagged] = await Promise.all([
      transaction.lessonStudy.findMany({ where: { enrollment, lastOpenedAt: { not: null } }, select, orderBy: [...orderBy], take: 32 }),
      transaction.lessonStudy.findMany({ where: { enrollment, revision: { in: ['NEEDS_REVISION', 'REVISIT'] } }, select, orderBy: [...orderBy], take: 32 }),
    ]);
    const rows = await transaction.enrollment.findMany({
      where: { userId, id: { in: [...new Set([...recent, ...flagged].map(item => item.enrollmentId))] } }, include: plan,
    });
    const open = new Map(rows.map(row => [row.id, {
      courseTitle: row.batch.version.title, batchName: row.batch.name,
      lessons: new Map(readPlan(row, now).flatMap(module => module.lessons)
        .filter(lesson => lesson.open).map(lesson => [lesson.id, lesson])),
    }]));
    const details = (items: typeof recent) => items.flatMap(item => {
      const course = open.get(item.enrollmentId);
      const lesson = course?.lessons.get(item.batchLessonId);
      return course && lesson ? [{
        enrollmentId: item.enrollmentId, lessonId: lesson.id, title: lesson.title, type: lesson.type,
        courseTitle: course.courseTitle, batchName: course.batchName, revision: item.revision,
        ...(lesson.type === 'VIDEO' && lesson.durationSeconds && item.videoSecond != null
          ? { durationSeconds: lesson.durationSeconds, resumeSecond: Math.min(item.videoSecond, lesson.durationSeconds) } : {}),
      }] : [];
    });
    const resume = details(recent)[0] ?? null;
    const focus = await transaction.enrollment.findFirst({
      where: { ...enrollment, ...(resume && { id: resume.enrollmentId }) },
      select: { id: true, batchId: true }, orderBy: [{ grantedAt: 'desc' }, { id: 'asc' }],
    });
    let comparison = null;
    if (focus) {
      const { id: _selectedId, ...activeWindow } = enrollment;
      const peers = { ...activeWindow, userId: { not: userId }, batchId: focus.batchId };
      const [peerCount, lessonCount] = await Promise.all([
        transaction.enrollment.count({ where: peers }),
        transaction.batchLesson.count({ where: { batchId: focus.batchId, removedAt: null } }),
      ]);
      let benchmark = null;
      // Share only the aggregate, and only when there are enough peers to avoid singling out a classmate.
      if (peerCount >= 3 && lessonCount) {
        const [top] = await transaction.lessonCompletion.groupBy({
          by: ['enrollmentId'], where: { batchId: focus.batchId, enrollment: peers, lesson: { removedAt: null } },
          _count: { batchLessonId: true }, orderBy: { _count: { batchLessonId: 'desc' } }, take: 1,
        });
        const own = await transaction.lessonCompletion.count({ where: { enrollmentId: focus.id, lesson: { removedAt: null } } });
        benchmark = Math.round(Math.max(own, top?._count.batchLessonId ?? 0) / lessonCount * 100);
      }
      comparison = { enrollmentId: focus.id, benchmark };
    }
    return { resume, revision: details(flagged).slice(0, 3), comparison };
  }, { isolationLevel: 'RepeatableRead' });
}

export async function accessibleStudyLessons(enrollmentId: string, userId: string) {
  return db.$transaction(async transaction => {
    const enrollment = await load(transaction, enrollmentId, userId);
    const now = new Date();
    if (enrollmentStatus(enrollment, now) !== 'ACTIVE') throw forbidden('Your batch is not active.');
    const lessons = readPlan(enrollment, now).flatMap(module => module.lessons)
      .filter(lesson => lesson.open).map(({ id, title }) => ({ id, title }));
    const states = await transaction.lessonStudy.findMany({
      where: { enrollmentId, batchLessonId: { in: lessons.map(item => item.id) } },
      select: { batchLessonId: true, note: true, noteUpdatedAt: true, revision: true, lastOpenedAt: true },
    });
    const byLesson = new Map(states.map(item => [item.batchLessonId, item]));
    return lessons.map(lesson => {
      const info = byLesson.get(lesson.id);
      return { ...lesson, note: info?.note ?? null, noteUpdatedAt: info?.noteUpdatedAt ?? null,
        revision: info?.revision ?? 'NOT_STARTED', lastOpenedAt: info?.lastOpenedAt ?? null };
    });
  }, { isolationLevel: 'RepeatableRead' });
}

function withLearnerResource<T>(
  enrollmentId: string, resourceId: string, userId: string,
  read: (resource: Delivery['batch']['version']['resources'][number]) => T,
) {
  return db.$transaction(async transaction => {
    const enrollment = await load(transaction, enrollmentId, userId);
    if (enrollmentStatus(enrollment, new Date()) !== 'ACTIVE') throw forbidden('Your batch is not active.');
    const resource = enrollment.batch.version.resources.find(item => item.id === resourceId);
    if (!resource) throw notFound();
    return read(resource);
  }, { isolationLevel: 'RepeatableRead' });
}

export async function learnerResource(enrollmentId: string, resourceId: string, userId: string, filesConfigured: boolean) {
  return withLearnerResource(enrollmentId, resourceId, userId, resource => {
    if (resource.type === 'LINK' || resource.type === 'YOUTUBE') return { title: resource.title, url: resource.reference };
    if (filesConfigured && ['PDF', 'ZIP'].includes(resource.type)) return {
      title: resource.title, url: '/api/v1/learning/enrollments/' + enrollmentId + '/resources/' + resourceId + '/file',
      download: true,
    };
    throw privateFilesUnavailable();
  });
}

export async function learnerResourceFile(enrollmentId: string, resourceId: string, userId: string): Promise<PrivateAsset> {
  return withLearnerResource(enrollmentId, resourceId, userId, resource => {
    if (resource.type !== 'PDF' && resource.type !== 'ZIP') throw notFound();
    return { key: resource.reference, title: resource.title, type: resource.type };
  });
}

export async function learnerLessonFile(enrollmentId: string, lessonId: string, userId: string): Promise<PrivateAsset> {
  return withLearnerLesson(enrollmentId, lessonId, userId, (_transaction, lesson) => {
    if (lesson.type !== 'PDF' || !lesson.assetRef) throw notFound();
    return Promise.resolve({ key: lesson.assetRef, title: lesson.title, type: 'PDF' as const });
  });
}

export async function staffProgress(id: string, organization?: { scope: OrganizationScope; actorId: string; auditExport?: boolean }) {
  return db.$transaction(async transaction => {
    if (organization) await requireOrganizationBatch(transaction, organization.scope, organization.actorId);
    const enrollment = await load(transaction, id, undefined, organization?.scope);
    const now = new Date();
    const status = enrollmentStatus(enrollment, now);
    const modules = readPlan(enrollment, now).map(module => ({
      ...module,
      lessons: module.lessons.map(({ description: _description, assetRef: _assetRef, ...lesson }) => lesson),
    }));
    if (!organization) return { id, status, modules };

    const eligible = await transaction.enrollment.findFirst({
      where: { id, ...organization.scope, ...reportLearner },
      select: { user: { select: { loginActivity: recentLogin(now) } } },
    });
    const lastLogin = eligible?.user.loginActivity[0]?.createdAt ?? null;
    const states = eligible ? await transaction.lessonStudy.findMany({
      where: { enrollmentId: id, batchId: organization.scope.batchId },
      select: { batchLessonId: true, firstOpenedAt: true, lastOpenedAt: true, _count: { select: { watched: true } } },
    }) : [];
    const byLesson = new Map(states.map(state => [state.batchLessonId, state]));
    const required = modules.flatMap(module => module.lessons).filter(lesson => lesson.required);
    if (organization.auditExport) await transaction.organizationEvent.create({
      data: {
        organizationId: organization.scope.organizationId, actorId: organization.actorId,
        action: 'REPORT_EXPORTED', targetId: id,
        details: { report: 'LEARNER_PROGRESS', batchId: organization.scope.batchId },
      },
    });
    return {
      id, status, timezone: enrollment.batch.timezone,
      activity: {
        lastLogin, loginStatus: eligible ? loginStatus(lastLogin, now) : null,
        reviewedRequired: required.filter(lesson => lesson.completedAt).length, totalRequired: required.length,
      },
      modules: modules.map(module => ({
        ...module,
        lessons: module.lessons.map(lesson => {
          const state = byLesson.get(lesson.id);
          return {
            ...lesson,
            firstOpenedAt: state?.firstOpenedAt ?? null,
            lastOpenedAt: state?.lastOpenedAt ?? null,
            ...(lesson.type === 'VIDEO' && watchCoverage(state?._count.watched ?? 0, lesson.durationSeconds)),
          };
        }),
      })),
    };
  }, { isolationLevel: 'RepeatableRead' });
}

export async function recordReview(enrollmentId: string, lessonId: string, reviewerId: string) {
  return db.$transaction(async transaction => {
    await transaction.$queryRaw`SELECT id FROM "Enrollment" WHERE id = ${enrollmentId}::uuid FOR UPDATE`;
    const enrollment = await load(transaction, enrollmentId);
    const previous = enrollment.completions.find(completion => completion.batchLessonId === lessonId);
    if (previous) return previous;
    const now = new Date();
    const lesson = accessibleLesson(enrollment, lessonId, now);
    if (lesson.awaitingProvider) throw new ApiError(422, 'ASSESSMENT_PENDING', 'This item has no verified assessment provider.');
    return transaction.lessonCompletion.create({
      data: { enrollmentId, batchLessonId: lessonId, batchId: enrollment.batchId, reviewerId, completedAt: now },
      select: { batchLessonId: true, completedAt: true },
    });
  });
}
