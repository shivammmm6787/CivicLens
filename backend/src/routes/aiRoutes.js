import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import multer from 'multer';
import { requireAuth, requireCsrf } from '../middleware/auth.js';
import { analyzeCivicImageWithGemma4 } from '../services/gemmaService.js';
import { validateImageFile } from '../utils/imageValidation.js';
import { apiError, apiSuccess } from '../utils/serializers.js';

export function createAiRouter(config, { aiClient = null } = {}) {
  const router = Router();
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: config.maxImageSizeBytes },
  });

  const aiLimiter = rateLimit({
    windowMs: 10 * 60 * 1000,
    max: config.env === 'test' ? 200 : 25,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: 'AI analysis rate limit reached. Please wait a few minutes.' },
  });

  router.use(requireAuth);

  router.post(
    '/analyze-image',
    aiLimiter,
    requireCsrf,
    upload.single('image'),
    async (req, res, next) => {
      try {
        const check = validateImageFile(req.file, config.maxImageSizeBytes);
        if (!check.ok) {
          return apiError(res, check.error, 400);
        }

        const latRaw = req.body?.latitude;
        const lngRaw = req.body?.longitude;
        const latitude = latRaw !== undefined && latRaw !== '' ? Number(latRaw) : null;
        const longitude = lngRaw !== undefined && lngRaw !== '' ? Number(lngRaw) : null;
        const userHint = String(req.body?.hint || '').trim();

        const analysis = await analyzeCivicImageWithGemma4(config, {
          imageBuffer: check.buffer,
          mimeType: check.mime,
          userHint,
          latitude,
          longitude,
          aiClient,
        });

        return apiSuccess(res, { analysis }, `Image analyzed with Google Gemma 4 (${analysis.model}).`);
      } catch (err) {
        return next(err);
      }
    }
  );

  return router;
}
