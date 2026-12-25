import { hash, verify, argon2id } from 'argon2';
import { db } from '../db.js';
import { ApiError } from '../errors.js';
import type { Prisma, User } from '../generated/prisma/client.js';
import { digest, opaqueToken } from './tokens.js';
import type { AccountMail } from './mail.js';
import { mfaReady, otpCounter } from './staff-mfa.js';

const hour = 60 * 60 * 1000;
export const sessionDuration = 8 * hour;
export const staffChallengeDuration = 5 * 60 * 1000;
const passwordOptions = { type: argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;
let dummyHash: Promise<string> | undefined;
const invalidLogin = () => new ApiError(401, 'INVALID_LOGIN', 'Email or password is incorrect.');
const expiredLink = () => new ApiError(400, 'LINK_INVALID', 'This link is invalid or has expired.');

export const publicAccount = (user: User) => ({
  id: user.id, email: user.email, displayName: user.displayName, role: user.role,
});

function checkAccount(user: User) {
  if (user.suspendedAt || !user.verifiedAt) {
    throw new ApiError(403, 'ACCOUNT_UNAVAILABLE', 'This account cannot sign in here yet.');
  }
}

function queueMail(mail: AccountMail, email: string, type: 'signup' | 'reset', token: string) {
  void Promise.resolve().then(() => mail(email, type, token)).catch(() => {
    console.error('Classroom account email delivery failed', { type });
  });
}

async function lockAccount(transaction: Prisma.TransactionClient, userId: string) {
  await transaction.$queryRaw`SELECT id FROM "User" WHERE id = ${userId}::uuid FOR UPDATE`;
}

export async function createSession(
  transaction: Prisma.TransactionClient,
  user: User,
  method: 'local' | 'google' | 'oneauth',
  mfaAt?: Date,
) {
  checkAccount(user);
  if (user.role !== 'STUDENT' && !mfaAt) {
    throw new ApiError(403, 'STAFF_MFA_REQUIRED', 'Staff must enter an authenticator code.');
  }
  const token = opaqueToken();
  await transaction.session.create({
    data: { userId: user.id, tokenDigest: digest(token), expiresAt: new Date(Date.now() + sessionDuration), mfaAt },
  });
  await transaction.loginActivity.create({ data: { userId: user.id, method } });
  return { token, account: publicAccount(user) };
}

export async function requestSignup(email: string, mail: AccountMail) {
  if (await db.user.findUnique({ where: { email }, select: { id: true } })) return;
  const token = opaqueToken();
  await db.emailSignup.create({ data: { digest: digest(token), email, expiresAt: new Date(Date.now() + hour) } });
  queueMail(mail, email, 'signup', token);
}

export async function completeSignup(token: string, displayName: string, password: string) {
  const key = digest(token);
  const signup = await db.emailSignup.findUnique({ where: { digest: key } });
  if (!signup || signup.expiresAt <= new Date()) throw expiredLink();
  const passwordHash = await hash(password, passwordOptions);

  return db.$transaction(async transaction => {
    const consumed = await transaction.emailSignup.deleteMany({
      where: { digest: key, expiresAt: { gt: new Date() } },
    });
    if (!consumed.count) throw expiredLink();
    const user = await transaction.user.create({
      data: {
        displayName, email: signup.email, verifiedAt: new Date(),
        credential: { create: { passwordHash } },
      },
    });
    return createSession(transaction, user, 'local');
  });
}

export async function localLogin(email: string, password: string, code?: string) {
  const candidate = await db.user.findUnique({ where: { email }, include: { credential: true } });
  const passwordHash = candidate?.credential?.passwordHash;
  const comparable = passwordHash ?? await (dummyHash ??= hash(opaqueToken(), passwordOptions));
  if (!await verify(comparable, password) || !candidate || !passwordHash) throw invalidLogin();

  return db.$transaction(async transaction => {
    await lockAccount(transaction, candidate.id);
    const current = await transaction.user.findUnique({
      where: { id: candidate.id }, include: { credential: true },
    });
    if (!current || current.credential?.passwordHash !== passwordHash) throw invalidLogin();
    checkAccount(current);
    if (current.role === 'STUDENT') return createSession(transaction, current, 'local');
    await verifyStaffCode(transaction, current.id, code);
    return createSession(transaction, current, 'local', new Date());
  });
}

async function verifyStaffCode(transaction: Prisma.TransactionClient, userId: string, code?: string) {
  const staff = await transaction.staffMfa.findUnique({ where: { userId } });
  const counter = staff && code ? otpCounter(userId, staff.encryptedKey, code) : null;
  if (!staff || counter === null || (staff.lastCounter !== null && staff.lastCounter >= counter)) {
    throw new ApiError(403, 'STAFF_MFA_REQUIRED', 'Enter a current authenticator code for this staff account.');
  }
  await transaction.staffMfa.update({ where: { userId }, data: { lastCounter: counter } });
}

export async function completeStaffOAuth(challengeToken: string, code: string) {
  const key = digest(challengeToken);
  return db.$transaction(async transaction => {
    const challenge = await transaction.staffOAuthChallenge.findUnique({ where: { digest: key } });
    if (!challenge || challenge.expiresAt <= new Date()) throw expiredLink();
    await lockAccount(transaction, challenge.userId);
    const consumed = await transaction.staffOAuthChallenge.deleteMany({ where: { digest: key, expiresAt: { gt: new Date() } } });
    if (!consumed.count) throw expiredLink();
    const user = await transaction.user.findUniqueOrThrow({ where: { id: challenge.userId } });
    checkAccount(user);
    if (user.role === 'STUDENT') throw expiredLink();
    await verifyStaffCode(transaction, user.id, code);
    return createSession(transaction, user, 'oneauth', new Date());
  });
}

export async function requestReset(email: string, mail: AccountMail) {
  const user = await db.user.findUnique({ where: { email }, include: { credential: true } });
  if (!user?.credential || !user.verifiedAt || user.suspendedAt || user.role !== 'STUDENT') return;
  const token = opaqueToken();
  await db.accountToken.create({
    data: { digest: digest(token), purpose: 'RESET_PASSWORD', userId: user.id, expiresAt: new Date(Date.now() + hour) },
  });
  queueMail(mail, email, 'reset', token);
}

export async function completeReset(token: string, password: string) {
  const key = digest(token);
  const requested = await db.accountToken.findUnique({ where: { digest: key } });
  if (!requested || requested.usedAt || requested.expiresAt <= new Date()) throw expiredLink();
  const passwordHash = await hash(password, passwordOptions);

  await db.$transaction(async transaction => {
    await lockAccount(transaction, requested.userId);
    const user = await transaction.user.findUnique({ where: { id: requested.userId }, include: { credential: true } });
    if (!user?.credential || !user.verifiedAt || user.suspendedAt || user.role !== 'STUDENT') throw expiredLink();
    const now = new Date();
    const consumed = await transaction.accountToken.updateMany({
      where: { digest: key, purpose: 'RESET_PASSWORD', usedAt: null, expiresAt: { gt: now } },
      data: { usedAt: now },
    });
    if (!consumed.count) throw expiredLink();
    await transaction.accountToken.updateMany({
      where: { userId: user.id, purpose: 'RESET_PASSWORD', usedAt: null }, data: { usedAt: now },
    });
    await transaction.credential.update({ where: { userId: user.id }, data: { passwordHash } });
    await transaction.session.deleteMany({ where: { userId: user.id } });
  });
}

export async function providerLogin(identity: {
  provider: 'GOOGLE' | 'ONEAUTH';
  subject: string;
  verifiedEmail?: string;
  displayName?: string;
}, { allowGoogleSignup }: { allowGoogleSignup: boolean }) {
  return db.$transaction(async transaction => {
    if (identity.provider === 'ONEAUTH') {
      await transaction.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('classroom.oneauth'), hashtext(${identity.subject}))`;
    }
    const linked = await transaction.authIdentity.findUnique({
      where: { provider_subject: { provider: identity.provider, subject: identity.subject } },
    });
    const method = identity.provider === 'GOOGLE' ? 'google' : 'oneauth';
    if (linked) {
      await lockAccount(transaction, linked.userId);
      const user = await transaction.user.findUniqueOrThrow({ where: { id: linked.userId } });
      if (identity.provider === 'ONEAUTH' && user.role === 'STUDENT' && !user.verifiedAt && !user.suspendedAt) {
        const verified = await transaction.user.update({ where: { id: user.id }, data: { verifiedAt: new Date() } });
        return createSession(transaction, verified, method);
      }
      if (identity.provider === 'ONEAUTH' && user.role !== 'STUDENT') {
        checkAccount(user);
        if (!mfaReady() || !await transaction.staffMfa.findUnique({ where: { userId: user.id } })) {
          throw new ApiError(403, 'STAFF_MFA_REQUIRED', 'Staff authenticator enrollment is required.');
        }
        const challenge = opaqueToken();
        await transaction.staffOAuthChallenge.deleteMany({ where: { userId: user.id } });
        await transaction.staffOAuthChallenge.create({
          data: { digest: digest(challenge), userId: user.id, expiresAt: new Date(Date.now() + staffChallengeDuration) },
        });
        return { challenge };
      }
      return createSession(transaction, user, method);
    }

    if (identity.provider === 'ONEAUTH') {
      const user = await transaction.user.create({
        data: {
          displayName: identity.displayName || 'Classroom learner', verifiedAt: new Date(),
          identities: { create: { provider: 'ONEAUTH', subject: identity.subject } },
        },
      });
      return createSession(transaction, user, method);
    }

    if (!allowGoogleSignup || !identity.verifiedEmail) {
      throw new ApiError(403, 'IDENTITY_UNLINKED', 'This identity is not linked to a Classroom account.');
    }
    const existing = await transaction.user.findUnique({ where: { email: identity.verifiedEmail }, select: { id: true } });
    if (existing) {
      throw new ApiError(409, 'IDENTITY_UNLINKED', 'This identity needs to be linked through account recovery.');
    }

    const user = await transaction.user.create({
      data: {
        displayName: identity.displayName || 'Classroom learner',
        email: identity.verifiedEmail,
        verifiedAt: new Date(),
        identities: { create: { provider: identity.provider, subject: identity.subject } },
      },
    });
    return createSession(transaction, user, method);
  });
}

export async function activeSession(token: string | undefined) {
  if (!token) return null;
  const session = await db.session.findUnique({ where: { tokenDigest: digest(token) }, include: { user: true } });
  if (!session || session.expiresAt <= new Date() || session.user.suspendedAt ||
      !session.user.verifiedAt || (session.user.role !== 'STUDENT' && (!session.mfaAt || !mfaReady()))) return null;
  return session;
}

export async function changePassword(userId: string, currentPassword: string, password: string) {
  const existing = await db.credential.findUnique({ where: { userId }, include: { user: true } });
  if (!existing || existing.user.role !== 'STUDENT' || !await verify(existing.passwordHash, currentPassword)) {
    throw invalidLogin();
  }
  const passwordHash = await hash(password, passwordOptions);
  await db.$transaction(async transaction => {
    await lockAccount(transaction, userId);
    const updated = await transaction.credential.updateMany({
      where: { userId, passwordHash: existing.passwordHash, user: { role: 'STUDENT', suspendedAt: null } },
      data: { passwordHash },
    });
    if (!updated.count) throw invalidLogin();
    const now = new Date();
    await transaction.accountToken.updateMany({ where: { userId, usedAt: null }, data: { usedAt: now } });
    await transaction.session.deleteMany({ where: { userId } });
  });
}

export async function linkGoogle(userId: string, sessionId: string, subject: string, verifiedEmail?: string) {
  if (!verifiedEmail) throw new ApiError(403, 'IDENTITY_UNVERIFIED', 'Verify your Google email first.');
  await db.$transaction(async transaction => {
    await lockAccount(transaction, userId);
    const cutoff = new Date(Date.now() - 5 * 60 * 1000);
    const session = await transaction.session.findFirst({
      where: { id: sessionId, userId, createdAt: { gte: cutoff }, expiresAt: { gt: new Date() } }, include: { user: true },
    });
    const emailOwner = await transaction.user.findUnique({ where: { email: verifiedEmail }, select: { id: true } });
    if (!session || session.user.role !== 'STUDENT' || session.user.suspendedAt || (emailOwner && emailOwner.id !== userId)) {
      throw new ApiError(403, 'IDENTITY_UNAVAILABLE', 'This Google identity cannot be linked.');
    }
    await transaction.authIdentity.create({ data: { userId, provider: 'GOOGLE', subject } });
  });
}
