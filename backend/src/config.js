/**
 * backend/src/config.js
 * ---------------------
 * Centralized environment config. Loads root .env first, never hardcodes
 * secrets, and strictly enforces a Google Gemma 4 model ID (rejects Gemini).
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '../..');

dotenv.config({ path: path.join(ROOT_DIR, '.env') });

export const ALLOWED_GEMMA4_MODELS = new Set([
  'gemma-4-31b-it',
  'gemma-4-26b-a4b-it',
]);

export function assertValidGemma4Model(modelId) {
  const normalized = String(modelId || '').trim().toLowerCase();
  if (!normalized || !ALLOWED_GEMMA4_MODELS.has(normalized)) {
    throw new Error(
      `Invalid GEMMA_MODEL "${modelId}". CivicLens strictly requires a Google Gemma 4 model (${Array.from(
        ALLOWED_GEMMA4_MODELS
      ).join(', ')}). Gemini Flash/Pro models are disallowed.`
    );
  }
  return normalized;
}

function parseOrigins(raw) {
  const list = String(raw || '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  const defaults = [
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'http://localhost:5000',
    'http://127.0.0.1:5000',
  ];
  return Array.from(new Set([...defaults, ...list]));
}

export function loadConfig(overrides = {}) {
  const env = (overrides.env ?? process.env.NODE_ENV ?? 'development').toLowerCase();
  const isProd = env === 'production';
  const rawModel = overrides.gemmaModel ?? process.env.GEMMA_MODEL ?? 'gemma-4-31b-it';

  return {
    env,
    isProd,
    port: Number(overrides.port ?? process.env.PORT ?? 5000),
    mongoUri: (overrides.mongoUri ?? process.env.MONGO_URI ?? '').trim(),
    databaseName: (overrides.databaseName ?? process.env.DATABASE_NAME ?? 'civiclens').trim() || 'civiclens',

    // Gemma 4 API (strictly backend-only; supports GEMINI_API_KEY or GOOGLE_API_KEY)
    googleApiKey: (
      overrides.googleApiKey ??
      process.env.GEMINI_API_KEY ??
      process.env.GOOGLE_API_KEY ??
      ''
    ).trim(),
    gemmaModel: assertValidGemma4Model(rawModel),

    // SMTP Email (supports both SMTP_* and existing Flask MAIL_* env names)
    mailServer: (overrides.mailServer ?? process.env.SMTP_HOST ?? process.env.MAIL_SERVER ?? '').trim(),
    mailPort: Number(overrides.mailPort ?? process.env.SMTP_PORT ?? process.env.MAIL_PORT ?? 587) || 587,
    mailUser: (overrides.mailUser ?? process.env.SMTP_USER ?? process.env.MAIL_USERNAME ?? '').trim(),
    mailPassword: (overrides.mailPassword ?? process.env.SMTP_PASS ?? process.env.MAIL_PASSWORD ?? '').trim(),
    mailFrom: (
      overrides.mailFrom ??
      process.env.MAIL_FROM ??
      process.env.SMTP_USER ??
      process.env.MAIL_USERNAME ??
      'no-reply@civiclens.local'
    ).trim(),

    // Frontend & CORS
    frontendUrl: (
      overrides.frontendUrl ??
      process.env.FRONTEND_URL ??
      'http://localhost:5173'
    )
      .split(',')[0]
      .trim()
      .replace(/\/+$/, ''),
    corsOrigins: parseOrigins(overrides.corsOrigins ?? process.env.FRONTEND_URL),

    // Sessions & Cookies
    sessionCookieName: 'civiclens_session',
    sessionTtlMs: 7 * 24 * 60 * 60 * 1000, // 7 days
    passwordResetMinutes: 30,
    emailVerificationHours: 24,
    cookieSecure: isProd,
    cookieSameSite: isProd ? 'none' : 'lax',

    // Uploads (strictly outside frontend/)
    uploadDir: overrides.uploadDir ?? path.join(ROOT_DIR, 'storage', 'uploads'),
    maxImageSizeBytes: 5 * 1024 * 1024, // 5 MB
    frontendDistDir: path.join(ROOT_DIR, 'frontend', 'dist'),
  };
}
