/**
 * backend/src/app.js
 * ------------------
 * Express application factory. Accepts optional config/aiClient overrides so
 * automated tests run cleanly against an isolated in-memory MongoDB double.
 */
import fs from 'node:fs';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { loadConfig } from './config.js';
import { createSessionMiddleware } from './middleware/auth.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { createAdminRouter } from './routes/adminRoutes.js';
import { createAiRouter } from './routes/aiRoutes.js';
import { createAuthRouter } from './routes/authRoutes.js';
import { createComplaintRouter } from './routes/complaintRoutes.js';
import { createHealthRouter } from './routes/healthRoutes.js';
import { createPublicRouter } from './routes/publicRoutes.js';
import { createUserRouter } from './routes/userRoutes.js';

export function createApp({ configOverrides = {}, aiClient = null } = {}) {
  const config = loadConfig(configOverrides);
  const app = express();

  fs.mkdirSync(config.uploadDir, { recursive: true });

  app.set('trust proxy', 1);
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'same-origin' },
      contentSecurityPolicy: false,
    })
  );
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) return callback(null, true);
        if (config.corsOrigins.includes(origin.replace(/\/+$/, ''))) {
          return callback(null, true);
        }
        return callback(new Error(`Origin ${origin} is not allowed by CORS.`));
      },
      credentials: true,
    })
  );
  app.use(cookieParser());
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));
  app.use(createSessionMiddleware(config));

  // API Routers
  app.use('/api/health', createHealthRouter(config));
  app.use('/api/auth', createAuthRouter(config));
  app.use('/api/public', createPublicRouter());
  app.use('/api/users', createUserRouter());
  app.use('/api/complaints', createComplaintRouter(config));
  app.use('/api/ai', createAiRouter(config, { aiClient }));
  app.use('/api/admin', createAdminRouter(config));

  // Catch unknown API routes before SPA fallback
  app.use('/api', notFoundHandler);

  // Serve built React SPA if present
  if (fs.existsSync(config.frontendDistDir)) {
    app.use(express.static(config.frontendDistDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(config.frontendDistDir, 'index.html'));
    });
  }

  app.use(errorHandler);
  return { app, config };
}
