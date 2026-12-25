import { db, z } from './classroom.mjs';

const legacyId = z.string().regex(/^[1-9]\d{0,18}$/);
const source = 'amoeba.public.users';
const fixture = z.object({
  asOf: z.iso.datetime({ offset: true }).transform(value => new Date(value)),
  batches: z.array(z.object({ amoebaRunId: legacyId, classroomBatchId: z.uuid() }).strict()).max(500),
  checks: z.array(z.object({
    amoebaUserId: legacyId, oneAuthSubject: legacyId, amoebaRunId: legacyId,
    expected: z.enum(['ACTIVE', 'UPCOMING', 'ENDED', 'REVOKED', 'NO_ENROLLMENT']),
  }).strict()).min(1).max(1000),
}).strict();

export async function reconcileAccess(input) {
  const { asOf, batches, checks } = fixture.parse(input);
  const mapping = new Map(batches.map(row => [row.amoebaRunId, row.classroomBatchId]));
  if (mapping.size !== batches.length || new Set(mapping.values()).size !== batches.length ||
    new Set(checks.map(row => row.amoebaUserId + ':' + row.amoebaRunId)).size !== checks.length) {
    throw new Error('Duplicate or ambiguous mapping.');
  }

  return db.$transaction(async transaction => {
    await transaction.$executeRaw`SET TRANSACTION READ ONLY`;
    const refs = await transaction.legacyUserRef.findMany({
      where: { source, key: { in: [...new Set(checks.map(row => row.amoebaUserId))] } },
      select: { key: true, userId: true, user: { select: { role: true, verifiedAt: true, suspendedAt: true } } },
    });
    const identities = await transaction.authIdentity.findMany({
      where: { provider: 'ONEAUTH', subject: { in: [...new Set(checks.map(row => row.oneAuthSubject))] } },
      select: { subject: true, userId: true },
    });
    const targetBatches = await transaction.batch.findMany({
      where: { id: { in: [...mapping.values()] } }, select: { id: true, startsAt: true, endsAt: true },
    });
    const refsByKey = new Map(refs.map(row => [row.key, row]));
    const identitiesBySubject = new Map(identities.map(row => [row.subject, row]));
    const batchesById = new Map(targetBatches.map(row => [row.id, row]));
    const enrollments = await transaction.enrollment.findMany({
      where: { OR: checks.flatMap(row => {
        const reference = refsByKey.get(row.amoebaUserId);
        const batchId = mapping.get(row.amoebaRunId);
        return reference && batchId ? [{ userId: reference.userId, batchId }] : [];
      }) },
      select: { userId: true, batchId: true, grantedAt: true, revokedAt: true },
    });

    const enrollmentsByPair = new Map(enrollments.map(row => [row.userId + ':' + row.batchId, row]));
    const counts = { matched: 0, missingIdentity: 0, identityMismatch: 0, ineligibleAccount: 0, missingBatch: 0, accessMismatch: 0 };
    const mismatches = [];
    for (const [index, row] of checks.entries()) {
      const user = refsByKey.get(row.amoebaUserId);
      const identity = identitiesBySubject.get(row.oneAuthSubject);
      if (!user || !identity) { counts.missingIdentity++; continue; }
      if (user.userId !== identity.userId) { counts.identityMismatch++; continue; }
      if (user.user.role !== 'STUDENT' || !user.user.verifiedAt || user.user.suspendedAt) {
        counts.ineligibleAccount++;
        continue;
      }
      const batch = batchesById.get(mapping.get(row.amoebaRunId) ?? '');
      if (!batch) { counts.missingBatch++; continue; }
      const enrollment = enrollmentsByPair.get(user.userId + ':' + batch.id);
      const actual = !enrollment || enrollment.grantedAt > asOf ? 'NO_ENROLLMENT' :
        enrollment.revokedAt && enrollment.revokedAt <= asOf ? 'REVOKED' :
        batch.endsAt <= asOf ? 'ENDED' : batch.startsAt > asOf ? 'UPCOMING' : 'ACTIVE';
      if (actual === row.expected) counts.matched++;
      else { counts.accessMismatch++; mismatches.push({ row: index + 1, expected: row.expected, actual }); }
    }
    return { checked: checks.length, ...counts, mismatches };
  }, { isolationLevel: 'RepeatableRead', timeout: 15_000 });
}
