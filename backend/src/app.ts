import express from 'express';
import helmet from 'helmet';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { ZodError } from 'zod';
import { config, secureCookies } from './config.js';
import { db } from './db.js';
import { ApiError } from './errors.js';
import { configuredMailer, type AccountMail } from './auth/mail.js';
import { oauthProviders, type OAuthProvider, type Provider } from './auth/oauth.js';
import { authRoutes } from './auth/routes.js';
import { activeSession } from './auth/service.js';
import { readCookie, sessionCookie } from './auth/tokens.js';
import { requireStaff } from './auth/access.js';
import { curriculumRoutes, learnerRoutes } from './curriculum/routes.js';
import { organizationRoutes, organizationSettingsRoutes, requireOrganizationAdmin } from './organizations/routes.js';
import { engagementAdminRoutes, engagementRoutes } from './engagement/routes.js';
import { studyRoutes } from './study/routes.js';
import { configuredVideo, type PlaybackProvider } from './study/video.js';

import { learnerLectureRoutes, organizationLectureRoutes, staffLectureRoutes } from './lectures/routes.js';
import { platformAdminRoutes } from './admin/routes.js';

export function createApp({
  mail = configuredMailer(),
  providers = oauthProviders(),
  video = configuredVideo(),
  siteDirectory = config.CLASSROOM_SITE_DIR,
  privateFilesRoot = config.CLASSROOM_PRIVATE_FILES_DIR,
  oneAuthOnly = config.ONEAUTH_ONLY,
}: {
  mail?: AccountMail;
  providers?: Partial<Record<Provider, OAuthProvider>>;
  video?: PlaybackProvider;
  siteDirectory?: string;
  privateFilesRoot?: string;
  oneAuthOnly?: boolean;
} = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet({
    strictTransportSecurity: secureCookies ? undefined : false,
    referrerPolicy: { policy: 'same-origin' },
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        formAction: ["'self'", 'https://accounts.google.com', config.ONEAUTH_ORIGIN],
        frameSrc: ['https://player.vdocipher.com', 'https://www.youtube-nocookie.com'],
        scriptSrc: ["'self'", 'https://player.vdocipher.com/v2/api.js'],
        imgSrc: ["'self'", 'data:'],
        styleSrc: ["'self'", "'unsafe-inline'"],
        upgradeInsecureRequests: secureCookies ? [] : null,
      },
    },
  }));
  app.use((_req, res, next) => {
    res.set('X-Request-Id', randomUUID());
    next();
  });
  app.use('/api/v1/admin/curriculum', express.json({ limit: '120kb' }));
  app.use(express.json({ limit: '12kb' }));
  app.get('/health/live', (_req, res) => res.json({ status: 'ok' }));
  app.get('/health/ready', async (_req, res) => {
    try {
      await Promise.all([
        db.user.findFirst({ select: { id: true } }),
        db.course.findFirst({ select: { id: true } }),
        db.organization.findFirst({ select: { id: true } }),
        db.lessonStudy.findFirst({ select: { enrollmentId: true } }),
        db.batchEvent.findFirst({ select: { id: true } }),
        db.lecture.findFirst({ select: { id: true } }),
      ]);
      res.json({ status: 'ready' });
    } catch {
      res.status(503).json({ status: 'unavailable' });
    }
  });
  app.use('/api/v1/auth', authRoutes(mail, providers, oneAuthOnly));
  app.use('/api/v1/admin/curriculum', curriculumRoutes());
  app.use('/api/v1/learning', learnerRoutes(privateFilesRoot));
  app.use('/api/v1/learning', studyRoutes(video));
  app.use('/api/v1/learning', engagementRoutes());
  app.use('/api/v1/admin/engagement', engagementAdminRoutes());
  app.use('/api/v1/admin/organizations', organizationSettingsRoutes());
  app.use('/api/v1/organizations', organizationRoutes());
  app.use('/api/v1/organizations', organizationLectureRoutes());
  app.use('/api/v1/admin/lectures', staffLectureRoutes());
  app.use('/api/v1/admin', platformAdminRoutes());
  app.use('/api/v1/learning', learnerLectureRoutes());
  app.get('/api/v1/admin/session', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const session = await requireStaff(req);
    res.json({ role: session.user.role, verifiedAt: session.mfaAt });
  });

  if (siteDirectory) {
    const site = resolve(siteDirectory);
    for (const prefix of ['portal-assets', 'cb-brand']) {
      app.use('/' + prefix, express.static(resolve(site, prefix), { index: false, redirect: false }));
    }
    app.get('/', (_req, res) => res.sendFile(resolve(site, 'landing.html')));
    app.get('/sign-in', (_req, res) => {
      res.set('Cache-Control', 'no-store').sendFile(resolve(site, 'index.html'));
    });
    app.get(['/app/tests', '/app/assignments', '/app/revision', '/app/batch-progress', '/app/dashboard', '/app/account', '/app/classroom', '/app/calendar', '/app/attendance', '/app/notifications'], async (req, res) => {
      res.set('Cache-Control', 'no-store');
      const session = await activeSession(readCookie(req, sessionCookie));
      if (!session) return res.redirect(303, '/sign-in');
      if (req.path !== '/app/account' && session.user.role !== 'STUDENT') {
        return res.redirect(303, session.user.role === 'ORG_ADMIN' ? '/app/organizations' : '/app/admin');
      }
      res.sendFile(resolve(site, 'index.html'));
    });
    app.get('/app/admin', async (req, res) => {
      res.set('Cache-Control', 'no-store');
      const session = await activeSession(readCookie(req, sessionCookie));
      if (!session) return res.redirect(303, '/sign-in');
      if (!session.mfaAt || !['ADMIN', 'SUPER_ADMIN'].includes(session.user.role)) {
        throw new ApiError(403, 'ADMIN_REQUIRED', 'Administrator access is required.');
      }
      res.sendFile(resolve(site, 'index.html'));
    });
    app.get('/app/organizations', async (req, res) => {
      res.set('Cache-Control', 'no-store');
      if (!await activeSession(readCookie(req, sessionCookie))) return res.redirect(303, '/sign-in');
      await requireOrganizationAdmin(req);
      res.sendFile(resolve(site, 'index.html'));
    });
  }

  app.use((_req, _res, next) => next(new ApiError(404, 'NOT_FOUND', 'Page not found.')));
  const errors: express.ErrorRequestHandler = (error, _req, res, next) => {
    if (res.headersSent) return next(error);
    const requestId = res.get('X-Request-Id');
    if (error instanceof ZodError || error.type === 'entity.parse.failed') {
      res.status(400).json({ code: 'INVALID_INPUT', message: 'Check the information you entered.', requestId });
    } else if (error.type === 'entity.too.large') {
      res.status(413).json({ code: 'INPUT_TOO_LARGE', message: 'The request exceeds the size limit.', requestId });
    } else if (error instanceof ApiError) {
      res.status(error.status).json({ code: error.code, message: error.message, requestId });
    } else if (error.code === 'P2002') {
      const account = _req.path.startsWith('/api/v1/auth/');
      res.status(409).json({ code: account ? 'ACCOUNT_CONFLICT' : 'CONFLICT',
        message: account ? 'This account already exists. Sign in or use account recovery.' : 'A record with the same identifier already exists.', requestId });
    } else {
      console.error('Classroom request failed', { requestId });
      res.status(500).json({ code: 'UNEXPECTED_ERROR', message: 'Something went wrong.', requestId });
    }
  };
  app.use(errors);
  return app;
}
