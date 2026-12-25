import { db, z } from './classroom.mjs';

const learner = z.object({
  oneauthSubject: z.string().regex(/^[1-9]\d{0,18}$/),
  amoebaUserId: z.string().regex(/^[1-9]\d{0,18}$/),
  displayName: z.string().trim().min(1).max(100),
}).strict();

const source = 'amoeba.public.users';

export async function rehearseOneAuthImport(input, apply) {
  const rows = z.array(learner).max(500).parse(input);
  if (new Set(rows.map(row => row.oneauthSubject)).size !== rows.length ||
      new Set(rows.map(row => row.amoebaUserId)).size !== rows.length) {
    throw new Error('Input contains duplicate identity or legacy keys.');
  }
  return db.$transaction(async transaction => {
    const result = { new: 0, matched: 0, conflicts: 0 };
    for (const row of rows) {
      const identity = await transaction.authIdentity.findUnique({
        where: { provider_subject: { provider: 'ONEAUTH', subject: row.oneauthSubject } },
      });
      const legacy = await transaction.legacyUserRef.findUnique({
        where: { source_key: { source, key: row.amoebaUserId } },
      });
      if (identity || legacy) {
        if (!identity || !legacy || identity.userId !== legacy.userId) result.conflicts++;
        else result.matched++;
      } else {
        result.new++;
      }
    }

    if (apply && result.conflicts === 0) {
      for (const row of rows) {
        if (await transaction.legacyUserRef.findUnique({
          where: { source_key: { source, key: row.amoebaUserId } },
        })) continue;
        await transaction.user.create({
          data: {
            displayName: row.displayName, verifiedAt: new Date(),
            identities: { create: { provider: 'ONEAUTH', subject: row.oneauthSubject } },
            legacyRefs: { create: { source, key: row.amoebaUserId } },
          },
        });
      }
    }
    return { ...result, applied: apply && result.conflicts === 0 };
  });
}
