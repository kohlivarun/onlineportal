import type { NextFunction, Request, Response } from 'express';
import { config } from '../config.js';
import { ApiError } from '../errors.js';
import { activeSession } from './service.js';
import { readCookie, sessionCookie } from './tokens.js';

export function sameOrigin(req: Request, _res: Response, next: NextFunction) {
  if (req.get('Origin') !== config.APP_ORIGIN) {
    return next(new ApiError(403, 'ORIGIN_DENIED', 'Open Classroom before submitting this request.'));
  }
  next();
}

export async function requireSession(req: Request) {
  const session = await activeSession(readCookie(req, sessionCookie));
  if (!session) throw new ApiError(401, 'SIGN_IN_REQUIRED', 'Sign in to continue.');
  return session;
}

export async function requireStaff(req: Request, master = false) {
  const session = await requireSession(req);
  const { role } = session.user;
  if (!session.mfaAt || (role !== 'SUPER_ADMIN' && (master || role !== 'ADMIN'))) {
    throw new ApiError(403, 'ADMIN_REQUIRED', 'You do not have permission for this action.');
  }
  return session;
}
