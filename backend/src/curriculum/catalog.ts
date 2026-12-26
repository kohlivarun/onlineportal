import { db } from '../db.js';
import { ApiError } from '../errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { BatchInput, DraftInput } from './validation.js';
import { lockOrganization, organizationNotFound, requireOrganizationBatch, type OrganizationScope } from '../organizations/policy.js';

export const outline = {
  modules: { where: { batchOnly: false }, orderBy: { position: 'asc' }, include: { lessons: { where: { batchOnly: false }, orderBy: { position: 'asc' } } } },
  resources: { orderBy: { position: 'asc' } },
} as const satisfies Prisma.CourseVersionInclude;

const missing = (resource: string) => new ApiError(404, 'NOT_FOUND', resource + ' not found.');
const invalid = (message: string) => new ApiError(422, 'INVALID_SCHEDULE', message);
const conflict = (message: string) => new ApiError(409, 'CURRICULUM_CONFLICT', message);

function modulesForWrite(modules: DraftInput['modules']) {
  return modules.map(({ title, lessons }, position) => ({
    title, position, lessons: { create: lessons.map((lesson, index) => ({ ...lesson, position: index })) },
  }));
}

export async function createVersion(courseId: string) {
  return db.$transaction(async transaction => {
    await transaction.$queryRaw`SELECT id FROM "Course" WHERE id = ${courseId}::uuid FOR UPDATE`;
    const source = await transaction.courseVersion.findFirst({
      where: { courseId }, orderBy: { number: 'desc' }, include: outline,
    });
    if (!source) throw missing('Course');
    if (!source.publishedAt) throw conflict('Publish the current draft before creating another version.');
    return transaction.courseVersion.create({
      data: {
        courseId, title: source.title, description: source.description, number: source.number + 1,
        modules: { create: modulesForWrite(source.modules.map(module => ({
          title: module.title,
          lessons: module.lessons.map(({ title, type, description, required, assetRef, durationSeconds }) =>
            ({ title, type, description, required, assetRef: assetRef ?? undefined, durationSeconds: durationSeconds ?? undefined })),
        }))) },
        resources: { create: source.resources.map(({ title, type, reference, position }) =>
          ({ title, type, reference, position })) },
      },
      include: outline,
    });
  });
}

export async function saveDraft(id: string, input: DraftInput) {
  return db.$transaction(async transaction => {
    await transaction.$queryRaw`SELECT id FROM "CourseVersion" WHERE id = ${id}::uuid FOR UPDATE`;
    const version = await transaction.courseVersion.findUnique({ where: { id }, include: outline });
    if (!version) throw missing('Course version');
    if (version.publishedAt || version.revision !== input.revision) {
      throw conflict('This draft changed or was published. Reload it before editing.');
    }
    const snapshot = (item: typeof version) => ({
      title: item.title, description: item.description, modules: item.modules, resources: item.resources,
    });
    await transaction.courseContentRevision.upsert({
      where: { versionId_revision: { versionId: id, revision: version.revision } },
      create: { versionId: id, revision: version.revision, snapshot: snapshot(version), editedAt: null }, update: {},
    });
    await transaction.lesson.deleteMany({ where: { module: { versionId: id } } });
    await transaction.courseModule.deleteMany({ where: { versionId: id } });
    await transaction.courseResource.deleteMany({ where: { versionId: id } });
    const saved = await transaction.courseVersion.update({
      where: { id },
      data: {
        title: input.title, description: input.description, revision: { increment: 1 },
        modules: { create: modulesForWrite(input.modules) },
        resources: { create: input.resources.map((resource, position) => ({ ...resource, position })) },
      },
      include: outline,
    });
    await transaction.courseContentRevision.create({ data: {
      versionId: id, revision: saved.revision, snapshot: snapshot(saved),
    } });
    return saved;
  });
}

export async function publishVersion(id: string, revision: number) {
  return db.$transaction(async transaction => {
    await transaction.$queryRaw`SELECT id FROM "CourseVersion" WHERE id = ${id}::uuid FOR UPDATE`;
    const version = await transaction.courseVersion.findUnique({ where: { id }, include: outline });
    if (!version) throw missing('Course version');
    if (version.revision !== revision) throw conflict('This draft changed. Reload it before publishing.');
    if (version.publishedAt) return version;
    if (!version.modules.length || version.modules.some(module => !module.lessons.length)) {
      throw new ApiError(422, 'EMPTY_CURRICULUM', 'Add at least one lesson to every module before publishing.');
    }
    return transaction.courseVersion.update({ where: { id }, data: { publishedAt: new Date() }, include: outline });
  });
}

export async function setVersionArchive(id: string, actorId: string, archived: boolean) {
  return db.$transaction(async transaction => {
    await transaction.$queryRaw`SELECT id FROM "CourseVersion" WHERE id = ${id}::uuid FOR UPDATE`;
    const version = await transaction.courseVersion.findUnique({ where: { id } });
    if (!version) throw missing('Course version');
    if (!version.publishedAt) throw conflict('Only published course versions can be archived.');
    if (Boolean(version.archivedAt) === archived) return version;
    return transaction.courseVersion.update({
      where: { id },
      data: {
        archivedAt: archived ? new Date() : null,
        history: { create: { actorId, action: archived ? 'ARCHIVED' : 'RESTORED' } },
      },
    });
  });
}

export async function createBatch(input: BatchInput) {
  if (input.startsAt >= input.endsAt) throw invalid('The batch end must be after its start.');
  return db.$transaction(async transaction => {
    await transaction.$queryRaw`SELECT id FROM "CourseVersion" WHERE id = ${input.versionId}::uuid FOR UPDATE`;
    const version = await transaction.courseVersion.findUnique({ where: { id: input.versionId }, include: outline });
    if (!version?.publishedAt) throw invalid('Select a published course version.');
    if (version.archivedAt) throw conflict('Restore this course version before scheduling a new batch.');
    const supplied = new Map(input.modules.map(schedule => [schedule.moduleId, schedule]));
    if (supplied.size !== input.modules.length || supplied.size !== version.modules.length) {
      throw invalid('Schedule every module exactly once.');
    }
    let previous: { release: Date; deadline: Date } | undefined;
    const modules = version.modules.map(module => {
      const schedule = supplied.get(module.id);
      if (!schedule || schedule.releasesAt < input.startsAt || schedule.deadlineAt > input.endsAt ||
          schedule.releasesAt >= schedule.deadlineAt ||
          (previous && (schedule.releasesAt < previous.release || schedule.deadlineAt < previous.deadline))) {
        throw invalid('Module releases and deadlines must follow course order and fall inside the batch.');
      }
      previous = { release: schedule.releasesAt, deadline: schedule.deadlineAt };
      const overrides = new Map(schedule.lessons.map(lesson => [lesson.lessonId, lesson.releasesAt]));
      if (overrides.size !== schedule.lessons.length) throw invalid('Schedule each lesson at most once.');
      const lessons = module.lessons.map(lesson => {
        const inheritsRelease = !overrides.has(lesson.id);
        const releasesAt = overrides.get(lesson.id) ?? schedule.releasesAt;
        overrides.delete(lesson.id);
        if (releasesAt < schedule.releasesAt || releasesAt >= schedule.deadlineAt) {
          throw invalid('Lesson releases must fall inside their module schedule.');
        }
        return { lessonId: lesson.id, releasesAt, inheritsRelease };
      });
      if (overrides.size) throw invalid('A lesson does not belong to its scheduled module.');
      return { moduleId: module.id, releasesAt: schedule.releasesAt, deadlineAt: schedule.deadlineAt, lessons };
    });
    const batch = await transaction.batch.create({
      data: {
        versionId: version.id, name: input.name, timezone: input.timezone,
        startsAt: input.startsAt, endsAt: input.endsAt, delivery: input.delivery,
      },
    });
    for (const { lessons, ...schedule } of modules) {
      const module = await transaction.batchModule.create({
        data: { ...schedule, versionId: version.id, batchId: batch.id },
      });
      await transaction.batchLesson.createMany({
        data: lessons.map(lesson => ({
          ...lesson, batchModuleId: module.id, moduleId: module.moduleId, batchId: batch.id,
        })),
      });
    }
    return batch;
  });
}

export async function grantEnrollment(batchId: string, learner: string, actorId: string, organizationId?: string) {
  return db.$transaction(async transaction => {
    if (organizationId) await lockOrganization(transaction, organizationId);
    const scope = organizationId ? { organizationId, batchId } : undefined;
    const grant = scope ? await requireOrganizationBatch(transaction, scope, actorId) : null;
    await transaction.$queryRaw`SELECT id FROM "Batch" WHERE id = ${batchId}::uuid FOR UPDATE`;
    const batch = await transaction.batch.findUnique({ where: { id: batchId } });
    if (!batch) throw missing('Batch');
    const student = await transaction.user.findFirst({
      where: {
        ...(learner.includes('@') ? { email: learner.trim().toLowerCase() }
          : /^\d+$/.test(learner) ? { identities: { some: { provider: 'ONEAUTH', subject: learner } } } : { id: learner }),
        role: 'STUDENT', suspendedAt: null,
        ...(scope ? { verifiedAt: { not: null } }
          : { OR: [{ verifiedAt: { not: null } }, { identities: { some: { provider: 'ONEAUTH' } } }] }),
        ...(scope && { organizations: { some: { organizationId, revokedAt: null } } }),
      },
      select: { id: true },
    });
    if (!student) throw invalid('This learner is not eligible for this grant.');
    const existing = await transaction.enrollment.findUnique({
      where: { userId_batchId: { batchId, userId: student.id } },
    });
    if (scope && existing && existing.organizationId !== organizationId) {
      throw invalid('This learner is not eligible for this grant.');
    }
    if (existing?.revokedAt) throw conflict('Access was revoked. An explicit restoration policy is required.');
    if (existing) return existing;
    if (batch.endsAt <= new Date()) throw invalid('This batch has ended.');
    if (grant && await transaction.enrollment.count({ where: scope }) >= grant.quota) {
      throw new ApiError(409, 'QUOTA_EXHAUSTED', 'This organization has used all allocated seats for this batch.');
    }
    return transaction.enrollment.create({
      data: { batchId, organizationId, userId: student.id, events: { create: { action: 'GRANTED', actorId } } },
    });
  });
}

export async function updateBatchWindow(id: string, input: import('zod').infer<typeof import('./validation.js').batchWindowInput>) {
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Batch" WHERE id = ${id}::uuid FOR UPDATE`;
    const batch = await tx.batch.findUnique({ where: { id } });
    if (!batch) throw missing('Batch');
    const outside = { OR: [{ startsAt: { lt: input.startsAt } }, { endsAt: { gt: input.endsAt } }] };
    const modules = await tx.batchModule.findMany({ where: { batchId: id, removedAt: null }, include: {
      lessons: { where: { removedAt: null }, include: { organizationReleases: { select: { releasesAt: true } } } },
    } });
    for (const module of modules) {
      const deadline = module.deadlineAt.getTime() === batch.endsAt.getTime() ? input.endsAt : module.deadlineAt;
      if (module.releasesAt < input.startsAt || deadline > input.endsAt || module.releasesAt >= deadline ||
          module.lessons.some(lesson => lesson.releasesAt >= deadline || (lesson.deadlineAt && lesson.deadlineAt > deadline) || lesson.organizationReleases.some(release => release.releasesAt >= deadline))) {
        throw invalid('Keep all module and lesson schedules inside the batch dates.');
      }
    }
    if (await tx.lectureBatch.count({ where: { batchId: id, lecture: { status: { not: 'CANCELLED' }, ...outside } } }) ||
        await tx.batchEvent.count({ where: { batchId: id, canceledAt: null, ...outside } })) {
      throw invalid('Keep scheduled lectures and events inside the batch dates.');
    }
    if (batch.endsAt.getTime() !== input.endsAt.getTime()) {
      await tx.batchModule.updateMany({ where: { batchId: id, removedAt: null, deadlineAt: batch.endsAt }, data: { deadlineAt: input.endsAt } });
    }
    return tx.batch.update({ where: { id }, data: { ...input, contentRevision: { increment: 1 } } });
  });
}

export async function updateLessonRelease(batchId: string, lessonId: string, releasesAt: Date) {
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Batch" WHERE id = ${batchId}::uuid FOR UPDATE`;
    const lesson = await tx.batchLesson.findUnique({ where: { id_batchId: { id: lessonId, batchId } }, include: {
      batchModule: true, organizationReleases: { select: { releasesAt: true } },
    } });
    if (!lesson || lesson.removedAt || lesson.batchModule.removedAt) throw missing('Scheduled lesson');
    if (releasesAt < lesson.batchModule.releasesAt || releasesAt >= (lesson.deadlineAt ?? lesson.batchModule.deadlineAt) ||
        lesson.organizationReleases.some(release => release.releasesAt < releasesAt)) {
      throw invalid('Place the release inside its module and before any institution-specific release.');
    }
    await tx.batch.update({ where: { id: batchId }, data: { contentRevision: { increment: 1 } } });
    return tx.batchLesson.update({ where: { id: lesson.id }, data: { releasesAt, inheritsRelease: false } });
  });
}

export async function revokeEnrollment(id: string, actorId: string, scope?: OrganizationScope) {
  return db.$transaction(async transaction => {
    if (scope) {
      await lockOrganization(transaction, scope.organizationId);
      await requireOrganizationBatch(transaction, scope, actorId);
    }
    const changed = await transaction.enrollment.updateMany({
      where: { id, ...scope, revokedAt: null }, data: { revokedAt: new Date() },
    });
    const enrollment = await transaction.enrollment.findFirst({ where: { id, ...scope } });
    if (!enrollment) throw scope ? organizationNotFound() : missing('Enrollment');
    if (changed.count) {
      await transaction.enrollmentEvent.create({ data: { enrollmentId: id, actorId, action: 'REVOKED' } });
    }
    return enrollment;
  });
}
