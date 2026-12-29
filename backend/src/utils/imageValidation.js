/**
 * backend/src/utils/imageValidation.js
 * ------------------------------------
 * Validates uploaded image files using real magic-byte signatures (JPEG, PNG,
 * WEBP) rather than trusting file extensions or MIME headers alone, and saves
 * them under random hex filenames outside the public frontend directory.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const MAX_DEFAULT_BYTES = 5 * 1024 * 1024;

export function detectImageType(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { ext: 'jpg', mime: 'image/jpeg' };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { ext: 'png', mime: 'image/png' };
  }

  // WEBP: "RIFF"...."WEBP"
  const riff = buffer.subarray(0, 4).toString('ascii');
  const webp = buffer.subarray(8, 12).toString('ascii');
  if (riff === 'RIFF' && webp === 'WEBP') {
    return { ext: 'webp', mime: 'image/webp' };
  }

  return null;
}

export function validateImageFile(file, maxBytes = MAX_DEFAULT_BYTES) {
  if (!file || !file.buffer) {
    return { ok: false, error: 'No image file provided.' };
  }
  if (file.buffer.length === 0) {
    return { ok: false, error: 'Uploaded image file is empty.' };
  }
  if (file.buffer.length > maxBytes) {
    return {
      ok: false,
      error: `Image size exceeds maximum allowed limit of ${Math.round(maxBytes / (1024 * 1024))} MB.`,
    };
  }

  const detected = detectImageType(file.buffer);
  if (!detected) {
    return {
      ok: false,
      error: 'Invalid or corrupted image file. Only genuine JPEG, PNG, and WEBP images are accepted.',
    };
  }

  return { ok: true, buffer: file.buffer, ext: detected.ext, mime: detected.mime };
}

export function saveImageBuffer(uploadDir, buffer, ext) {
  fs.mkdirSync(uploadDir, { recursive: true });
  const filename = `${crypto.randomBytes(16).toString('hex')}.${ext}`;
  const fullPath = path.join(uploadDir, filename);
  fs.writeFileSync(fullPath, buffer);
  return filename;
}

export function deleteImageIfExists(uploadDir, filename) {
  if (!filename) return;
  const safe = path.basename(filename);
  if (safe !== filename) return;
  const fullPath = path.join(uploadDir, safe);
  if (fs.existsSync(fullPath)) {
    fs.unlinkSync(fullPath);
  }
}
