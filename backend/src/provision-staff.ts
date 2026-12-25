import { open, constants } from 'node:fs/promises';
import { z } from 'zod';
import { db } from './db.js';
import { encryptMfaSecret } from './auth/staff-mfa.js';
import { config } from './config.js';

try {
  const [file] = process.argv.slice(2);
  if (!file) throw new Error('Provide an operator-only provisioning file.');
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  let input: unknown;
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || (stat.mode & 0o077) !== 0 || stat.size > 4096) {
      throw new Error('Use a private provisioning file.');
    }
    input = JSON.parse(await handle.readFile('utf8')) as unknown;
  } finally {
    await handle.close();
  }
  const roleGrant = z.object({
    role: z.enum(['ADMIN', 'SUPER_ADMIN', 'ORG_ADMIN']),
    operator: z.string().trim().min(1).max(120),
    authenticatorSecret: z.string().regex(/^[A-Z2-7]{32,128}$/),
  });
  const grant = z.union([
    roleGrant.extend({ email: z.string().trim().toLowerCase().pipe(z.email().max(254)) }).strict(),
    roleGrant.extend({ oneauthSubject: z.string().regex(/^[1-9]\d{0,18}$/) }).strict(),
  ]).parse(input);

  await db.$transaction(async transaction => {
    const user = 'oneauthSubject' in grant
      ? (await transaction.authIdentity.findUnique({
        where: { provider_subject: { provider: 'ONEAUTH', subject: grant.oneauthSubject } }, include: { user: true },
      }))?.user
      : await transaction.user.findFirst({ where: { email: grant.email, credential: { isNot: null } } });
    if (!user?.verifiedAt || user.suspendedAt || (config.ONEAUTH_ONLY && !('oneauthSubject' in grant))) {
      throw new Error('A verified account using the configured sign-in method is required.');
    }
    await transaction.$queryRaw`SELECT id FROM "User" WHERE id = ${user.id}::uuid FOR UPDATE`;
    const updated = await transaction.user.updateMany({
      where: { id: user.id, suspendedAt: null, verifiedAt: { not: null } }, data: { role: grant.role },
    });
    if (!updated.count) throw new Error('The account changed during provisioning.');
    const encryptedKey = encryptMfaSecret(user.id, grant.authenticatorSecret);
    await transaction.staffMfa.upsert({
      where: { userId: user.id }, create: { userId: user.id, encryptedKey },
      update: { encryptedKey, lastCounter: null },
    });
    await transaction.session.deleteMany({ where: { userId: user.id } });
    await transaction.staffOAuthChallenge.deleteMany({ where: { userId: user.id } });
    await transaction.staffProvisionEvent.create({ data: { userId: user.id, role: grant.role, operator: grant.operator } });
  });
  console.log('Staff auth role provisioned. Existing sessions revoked.');
} catch {
  console.error('Staff provisioning failed. Check the approved target, private file, and verified account.');
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
