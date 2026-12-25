import * as oidc from 'openid-client';
import { z } from 'zod';
import { config } from '../config.js';
import type { OAuthAttempt } from '../generated/prisma/client.js';

export type Provider = 'GOOGLE' | 'ONEAUTH';
export type ExternalIdentity = { subject: string; verifiedEmail?: string; displayName?: string };
type OAuthRequest = { url: URL; verifier?: string; nonce?: string };
export type OAuthProvider = {
  authorize(state: string, redirect: string): Promise<OAuthRequest>;
  exchange(attempt: OAuthAttempt, callback: URL, state: string): Promise<ExternalIdentity>;
};

export function oauthProviders(): Partial<Record<Provider, OAuthProvider>> {
  const providers: Partial<Record<Provider, OAuthProvider>> = {};
  if (config.GOOGLE_CLIENT_ID && config.GOOGLE_CLIENT_SECRET) {
    const { GOOGLE_CLIENT_ID: id, GOOGLE_CLIENT_SECRET: secret } = config;
    let discovery: Promise<oidc.Configuration> | undefined;
    const client = () => discovery ??= oidc.discovery(new URL('https://accounts.google.com'), id, secret)
      .catch(error => { discovery = undefined; throw error; });
    providers.GOOGLE = {
      async authorize(state, redirect) {
        const verifier = oidc.randomPKCECodeVerifier();
        const nonce = oidc.randomNonce();
        const url = oidc.buildAuthorizationUrl(await client(), {
          redirect_uri: redirect, scope: 'openid email profile', state, nonce,
          code_challenge: await oidc.calculatePKCECodeChallenge(verifier), code_challenge_method: 'S256',
        });
        return { url, verifier, nonce };
      },
      async exchange(attempt, callback, state) {
        if (!attempt.verifier || !attempt.nonce) throw new Error('Missing Google transaction context');
        const tokens = await oidc.authorizationCodeGrant(await client(), callback, {
          pkceCodeVerifier: attempt.verifier, expectedState: state, expectedNonce: attempt.nonce,
        });
        const claims = tokens.claims();
        if (!claims?.sub || claims.sub.length > 255) throw new Error('Missing Google subject');
        const email = z.email().max(254).safeParse(claims.email);
        return {
          subject: claims.sub,
          verifiedEmail: claims.email_verified === true && email.success ? email.data.toLowerCase() : undefined,
          displayName: typeof claims.name === 'string' ? claims.name.trim().slice(0, 100) : undefined,
        };
      },
    };
  }

  if (config.ONEAUTH_CLIENT_ID && config.ONEAUTH_CLIENT_SECRET) {
    const { ONEAUTH_CLIENT_ID: id, ONEAUTH_CLIENT_SECRET: secret } = config;
    const endpoint = new URL(config.ONEAUTH_ORIGIN);
    providers.ONEAUTH = {
      async authorize(state, redirect) {
        const url = new URL('/oauth/authorize', endpoint);
        url.search = new URLSearchParams({ client_id: id, redirect_uri: redirect, response_type: 'code', state }).toString();
        return { url };
      },
      async exchange(_attempt, callback) {
        const redirect = new URL(callback.pathname, callback.origin);
        const tokenResponse = await fetch(new URL('/oauth/token', endpoint), {
          method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            client_id: id, client_secret: secret, redirect_uri: redirect.href,
            grant_type: 'authorization_code', code: callback.searchParams.get('code'),
          }),
        });
        if (!tokenResponse.ok) throw new Error('OneAuth exchange failed');
        const { access_token } = z.object({ access_token: z.string().min(1).max(8000) }).parse(await tokenResponse.json());
        const response = await fetch(new URL('/api/users/me', endpoint), {
          redirect: 'error', signal: AbortSignal.timeout(8000), headers: { Authorization: 'Bearer ' + access_token },
        });
        if (!response.ok) throw new Error('OneAuth identity unavailable');
        const account = z.object({
          id: z.union([z.number().int().positive().max(Number.MAX_SAFE_INTEGER), z.string().regex(/^[1-9]\d{0,18}$/)]),
          firstname: z.string().nullish(),
          lastname: z.string().nullish(),
        }).parse(await response.json());
        const displayName = [account.firstname?.trim(), account.lastname?.trim()].filter(Boolean).join(' ').slice(0, 100);
        return { subject: String(account.id), displayName: displayName || undefined };
      },
    };
  }
  return providers;
}
