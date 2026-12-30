import type { Prisma } from '../generated/prisma/client.js';

// January 1, 2024 is included in the student-facing archive, in India time.
export const firstVisibleBatchStart = new Date('2024-01-02T00:00:00+05:30');
export const learnerBatchWindow = { startsAt: { gte: firstVisibleBatchStart } };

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
