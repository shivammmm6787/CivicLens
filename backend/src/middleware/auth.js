/**
 * backend/src/middleware/auth.js
 * ------------------------------
 * Server-side MongoDB session authentication, CSRF token verification,
 * and strict RBAC (`requireAuth`, `requireAdmin`).
 */
import { findSession, saveSession, deleteSession } from '../../../database/collections/sessions.js';
import { findUserById } from '../../../database/collections/users.js';
import { generateRandomToken, hashToken } from '../utils/crypto.js';
import { apiError } from '../utils/serializers.js';

function setSessionCookie(res, rawSid, config) {
  res.cookie(config.sessionCookieName, rawSid, {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: config.cookieSameSite,
    path: '/',
    maxAge: config.sessionTtlMs,
  });
}

export function clearSessionCookie(res, config) {
  res.clearCookie(config.sessionCookieName, {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: config.cookieSameSite,
    path: '/',
  });
}

export function createSessionMiddleware(config) {
  return async (req, res, next) => {
    try {
      const rawSid = req.cookies?.[config.sessionCookieName];
      req.session = null;
      req.currentUser = null;

      if (rawSid && typeof rawSid === 'string' && rawSid.length >= 16) {
        const sidHash = hashToken(rawSid);
        const sessionDoc = await findSession(sidHash);
        if (sessionDoc) {
          req.session = {
            rawSid,
            sidHash,
            csrfToken: sessionDoc.csrf_token,
            userId: sessionDoc.user_id || null,
          };
          if (sessionDoc.user_id) {
            const user = await findUserById(sessionDoc.user_id, { includeSecret: false });
            if (user && user.is_active !== false) {
              req.currentUser = user;
            }
          }
        }
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

export async function ensureCsrfSession(req, res, config) {
  if (req.session && req.session.csrfToken) {
    return req.session.csrfToken;
  }
  const rawSid = generateRandomToken(32);
  const sidHash = hashToken(rawSid);
  const csrfToken = generateRandomToken(24);
  const expiresAt = new Date(Date.now() + config.sessionTtlMs);
  await saveSession({ sidHash, userId: null, csrfToken, expiresAt });
  setSessionCookie(res, rawSid, config);
  req.session = { rawSid, sidHash, csrfToken, userId: null };
  return csrfToken;
}

export async function rotateAuthenticatedSession(req, res, config, userId) {
  if (req.session?.sidHash) {
    await deleteSession(req.session.sidHash);
  }
  const rawSid = generateRandomToken(32);
  const sidHash = hashToken(rawSid);
  const csrfToken = generateRandomToken(24);
  const expiresAt = new Date(Date.now() + config.sessionTtlMs);
  await saveSession({ sidHash, userId, csrfToken, expiresAt });
  setSessionCookie(res, rawSid, config);
  req.session = { rawSid, sidHash, csrfToken, userId };
  return csrfToken;
}

export async function destroyCurrentSession(req, res, config) {
  if (req.session?.sidHash) {
    await deleteSession(req.session.sidHash);
  }
  clearSessionCookie(res, config);
  req.session = null;
  req.currentUser = null;
}

export function requireCsrf(req, res, next) {
  if (!req.session?.csrfToken) {
    return apiError(res, 'Missing CSRF session. Refresh the page and try again.', 403);
  }
  const provided = req.get('X-CSRF-Token') || req.get('x-csrf-token') || '';
  if (!provided || provided !== req.session.csrfToken) {
    return apiError(res, 'Invalid or missing CSRF token.', 403);
  }
  return next();
}

export function requireAuth(req, res, next) {
  if (!req.currentUser) {
    return apiError(res, 'Authentication required. Please sign in.', 401);
  }
  return next();
}

export function requireAdmin(req, res, next) {
  if (!req.currentUser) {
    return apiError(res, 'Authentication required. Please sign in.', 401);
  }
  if (req.currentUser.role !== 'admin') {
    return apiError(res, 'Administrator access required.', 403);
  }
  return next();
}
