import { Router } from 'express';
import multer from 'multer';
import { createDepartment, listDepartments } from '../../../database/collections/departments.js';
import {
  createNewsArticle,
  deleteNewsArticle,
  listNewsArticles,
  updateNewsArticle,
} from '../../../database/collections/news.js';
import {
  createPublicReport,
  deletePublicReport,
  listPublicReports,
} from '../../../database/collections/reports.js';
import { findUserById, listUsers, updateUser } from '../../../database/collections/users.js';
import { requireAdmin, requireAuth, requireCsrf } from '../middleware/auth.js';
import {
  adminAssignComplaintDepartment,
  adminUpdateComplaintStatus,
  getAdminAnalytics,
  listAllComplaintsForAdmin,
} from '../services/complaintService.js';
import {
  apiError,
  apiSuccess,
  serializeDepartment,
  serializeNews,
  serializeReport,
  serializeUser,
} from '../utils/serializers.js';
import {
  adminStatusSchema,
  departmentSchema,
  formatZodError,
  newsSchema,
  parseObjectId,
  reportSchema,
} from '../utils/validators.js';

export function createAdminRouter(config) {
  const router = Router();
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: config.maxImageSizeBytes },
  });

  router.use(requireAuth, requireAdmin);

  router.get('/complaints', async (req, res, next) => {
    try {
      const data = await listAllComplaintsForAdmin(req.query);
      return apiSuccess(res, data, 'All complaints loaded.');
    } catch (err) {
      return next(err);
    }
  });

  router.put(
    '/complaints/:id/status',
    requireCsrf,
    upload.single('resolution_image'),
    async (req, res, next) => {
      try {
        const parsed = adminStatusSchema.safeParse(req.body);
        if (!parsed.success) return apiError(res, formatZodError(parsed.error), 400);
        const result = await adminUpdateComplaintStatus(
          config,
          req.params.id,
          req.currentUser,
          parsed.data,
          req.file || null
        );
        if (!result.ok) return apiError(res, result.message, result.status);
        return apiSuccess(res, result.data, result.message);
      } catch (err) {
        return next(err);
      }
    }
  );

  router.put('/complaints/:id/assign', requireCsrf, async (req, res, next) => {
    try {
      const departmentId = String(req.body?.department_id || '').trim();
      if (!departmentId) return apiError(res, 'department_id is required.', 400);
      const result = await adminAssignComplaintDepartment(
        req.params.id,
        req.currentUser,
        departmentId
      );
      if (!result.ok) return apiError(res, result.message, result.status);
      return apiSuccess(res, result.data, result.message);
    } catch (err) {
      return next(err);
    }
  });

  router.get('/analytics', async (_req, res, next) => {
    try {
      const data = await getAdminAnalytics();
      return apiSuccess(res, data, 'Admin analytics loaded.');
    } catch (err) {
      return next(err);
    }
  });

  router.get('/users', async (req, res, next) => {
    try {
      const { users, total } = await listUsers({
        role: req.query.role ? String(req.query.role).trim() : undefined,
        search: req.query.search ? String(req.query.search).trim() : undefined,
      });
      return apiSuccess(res, { users: users.map(serializeUser), total }, 'Users loaded.');
    } catch (err) {
      return next(err);
    }
  });

  router.put('/users/:id/status', requireCsrf, async (req, res, next) => {
    try {
      const oid = parseObjectId(req.params.id);
      if (!oid) return apiError(res, 'Invalid user ID.', 400);
      if (String(oid) === String(req.currentUser._id)) {
        return apiError(res, 'You cannot deactivate your own admin account.', 400);
      }
      if (typeof req.body?.is_active !== 'boolean') {
        return apiError(res, "Boolean 'is_active' field is required.", 400);
      }
      const target = await findUserById(oid);
      if (!target) return apiError(res, 'User not found.', 404);
      await updateUser(oid, { is_active: req.body.is_active });
      const refreshed = await findUserById(oid);
      return apiSuccess(res, { user: serializeUser(refreshed) }, 'User account status updated.');
    } catch (err) {
      return next(err);
    }
  });

  router.get('/departments', async (_req, res, next) => {
    try {
      const depts = await listDepartments();
      return apiSuccess(res, { departments: depts.map(serializeDepartment) }, 'Departments loaded.');
    } catch (err) {
      return next(err);
    }
  });

  router.post('/departments', requireCsrf, async (req, res, next) => {
    try {
      const parsed = departmentSchema.safeParse(req.body);
      if (!parsed.success) return apiError(res, formatZodError(parsed.error), 400);
      const id = await createDepartment({
        ...parsed.data,
        is_active: true,
        created_at: new Date(),
      });
      return apiSuccess(
        res,
        { department: { id: String(id), ...parsed.data } },
        'Department created.',
        201
      );
    } catch (err) {
      return next(err);
    }
  });

  // News management (real DB records shown on public homepage)
  router.get('/news', async (_req, res, next) => {
    try {
      const docs = await listNewsArticles({ publishedOnly: false, limit: 100 });
      return apiSuccess(res, { articles: docs.map(serializeNews) }, 'All news articles loaded.');
    } catch (err) {
      return next(err);
    }
  });

  router.post('/news', requireCsrf, async (req, res, next) => {
    try {
      const parsed = newsSchema.safeParse(req.body);
      if (!parsed.success) return apiError(res, formatZodError(parsed.error), 400);
      const now = new Date();
      const doc = {
        ...parsed.data,
        author_name: req.currentUser.full_name,
        published_at: parsed.data.published ? now : null,
        created_at: now,
        updated_at: now,
      };
      const id = await createNewsArticle(doc);
      return apiSuccess(res, { article: serializeNews({ _id: id, ...doc }) }, 'News article created.', 201);
    } catch (err) {
      return next(err);
    }
  });

  router.put('/news/:id', requireCsrf, async (req, res, next) => {
    try {
      const oid = parseObjectId(req.params.id);
      if (!oid) return apiError(res, 'Invalid article ID.', 400);
      const parsed = newsSchema.partial().safeParse(req.body);
      if (!parsed.success) return apiError(res, formatZodError(parsed.error), 400);
      const updates = { ...parsed.data };
      if (parsed.data.published === true) updates.published_at = new Date();
      const ok = await updateNewsArticle(oid, updates);
      if (!ok) return apiError(res, 'Article not found.', 404);
      return apiSuccess(res, null, 'News article updated.');
    } catch (err) {
      return next(err);
    }
  });

  router.delete('/news/:id', requireCsrf, async (req, res, next) => {
    try {
      const oid = parseObjectId(req.params.id);
      if (!oid) return apiError(res, 'Invalid article ID.', 400);
      const ok = await deleteNewsArticle(oid);
      if (!ok) return apiError(res, 'Article not found.', 404);
      return apiSuccess(res, null, 'News article deleted.');
    } catch (err) {
      return next(err);
    }
  });

  // Public Reports management (snapshots real live DB metrics when published)
  router.get('/reports', async (_req, res, next) => {
    try {
      const docs = await listPublicReports({ publishedOnly: false, limit: 100 });
      return apiSuccess(res, { reports: docs.map(serializeReport) }, 'All reports loaded.');
    } catch (err) {
      return next(err);
    }
  });

  router.post('/reports', requireCsrf, async (req, res, next) => {
    try {
      const parsed = reportSchema.safeParse(req.body);
      if (!parsed.success) return apiError(res, formatZodError(parsed.error), 400);
      const liveStats = await getAdminAnalytics();
      const now = new Date();
      const doc = {
        ...parsed.data,
        metrics_snapshot: {
          total_complaints: liveStats.total,
          resolved_complaints: liveStats.resolved,
          resolution_rate: liveStats.resolution_rate,
          citizen_verified_count: liveStats.citizen_verified_count,
          avg_resolution_hours: liveStats.avg_resolution_hours,
        },
        author_name: req.currentUser.full_name,
        published_at: parsed.data.published ? now : null,
        created_at: now,
        updated_at: now,
      };
      const id = await createPublicReport(doc);
      return apiSuccess(res, { report: serializeReport({ _id: id, ...doc }) }, 'Public report published.', 201);
    } catch (err) {
      return next(err);
    }
  });

  router.delete('/reports/:id', requireCsrf, async (req, res, next) => {
    try {
      const oid = parseObjectId(req.params.id);
      if (!oid) return apiError(res, 'Invalid report ID.', 400);
      const ok = await deletePublicReport(oid);
      if (!ok) return apiError(res, 'Report not found.', 404);
      return apiSuccess(res, null, 'Public report deleted.');
    } catch (err) {
      return next(err);
    }
  });

  return router;
}
