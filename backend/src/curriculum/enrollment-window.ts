import type { Prisma } from '../generated/prisma/client.js';

type EnrollmentWindow = {
  revokedAt: Date | null;
  accessEndsAt: Date | null;
  batch: { startsAt: Date; endsAt: Date };
};

export function enrollmentEnd(enrollment: EnrollmentWindow) {
  return enrollment.accessEndsAt ?? enrollment.batch.endsAt;
}

export function enrollmentStatus(enrollment: EnrollmentWindow, now: Date) {
  if (enrollment.revokedAt) return 'REVOKED';
  if (enrollmentEnd(enrollment) <= now) return 'ENDED';
  if (enrollment.batch.startsAt > now) return 'UPCOMING';
  return 'ACTIVE';
}

export function enrollmentEndingAfter(now: Date, from?: Date): Prisma.EnrollmentWhereInput {
  const end = { gt: now, ...(from && { gte: from }) };
  return { OR: [{ accessEndsAt: end }, { accessEndsAt: null, batch: { endsAt: end } }] };
}
