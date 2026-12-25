import { createHash, randomBytes } from 'node:crypto';
import type { Request, Response } from 'express';
import { secureCookies } from '../config.js';

export const digest = (value: string) => createHash('sha256').update(value).digest('hex');
export const opaqueToken = () => randomBytes(32).toString('base64url');
export const tokenPattern = /^[A-Za-z0-9_-]{43}$/;

export function readCookie(request: Request, name: string) {
  const value = request.headers.cookie?.split(';').map(cookie => cookie.trim())
    .find(cookie => cookie.startsWith(name + '='))?.slice(name.length + 1);
  return value && tokenPattern.test(value) ? value : undefined;
}

export function cookie(name: string, response: Response, token: string, maxAge: number) {
  response.cookie(name, token, { path: '/', httpOnly: true, secure: secureCookies, sameSite: 'lax', maxAge });
}

export function clearCookie(name: string, response: Response) {
  response.clearCookie(name, { path: '/', httpOnly: true, secure: secureCookies, sameSite: 'lax' });
}

export const sessionCookie = secureCookies ? '__Host-classroom_session' : 'classroom_session';
export const oauthCookie = secureCookies ? '__Host-classroom_oauth' : 'classroom_oauth';
export const staffOAuthCookie = secureCookies ? '__Host-classroom_staff_oauth' : 'classroom_staff_oauth';
