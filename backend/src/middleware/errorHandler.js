/**
 * backend/src/middleware/errorHandler.js
 */
import multer from 'multer';
import { apiError } from '../utils/serializers.js';

export function notFoundHandler(req, res) {
  return apiError(res, `API endpoint not found: ${req.method} ${req.originalUrl}`, 404);
}

export function errorHandler(err, _req, res, _next) {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return apiError(res, 'Uploaded image exceeds the 5 MB limit.', 413);
    }
    return apiError(res, err.message || 'File upload error.', 400);
  }

  if (err?.code === 11000) {
    return apiError(res, 'A record with that unique value already exists.', 409);
  }

  if (err?.type === 'entity.parse.failed') {
    return apiError(res, 'Invalid JSON request body.', 400);
  }

  const status = Number(err?.statusCode || err?.status) || 500;
  const message =
    status >= 500
      ? err?.expose
        ? err.message
        : 'An unexpected server error occurred.'
      : err?.message || 'Request failed.';

  if (status >= 500) {
    console.error('[server error]', err);
  }
  return apiError(res, message, status);
}
