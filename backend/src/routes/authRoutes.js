import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import {
  destroyCurrentSession,
  ensureCsrfSession,
  requireAuth,
  requireCsrf,
  rotateAuthenticatedSession,
} from '../middleware/auth.js';
import {
  loginUser,
  registerCitizen,
  requestPasswordReset,
  resendVerificationEmail,
  resetPasswordWithToken,
  verifyEmailToken,
} from '../services/authService.js';
import { apiError, apiSuccess, serializeUser } from '../utils/serializers.js';
import {
  emailOnlySchema,
  formatZodError,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
} from '../utils/validators.js';

export function createAuthRouter(config) {
  const router = Router();

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: config.env === 'test' ? 500 : 40,
    standardHeaders: true,
    legacyHeaders: false,
    message: { success: false, message: 'Too many authentication attempts. Please try again later.' },
  });

  router.get('/csrf-token', async (req, res, next) => {
    try {
      const csrfToken = await ensureCsrfSession(req, res, config);
      return apiSuccess(res, { csrf_token: csrfToken }, 'CSRF token issued.');
    } catch (err) {
      return next(err);
    }
  });

  router.post('/register', authLimiter, requireCsrf, async (req, res, next) => {
    try {
      const parsed = registerSchema.safeParse(req.body);
      if (!parsed.success) {
        return apiError(res, formatZodError(parsed.error), 400);
      }

      const result = await registerCitizen(config, parsed.data);
      if (!result.ok) {
        return apiError(res, result.message, result.status);
      }

      const csrfToken = await rotateAuthenticatedSession(req, res, config, result.userId);
      return apiSuccess(
        res,
        {
          user: result.user,
          csrf_token: csrfToken,
          verification_email_sent: result.verificationEmailSent,
        },
        result.message,
        result.status
      );
    } catch (err) {
      return next(err);
    }
  });

  router.post('/login', authLimiter, requireCsrf, async (req, res, next) => {
    try {
      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) {
        return apiError(res, formatZodError(parsed.error), 400);
      }

      const result = await loginUser(parsed.data);
      if (!result.ok) {
        return apiError(res, result.message, result.status);
      }

      const csrfToken = await rotateAuthenticatedSession(req, res, config, result.userId);
      return apiSuccess(
        res,
        { user: result.user, csrf_token: csrfToken },
        result.message,
        result.status
      );
    } catch (err) {
      return next(err);
    }
  });

  router.post('/logout', requireCsrf, async (req, res, next) => {
    try {
      await destroyCurrentSession(req, res, config);
      return apiSuccess(res, null, 'Signed out successfully.');
    } catch (err) {
      return next(err);
    }
  });

  router.get('/me', requireAuth, async (req, res) => {
    return apiSuccess(
      res,
      {
        user: serializeUser(req.currentUser),
        csrf_token: req.session?.csrfToken || null,
      },
      'Current user loaded.'
    );
  });

  router.post('/verify-email', authLimiter, requireCsrf, async (req, res, next) => {
    try {
      const token = String(req.body?.token || '').trim();
      const result = await verifyEmailToken(token);
      if (!result.ok) return apiError(res, result.message, result.status);
      return apiSuccess(res, { user: result.user }, result.message);
    } catch (err) {
      return next(err);
    }
  });

  router.post('/resend-verification', authLimiter, requireAuth, requireCsrf, async (req, res, next) => {
    try {
      const result = await resendVerificationEmail(config, req.currentUser);
      return apiSuccess(res, { delivered: result.delivered }, result.message);
    } catch (err) {
      return next(err);
    }
  });

  router.post('/forgot-password', authLimiter, requireCsrf, async (req, res, next) => {
    try {
      const parsed = emailOnlySchema.safeParse(req.body);
      if (!parsed.success) return apiError(res, formatZodError(parsed.error), 400);
      const result = await requestPasswordReset(config, parsed.data.email);
      return apiSuccess(res, { delivered: result.delivered }, result.message);
    } catch (err) {
      return next(err);
    }
  });

  router.post('/reset-password', authLimiter, requireCsrf, async (req, res, next) => {
    try {
      const parsed = resetPasswordSchema.safeParse(req.body);
      if (!parsed.success) return apiError(res, formatZodError(parsed.error), 400);
      const result = await resetPasswordWithToken(parsed.data);
      if (!result.ok) return apiError(res, result.message, result.status);
      return apiSuccess(res, null, result.message);
    } catch (err) {
      return next(err);
    }
  });

  return router;
}
