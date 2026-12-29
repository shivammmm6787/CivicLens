/**
 * backend/src/utils/crypto.js
 * ---------------------------
 * Password hashing with Node's built-in scrypt + timing-safe compare,
 * SHA-256 token hashing, CSPRNG token generation, and complaint ID builder.
 */
import crypto from 'node:crypto';

const SCRYPT_KEYLEN = 64;

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, SCRYPT_KEYLEN).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password, storedHash) {
  if (!storedHash || typeof storedHash !== 'string') return false;
  if (storedHash.startsWith('scrypt:')) {
    const parts = storedHash.split(':');
    if (parts.length !== 3) return false;
    const [, salt, originalHex] = parts;
    const derived = crypto.scryptSync(String(password), salt, SCRYPT_KEYLEN);
    const original = Buffer.from(originalHex, 'hex');
    if (derived.length !== original.length) return false;
    return crypto.timingSafeEqual(derived, original);
  }
  return false;
}

export function generateRandomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('hex');
}

export function hashToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}

export function generateComplaintId() {
  const year = new Date().getUTCFullYear();
  const num = crypto.randomInt(100000, 999999);
  return `CL-${year}-${num}`;
}
