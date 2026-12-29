import { Router } from 'express';
import { pingDatabase } from '../../../database/connection.js';
import { apiSuccess } from '../utils/serializers.js';

export function createHealthRouter(config) {
  const router = Router();

  router.get('/', async (_req, res) => {
    const db = await pingDatabase();
    return apiSuccess(
      res,
      {
        status: db.connected ? 'healthy' : 'degraded',
        database: db,
        ai: {
          provider: 'Google Gemma 4 (@google/genai)',
          model: config.gemmaModel,
          configured: Boolean(config.googleApiKey),
        },
        email: {
          configured: Boolean(config.mailServer && config.mailUser && config.mailPassword),
        },
        environment: config.env,
      },
      'CivicLens Node.js API is running.'
    );
  });

  return router;
}
