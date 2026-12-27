import { z } from 'zod';
import { db } from '../db.js';
import { ApiError } from '../errors.js';
import type { Prisma } from '../generated/prisma/client.js';
import { lockOrganization, requireOrganizationBatch, type OrganizationScope } from '../organizations/policy.js';

export const renameInput = z.object({
  kind: z.enum(['section', 'lesson']),
  id: z.uuid(),
  title: z.string().trim().min(1).max(180),
}).strict();

export function nameOverrides(value: Prisma.JsonValue | undefined) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

export function contentName(names: Prisma.JsonObject, id: string, fallback: string) {
  const override = names[id];
  return typeof override === 'string' ? override : fallback;
}

const missing = () => new ApiError(404, 'NOT_FOUND', 'Section or lesson not found in this batch.');

export async function organizationContentNames(scope: OrganizationScope, actor: string) {
  return db.$transaction(async tx => {
    const grant = await requireOrganizationBatch(tx, scope, actor);
    const names = nameOverrides(grant.contentNames);
    const sections = await tx.batchModule.findMany({
      where: { batchId: scope.batchId, removedAt: null },
      orderBy: { module: { position: 'asc' } },
      select: { id: true, titleOverride: true, module: { select: { title: true } }, lessons: {
        where: { removedAt: null }, orderBy: { lesson: { position: 'asc' } },
        select: { id: true, titleOverride: true, lesson: { select: { title: true } } },
      } },
    });
    return sections.map(section => ({
      id: section.id, title: contentName(names, section.id, section.titleOverride ?? section.module.title),
      lessons: section.lessons.map(item => ({
        id: item.id, title: contentName(names, item.id, item.titleOverride ?? item.lesson.title),
      })),
    }));
  }, { isolationLevel: 'RepeatableRead' });
}

export async function renameContent(batchId: string, input: z.infer<typeof renameInput>,
  org?: { scope: OrganizationScope; actor: string }) {
  return db.$transaction(async tx => {
    if (org) await lockOrganization(tx, org.scope.organizationId);
    const grant = org && await requireOrganizationBatch(tx, org.scope, org.actor);
    const where = { id: input.id, batchId, removedAt: null };
    const item = input.kind === 'section'
      ? await tx.batchModule.findFirst({ where, select: { id: true } })
      : await tx.batchLesson.findFirst({ where: { ...where, batchModule: { removedAt: null } }, select: { id: true } });
    if (!item) throw missing();
    if (org && grant) {
      await tx.organizationBatch.update({
        where: { organizationId_batchId: org.scope },
        data: { contentNames: { ...nameOverrides(grant.contentNames), [item.id]: input.title } },
      });
    } else if (input.kind === 'section') {
      await tx.batchModule.update({ where: { id: item.id }, data: { titleOverride: input.title } });
    } else {
      await tx.batchLesson.update({ where: { id: item.id }, data: { titleOverride: input.title } });
    }
    return { id: item.id, title: input.title };
  });
}
