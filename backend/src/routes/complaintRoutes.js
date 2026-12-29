import path from 'node:path';
import fs from 'node:fs';
import { Router } from 'express';
import multer from 'multer';
import { getDb } from '../../../database/connection.js';
import { listComplaints } from '../../../database/collections/complaints.js';
import { requireAuth, requireCsrf } from '../middleware/auth.js';
import {
  buildComplaintFilter,
  citizenVerifyResolution,
  deleteOwnComplaint,
  editOwnComplaint,
  getComplaintDetail,
  submitComplaint,
} from '../services/complaintService.js';
import { getPublicDepartments, getPublicMapPoints } from '../services/publicService.js';
import { apiError, apiSuccess, serializeComplaint } from '../utils/serializers.js';
import {
  citizenVerifySchema,
  createComplaintSchema,
  formatZodError,
  updateComplaintSchema,
} from '../utils/validators.js';

export function createComplaintRouter(config) {
  const router = Router();
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: config.maxImageSizeBytes },
  });

  // Public helpers for compatibility with existing API contract
  router.get('/departments', async (_req, res, next) => {
    try {
      const departments = await getPublicDepartments();
      return apiSuccess(res, { departments }, 'Departments loaded.');
    } catch (err) {
      return next(err);
    }
  });

  router.get('/public-map', async (_req, res, next) => {
    try {
      const points = await getPublicMapPoints(200);
      return apiSuccess(res, { points }, 'Map points loaded.');
    } catch (err) {
      return next(err);
    }
  });

  // Safe image streaming: strictly restricted to complaint owner or admin
  router.get('/uploads/:filename', requireAuth, async (req, res, next) => {
    try {
      const requested = String(req.params.filename || '');
      const safeName = path.basename(requested);
      if (safeName !== requested || !/^[a-f0-9]+\.(jpg|png|webp)$/i.test(safeName)) {
        return apiError(res, 'Invalid filename.', 400);
      }

      const record = await getDb().collection('complaints').findOne(
        {
          $or: [{ image_filename: safeName }, { resolution_image_filename: safeName }],
        },
        { projection: { user_id: 1 } }
      );
      if (!record) return apiError(res, 'Image not found.', 404);

      const isAdmin = req.currentUser.role === 'admin';
      const isOwner = String(record.user_id) === String(req.currentUser._id);
      if (!isAdmin && !isOwner) {
        return apiError(res, 'You do not have permission to view this image.', 403);
      }

      const filePath = path.join(config.uploadDir, safeName);
      if (!fs.existsSync(filePath)) return apiError(res, 'Image file missing on server.', 404);

      res.setHeader('X-Content-Type-Options', 'nosniff');
      return res.sendFile(filePath);
    } catch (err) {
      return next(err);
    }
  });

  // Authenticated citizen routes
  router.use(requireAuth);

  router.post('/', requireCsrf, upload.single('image'), async (req, res, next) => {
    try {
      const parsed = createComplaintSchema.safeParse(req.body);
      if (!parsed.success) {
        return apiError(res, formatZodError(parsed.error), 400);
      }

      const result = await submitComplaint(config, req.currentUser, parsed.data, req.file || null);
      if (!result.ok) return apiError(res, result.message, result.status);
      return apiSuccess(res, result.data, result.message, result.status);
    } catch (err) {
      return next(err);
    }
  });

  router.get('/', async (req, res, next) => {
    try {
      const page = Math.max(1, parseInt(req.query.page, 10) || 1);
      const limit = Math.min(Math.max(1, parseInt(req.query.limit, 10) || 20), 100);
      const filters = buildComplaintFilter(req.query, req.currentUser._id);
      const { complaints, total } = await listComplaints(filters, { skip: (page - 1) * limit, limit });
      return apiSuccess(
        res,
        {
          complaints: complaints.map((d) => serializeComplaint(d, { includeReporterEmail: true })),
          total,
          page,
          limit,
        },
        'Complaints loaded.'
      );
    } catch (err) {
      return next(err);
    }
  });

  router.get('/:id', async (req, res, next) => {
    try {
      const result = await getComplaintDetail(req.params.id, req.currentUser);
      if (!result.ok) return apiError(res, result.message, result.status);
      return apiSuccess(res, result.data, result.message);
    } catch (err) {
      return next(err);
    }
  });

  router.put('/:id', requireCsrf, async (req, res, next) => {
    try {
      const parsed = updateComplaintSchema.safeParse(req.body);
      if (!parsed.success) return apiError(res, formatZodError(parsed.error), 400);
      const result = await editOwnComplaint(req.params.id, req.currentUser, parsed.data);
      if (!result.ok) return apiError(res, result.message, result.status);
      return apiSuccess(res, result.data, result.message);
    } catch (err) {
      return next(err);
    }
  });

  router.post('/:id/verify', requireCsrf, async (req, res, next) => {
    try {
      const parsed = citizenVerifySchema.safeParse(req.body);
      if (!parsed.success) return apiError(res, formatZodError(parsed.error), 400);
      const result = await citizenVerifyResolution(req.params.id, req.currentUser, parsed.data);
      if (!result.ok) return apiError(res, result.message, result.status);
      return apiSuccess(res, result.data, result.message);
    } catch (err) {
      return next(err);
    }
  });

  router.delete('/:id', requireCsrf, async (req, res, next) => {
    try {
      const result = await deleteOwnComplaint(config, req.params.id, req.currentUser);
      if (!result.ok) return apiError(res, result.message, result.status);
      return apiSuccess(res, null, result.message);
    } catch (err) {
      return next(err);
    }
  });

  return router;
}
