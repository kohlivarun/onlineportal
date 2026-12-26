import type { z } from 'zod';
import type { Prisma } from '../generated/prisma/client.js';
import { db } from '../db.js';
import { ApiError } from '../errors.js';
import type { batchContentInput } from './validation.js';

const include = {
  version: { select: { title: true, number: true } },
  modules: { where: { removedAt: null }, orderBy: { module: { position: 'asc' } }, include: {
    module: { select: { title: true } },
    lessons: { where: { removedAt: null }, orderBy: { lesson: { position: 'asc' } }, include: {
      lesson: true,
      organizationReleases: { select: { releasesAt: true } },
    } },
  } },
} as const satisfies Prisma.BatchInclude;

const invalid = (message: string) => new ApiError(422, 'INVALID_SCHEDULE', message);
const missing = () => new ApiError(404, 'NOT_FOUND', 'Batch not found.');

export async function batchContent(id: string) {
  const batch = await db.batch.findUnique({ where: { id }, include });
  if (!batch) throw missing();
  return batch;
}

export async function saveBatchContent(id: string, input: z.infer<typeof batchContentInput>) {
  await db.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Batch" WHERE id = ${id}::uuid FOR UPDATE`;
    const batch = await tx.batch.findUnique({ where: { id }, include });
    if (!batch) throw missing();
    if (batch.contentRevision !== input.revision) throw new ApiError(409, 'CONTENT_CHANGED', 'Content changed. Reload the page before saving.');
    const current = new Map(batch.modules.map(section => [section.id, section]));
    if (input.sections.length !== current.size) throw invalid('Update dates for every inherited section.');
    for (const section of input.sections) {
      const previous = current.get(section.id);
      if (!previous) throw invalid('Each section must belong to this batch and appear once.');
      current.delete(section.id);
      if (section.releasesAt < batch.startsAt || section.deadlineAt > batch.endsAt || section.releasesAt >= section.deadlineAt) {
        throw invalid('Section dates must be ordered and fall inside the batch dates.');
      }
      const lessons = new Map(previous.lessons.map(item => [item.id, item]));
      if (section.lessons.length !== lessons.size) throw invalid('Update dates for every inherited lesson.');
      await tx.batchModule.update({ where: { id: section.id }, data: {
        releasesAt: section.releasesAt, deadlineAt: section.deadlineAt,
      } });
      for (const item of section.lessons) {
        const existing = lessons.get(item.id);
        if (!existing) throw invalid('Each lesson must belong to this section and appear once.');
        lessons.delete(item.id);
        const releasesAt = item.releasesAt ?? section.releasesAt;
        const end = item.deadlineAt ?? section.deadlineAt;
        if (releasesAt < section.releasesAt || end > section.deadlineAt || releasesAt >= end ||
            existing.organizationReleases.some(override => override.releasesAt < releasesAt || override.releasesAt >= end)) {
          throw invalid('Content dates and organization releases must fall inside the section dates.');
        }
        await tx.batchLesson.update({ where: { id: item.id }, data: {
          releasesAt, deadlineAt: item.deadlineAt, inheritsRelease: item.releasesAt === null,
        } });
      }
    }
    await tx.batch.update({ where: { id }, data: { restrictPrevious: input.restrictPrevious, contentRevision: { increment: 1 } } });
  }, { timeout: 30_000 });
  return batchContent(id);
}
