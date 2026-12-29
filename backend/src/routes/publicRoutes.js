import { Router } from 'express';
import {
  getPublicDepartments,
  getPublicMapPoints,
  getPublicNewsList,
  getPublicReportsList,
  getPublicSnapshots,
  getPublicStats,
} from '../services/publicService.js';
import { apiSuccess } from '../utils/serializers.js';

export function createPublicRouter() {
  const router = Router();

  router.get('/stats', async (_req, res, next) => {
    try {
      const stats = await getPublicStats();
      return apiSuccess(res, stats, 'Live platform statistics loaded.');
    } catch (err) {
      return next(err);
    }
  });

  router.get('/snapshots', async (req, res, next) => {
    try {
      const limit = Math.min(Math.max(1, parseInt(req.query.limit, 10) || 6), 24);
      const snapshots = await getPublicSnapshots(limit);
      return apiSuccess(res, { snapshots }, 'Anonymized complaint snapshots loaded.');
    } catch (err) {
      return next(err);
    }
  });

  router.get('/map', async (req, res, next) => {
    try {
      const limit = Math.min(Math.max(1, parseInt(req.query.limit, 10) || 200), 300);
      const points = await getPublicMapPoints(limit);
      return apiSuccess(res, { points }, 'Public map markers loaded.');
    } catch (err) {
      return next(err);
    }
  });

  router.get('/departments', async (_req, res, next) => {
    try {
      const departments = await getPublicDepartments();
      return apiSuccess(res, { departments }, 'Departments loaded.');
    } catch (err) {
      return next(err);
    }
  });

  router.get('/news', async (req, res, next) => {
    try {
      const limit = Math.min(Math.max(1, parseInt(req.query.limit, 10) || 12), 50);
      const articles = await getPublicNewsList(limit);
      return apiSuccess(res, { articles }, 'Civic news loaded.');
    } catch (err) {
      return next(err);
    }
  });

  router.get('/reports', async (req, res, next) => {
    try {
      const limit = Math.min(Math.max(1, parseInt(req.query.limit, 10) || 12), 50);
      const reports = await getPublicReportsList(limit);
      return apiSuccess(res, { reports }, 'Public reports loaded.');
    } catch (err) {
      return next(err);
    }
  });

  return router;
}
