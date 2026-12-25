import type { Prisma } from '../generated/prisma/client.js';
import { ApiError } from '../errors.js';

export const organizationNotFound = () => new ApiError(404, 'NOT_FOUND', 'Organization or batch not found.');
export type OrganizationScope = { organizationId: string; batchId: string };

export async function lockOrganization(transaction: Prisma.TransactionClient, id: string) {
  await transaction.$queryRaw`SELECT id FROM "Organization" WHERE id = ${id}::uuid FOR UPDATE`;
}

export async function requireOrganization(transaction: Prisma.TransactionClient, organizationId: string, userId: string) {
  const member = await transaction.organizationMember.findFirst({
    where: { organizationId, userId, revokedAt: null, organization: { disabledAt: null }, user: {
      role: 'ORG_ADMIN', verifiedAt: { not: null }, suspendedAt: null,
    } },
    select: { organization: { select: { id: true, slug: true, name: true } } },
  });
  if (!member) throw organizationNotFound();
  return member.organization;
}

export async function requireOrganizationBatch(transaction: Prisma.TransactionClient, scope: OrganizationScope, userId: string) {
  await requireOrganization(transaction, scope.organizationId, userId);
  const grant = await transaction.organizationBatch.findUnique({
    where: { organizationId_batchId: scope },
  });
  if (!grant) throw organizationNotFound();
  return grant;
}
