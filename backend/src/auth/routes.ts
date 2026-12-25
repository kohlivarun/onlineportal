import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { config } from '../config.js';
import { db } from '../db.js';
import { ApiError } from '../errors.js';
import { changePassword, completeReset, completeSignup, completeStaffOAuth, linkGoogle, localLogin, providerLogin, publicAccount, requestReset, requestSignup, sessionDuration, staffChallengeDuration } from './service.js';
import type { AccountMail } from './mail.js';
import { requireSession, sameOrigin } from './access.js';
import type { Provider, OAuthProvider } from './oauth.js';
import { clearCookie, cookie, digest, oauthCookie, opaqueToken, readCookie, sessionCookie, staffOAuthCookie, tokenPattern } from './tokens.js';

const email = z.string().trim().pipe(z.email().max(254)).transform(value => value.toLowerCase());
const password = z.string().min(12).max(128);
const token = z.string().regex(tokenPattern);
const providerParam = z.enum(['google', 'oneauth']);
export function authRoutes(mail: AccountMail | undefined, providers: Partial<Record<Provider, OAuthProvider>>, oneAuthOnly: boolean) {
  const router = Router();
  const throttle = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false,
    handler: (_req, _res, next) => next(new ApiError(429, 'RATE_LIMITED', 'Try again in a few minutes.')),
  });
  function requireMail() {
    if (!mail) throw new ApiError(503, 'MAIL_UNAVAILABLE', 'Account email is temporarily unavailable.');
    return mail;
  }

  router.use((_req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    next();
  });
  router.get('/options', (_req, res) => {
    res.json({ local: !oneAuthOnly, email: !oneAuthOnly && Boolean(mail), google: Boolean(providers.GOOGLE), oneauth: Boolean(providers.ONEAUTH) });
  });
  router.post(['/register', '/verify', '/login', '/reset', '/reset/confirm', '/password'], (_req, _res, next) => {
    if (oneAuthOnly) throw new ApiError(403, 'ONEAUTH_REQUIRED', 'Continue with Coding Blocks to sign in or manage your credentials.');
    next();
  });
  router.post('/register', sameOrigin, throttle, async (req, res) => {
    await requestSignup(z.object({ email }).strict().parse(req.body).email, requireMail());
    res.sendStatus(202);
  });
  router.post('/verify', sameOrigin, throttle, async (req, res) => {
    const input = z.object({ token, displayName: z.string().trim().min(1).max(100), password }).strict().parse(req.body);
    const result = await completeSignup(input.token, input.displayName, input.password);
    cookie(sessionCookie, res, result.token, sessionDuration);
    res.status(201).json(result.account);
  });
  router.post('/login', sameOrigin, throttle, async (req, res) => {
    const input = z.object({
      email, password: z.string().min(1).max(128), otp: z.string().regex(/^\d{6}$/).optional(),
    }).strict().parse(req.body);
    const result = await localLogin(input.email, input.password, input.otp);
    cookie(sessionCookie, res, result.token, sessionDuration);
    res.json(result.account);
  });
  router.post('/reset', sameOrigin, throttle, async (req, res) => {
    await requestReset(z.object({ email }).strict().parse(req.body).email, requireMail());
    res.sendStatus(202);
  });
  router.post('/reset/confirm', sameOrigin, throttle, async (req, res) => {
    const input = z.object({ token, password }).strict().parse(req.body);
    await completeReset(input.token, input.password);
    clearCookie(sessionCookie, res);
    res.sendStatus(204);
  });
  router.get('/me', async (req, res) => {
    const session = await requireSession(req);
    const [latest, identities, credential] = await Promise.all([
      db.loginActivity.findMany({
        where: { userId: session.userId }, select: { createdAt: true },
        orderBy: { createdAt: 'desc' }, take: 2,
      }),
      db.authIdentity.findMany({ where: { userId: session.userId }, select: { provider: true } }),
      db.credential.findUnique({ where: { userId: session.userId }, select: { userId: true } }),
    ]);
    res.json({
      ...publicAccount(session.user), lastLoginAt: latest[0]?.createdAt, previousLoginAt: latest[1]?.createdAt,
      canChangePassword: !oneAuthOnly && Boolean(credential) && session.user.role === 'STUDENT',
      identities: identities.map(identity => identity.provider),
    });
  });
  router.patch('/me', sameOrigin, async (req, res) => {
    const session = await requireSession(req);
    const { displayName } = z.object({ displayName: z.string().trim().min(1).max(100) }).strict().parse(req.body);
    const changed = await db.user.updateMany({
      where: { id: session.userId, suspendedAt: null }, data: { displayName },
    });
    if (!changed.count) throw new ApiError(403, 'ACCOUNT_UNAVAILABLE', 'This account cannot be updated.');
    res.sendStatus(204);
  });
  router.post('/password', sameOrigin, throttle, async (req, res) => {
    const session = await requireSession(req);
    const input = z.object({ currentPassword: z.string().min(1).max(128), password }).strict().parse(req.body);
    await changePassword(session.userId, input.currentPassword, input.password);
    clearCookie(sessionCookie, res);
    res.sendStatus(204);
  });
  router.get('/sessions', async (req, res) => {
    const current = await requireSession(req);
    const sessions = await db.session.findMany({
      where: { userId: current.userId, expiresAt: { gt: new Date() } },
      select: { id: true, createdAt: true, expiresAt: true }, orderBy: { createdAt: 'desc' }, take: 50,
    });
    res.json(sessions.map(session => ({ ...session, current: session.id === current.id })));
  });
  router.delete('/sessions/:id', sameOrigin, async (req, res) => {
    const current = await requireSession(req);
    const id = z.uuid().parse(req.params.id);
    const revoked = await db.session.deleteMany({ where: { id, userId: current.userId } });
    if (!revoked.count) throw new ApiError(404, 'SESSION_NOT_FOUND', 'Session not found.');
    if (current.id === id) clearCookie(sessionCookie, res);
    res.sendStatus(204);
  });
  router.post('/logout', sameOrigin, async (req, res) => {
    const value = readCookie(req, sessionCookie);
    if (value) await db.session.deleteMany({ where: { tokenDigest: digest(value) } });
    const staffToken = readCookie(req, staffOAuthCookie);
    if (staffToken) await db.staffOAuthChallenge.deleteMany({ where: { digest: digest(staffToken) } });
    clearCookie(sessionCookie, res);
    clearCookie(staffOAuthCookie, res);
    res.sendStatus(204);
  });

  router.post('/staff-code', sameOrigin, throttle, async (req, res) => {
    const challenge = readCookie(req, staffOAuthCookie);
    if (!challenge) throw new ApiError(403, 'STAFF_MFA_REQUIRED', 'Start again with Coding Blocks sign-in.');
    const { otp } = z.object({ otp: z.string().regex(/^\d{6}$/) }).strict().parse(req.body);
    const result = await completeStaffOAuth(challenge, otp);
    clearCookie(staffOAuthCookie, res);
    cookie(sessionCookie, res, result.token, sessionDuration);
    res.json(result.account);
  });

  router.post('/oauth/:provider', sameOrigin, throttle, async (req, res) => {
    const name = providerParam.parse(req.params.provider);
    const provider = name.toUpperCase() as Provider;
    const adapter = providers[provider];
    if (!adapter) throw new ApiError(503, 'PROVIDER_UNAVAILABLE', 'This sign-in service is unavailable.');
    let linkSessionId: string | undefined;
    if (req.query.link === 'google' && provider === 'GOOGLE') {
      const session = await requireSession(req);
      if (session.user.role !== 'STUDENT' || Date.now() - session.createdAt.getTime() >= 5 * 60 * 1000) {
        throw new ApiError(403, 'RECENT_LOGIN_REQUIRED', 'Sign in again before linking a Google account.');
      }
      linkSessionId = session.id;
    }
    const state = opaqueToken();
    const browser = opaqueToken();
    const callback = new URL('/api/v1/auth/oauth/' + name + '/callback', config.APP_ORIGIN);
    const authorize = await adapter.authorize(state, callback.href);
    const lifetime = 10 * 60 * 1000;
    await db.oAuthAttempt.create({
      data: {
        digest: digest(state), browserDigest: digest(browser), provider, expiresAt: new Date(Date.now() + lifetime),
        verifier: authorize.verifier, nonce: authorize.nonce, linkSessionId,
      },
    });
    cookie(oauthCookie, res, browser, lifetime);
    res.redirect(303, authorize.url.href);
  });

  router.get('/oauth/:provider/callback', throttle, async (req, res) => {
    const name = providerParam.parse(req.params.provider);
    const provider = name.toUpperCase() as Provider;
    const adapter = providers[provider];
    const browser = readCookie(req, oauthCookie);
    const callback = new URL(req.originalUrl, config.APP_ORIGIN);
    const states = callback.searchParams.getAll('state');
    const codes = callback.searchParams.getAll('code');
    const state = states[0];
    if (!adapter || !browser || states.length !== 1 || !tokenPattern.test(state)) {
      return res.redirect(303, '/sign-in?auth=invalid');
    }
    const key = digest(state);
    const attempt = await db.oAuthAttempt.findUnique({ where: { digest: key } });
    if (!attempt || attempt.provider !== provider || attempt.browserDigest !== digest(browser) ||
        attempt.expiresAt <= new Date()) return res.redirect(303, '/sign-in?auth=invalid');

    const consumed = await db.oAuthAttempt.deleteMany({
      where: { digest: key, expiresAt: { gt: new Date() } },
    });
    if (!consumed.count) return res.redirect(303, '/sign-in?auth=invalid');
    clearCookie(oauthCookie, res);
    if (codes.length !== 1 || !codes[0] || codes[0].length > 1024 || callback.searchParams.has('error')) {
      return res.redirect(303, '/sign-in?auth=invalid');
    }
    try {
      const identity = await adapter.exchange(attempt, callback, state);
      if (attempt.linkSessionId) {
        const session = await requireSession(req);
        if (session.id !== attempt.linkSessionId) return res.redirect(303, '/sign-in?auth=invalid');
        await linkGoogle(session.userId, session.id, identity.subject, identity.verifiedEmail);
        return res.redirect(303, '/app/account');
      }
      const result = await providerLogin({ ...identity, provider }, { allowGoogleSignup: !oneAuthOnly });
      if ('challenge' in result) {
        cookie(staffOAuthCookie, res, result.challenge, staffChallengeDuration);
        return res.redirect(303, '/sign-in?mode=staff-code');
      }
      cookie(sessionCookie, res, result.token, sessionDuration);
      res.redirect(303, result.account.role === 'STUDENT' ? '/app/dashboard' : '/app/account');
    } catch (error) {
      if (error instanceof ApiError) return res.redirect(303, '/sign-in?auth=unlinked');
      console.error('Classroom OAuth callback failed', { provider });
      res.redirect(303, '/sign-in?auth=unavailable');
    }
  });
  return router;
}
