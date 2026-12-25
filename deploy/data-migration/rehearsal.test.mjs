import assert from 'node:assert/strict';
import test from 'node:test';
import { config, db } from './classroom.mjs';
import { rehearseOneAuthImport } from './import-oneauth.mjs';
import { reconcileAccess } from './reconcile-access.mjs';

test('migration tools reconcile identities and enrollment decisions', async t => {
  t.after(() => db.$disconnect());
  const target = new URL(config.DATABASE_URL);
  assert.equal(target.hostname, '127.0.0.1');
  assert.equal(target.pathname, '/classroom_test');
  assert.equal(target.username, 'classroom');
  const [connected] = await db.$queryRaw`SELECT current_database() AS name, current_user AS role`;
  assert.deepEqual(connected, { name: 'classroom_test', role: 'classroom' });

  const fixture = [{ amoebaUserId: '701', oneauthSubject: '702', displayName: 'OneAuth learner' }];
  assert.deepEqual(await rehearseOneAuthImport(fixture, false), { new: 1, matched: 0, conflicts: 0, applied: false });
  assert.deepEqual(await rehearseOneAuthImport(fixture, true), { new: 1, matched: 0, conflicts: 0, applied: true });
  assert.deepEqual(await rehearseOneAuthImport(fixture, true), { new: 0, matched: 1, conflicts: 0, applied: true });
  assert.deepEqual(await rehearseOneAuthImport([{ ...fixture[0], oneauthSubject: '707' }], true),
    { new: 0, matched: 0, conflicts: 1, applied: false });

  const identity = await db.authIdentity.findUniqueOrThrow({ where: { provider_subject: { provider: 'ONEAUTH', subject: '702' } } });
  const asOf = new Date();
  const startsAt = new Date(asOf.getTime() - 60_000);
  const endsAt = new Date(asOf.getTime() + 60_000);
  const version = await db.courseVersion.create({ data: {
    course: { create: { slug: 'migration-rehearsal-fixture' } },
    number: 1, title: 'Migration fixture', description: '', publishedAt: startsAt,
  } });
  const batch = { versionId: version.id, startsAt, endsAt, timezone: 'UTC' };
  const assigned = await db.batch.create({ data: { ...batch, name: 'Assigned' } });
  const unassigned = await db.batch.create({ data: { ...batch, name: 'Unassigned' } });
  await db.enrollment.create({ data: { userId: identity.userId, batchId: assigned.id, grantedAt: startsAt } });

  const reconciliation = {
    asOf: asOf.toISOString(),
    batches: [{ amoebaRunId: '703', classroomBatchId: assigned.id }, { amoebaRunId: '704', classroomBatchId: unassigned.id }],
    checks: [
      { amoebaUserId: '701', oneAuthSubject: '702', amoebaRunId: '703', expected: 'ACTIVE' },
      { amoebaUserId: '701', oneAuthSubject: '702', amoebaRunId: '704', expected: 'NO_ENROLLMENT' },
      { amoebaUserId: '705', oneAuthSubject: '702', amoebaRunId: '703', expected: 'ACTIVE' },
    ],
  };
  const comparison = await reconcileAccess(reconciliation);
  assert.equal(comparison.matched, 2);
  assert.equal(comparison.missingIdentity, 1);
  reconciliation.checks[1].expected = 'ACTIVE';
  assert.deepEqual((await reconcileAccess(reconciliation)).mismatches, [
    { row: 2, expected: 'ACTIVE', actual: 'NO_ENROLLMENT' },
  ]);
});
