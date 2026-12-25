import 'dotenv/config';
import { z } from 'zod';

export const config = z.object({
  DATABASE_URL: z.string().refine(value => /^postgres(?:ql)?:\/\//.test(value), 'Use a PostgreSQL URL'),
  PORT: z.coerce.number().int().min(1).max(65535).default(18142),
  BIND_HOST: z.string().default('127.0.0.1'),
  APP_ORIGIN: z.string().url().default('http://127.0.0.1:18142').refine(value => {
    const origin = new URL(value);
    return value === origin.origin && (origin.protocol === 'https:' ||
      (origin.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname)));
  }, 'APP_ORIGIN must be an HTTPS or loopback origin'),
  CLASSROOM_SITE_DIR: z.string().optional(),
  CLASSROOM_PRIVATE_FILES_DIR: z.string().startsWith('/').optional(),
  SMTP_URL: z.string().url().optional(),
  MAIL_FROM: z.string().min(3).optional(),
  GOOGLE_CLIENT_ID: z.string().min(1).optional(),
  GOOGLE_CLIENT_SECRET: z.string().min(1).optional(),
  ONEAUTH_CLIENT_ID: z.string().min(1).optional(),
  ONEAUTH_CLIENT_SECRET: z.string().min(1).optional(),
  ONEAUTH_ORIGIN: z.url().refine(value => {
    const origin = new URL(value);
    return origin.protocol === 'https:' && value === origin.origin;
  }, 'ONEAUTH_ORIGIN must be an HTTPS origin').default('https://account.codingblocks.com'),
  ONEAUTH_ONLY: z.enum(['true', 'false']).default('false').transform(value => value === 'true'),
  STAFF_MFA_KEY: z.string().regex(/^[A-Fa-f0-9]{64}$/).optional(),
  VDOCIPHER_API_SECRET: z.string().min(1).optional(),
  CLASSROOM_ACTIVITY_TIMEZONE: z.string().refine(value => {
    try { new Intl.DateTimeFormat('en', { timeZone: value }); return true; }
    catch { return false; }
  }, 'Enter an IANA timezone').default('Asia/Kolkata'),
}).refine(value => !value.ONEAUTH_ONLY || Boolean(value.ONEAUTH_CLIENT_ID && value.ONEAUTH_CLIENT_SECRET), {
  path: ['ONEAUTH_ONLY'], message: 'OneAuth-only sign-in requires the OAuth client ID and secret',
}).parse(process.env);

export const secureCookies = config.APP_ORIGIN.startsWith('https://');
