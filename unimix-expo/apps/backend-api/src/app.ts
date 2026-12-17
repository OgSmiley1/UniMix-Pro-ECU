import cors from 'cors';
import express, { Express } from 'express';
import { apiKeyGuard, errorHandler, notFoundHandler } from './middleware/error-handler.middleware';
import { diagRoutes } from './routes/diag.routes';
import { ecuRoutes } from './routes/ecu.routes';
import { profileRoutes } from './routes/profile.routes';
import { tuneRoutes } from './routes/tune.routes';
import { AuditLogService } from './services/audit-log.service';
import { ECUSessionService } from './services/ecu-session.service';
import { ProfileResolutionService } from './services/profile-resolution.service';

export interface AppContext {
  app: Express;
  sessions: ECUSessionService;
  profiles: ProfileResolutionService;
  audit: AuditLogService;
}

export function createApp(): AppContext {
  const profiles = new ProfileResolutionService();
  const audit = new AuditLogService();
  const sessions = new ECUSessionService(profiles, audit);

  const app = express();
  const origins = (process.env.CORS_ORIGIN ?? '*').split(',').map((o) => o.trim());
  app.use(cors({ origin: origins.includes('*') ? true : origins }));
  app.use(express.json({ limit: '1mb' }));

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', profiles: profiles.list().length, time: new Date().toISOString() });
  });

  app.use('/api', apiKeyGuard);
  app.use('/api/ecu', ecuRoutes(sessions));
  app.use('/api/profiles', profileRoutes(profiles));
  app.use('/api/tune', tuneRoutes(sessions));
  app.use('/api/diag', diagRoutes(sessions));
  app.get('/api/audit', (_req, res) => {
    res.json({ events: audit.tail(100) });
  });

  app.use(notFoundHandler);
  app.use(errorHandler);
  return { app, sessions, profiles, audit };
}
