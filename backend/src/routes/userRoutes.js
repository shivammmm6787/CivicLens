import { Router } from 'express';
import { countUserComplaints } from '../../../database/collections/complaints.js';
import {
  countUnreadNotifications,
  listUserNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from '../../../database/collections/notifications.js';
import { findUserById, updateUser } from '../../../database/collections/users.js';
import { requireAuth, requireCsrf } from '../middleware/auth.js';
import { hashPassword, verifyPassword } from '../utils/crypto.js';
import {
  apiError,
  apiSuccess,
  serializeNotification,
  serializeUser,
} from '../utils/serializers.js';
import {
  changePasswordSchema,
  formatZodError,
  parseObjectId,
  profileUpdateSchema,
} from '../utils/validators.js';

export function createUserRouter() {
  const router = Router();
  router.use(requireAuth);

  router.get('/profile', async (req, res) => {
    return apiSuccess(res, { user: serializeUser(req.currentUser) }, 'Profile loaded.');
  });

  router.put('/profile', requireCsrf, async (req, res, next) => {
    try {
      const parsed = profileUpdateSchema.safeParse(req.body);
      if (!parsed.success) return apiError(res, formatZodError(parsed.error), 400);

      await updateUser(req.currentUser._id, {
        full_name: parsed.data.full_name,
        phone: parsed.data.phone,
        address: parsed.data.address,
      });
      const updated = await findUserById(req.currentUser._id);
      return apiSuccess(res, { user: serializeUser(updated) }, 'Profile updated.');
    } catch (err) {
      return next(err);
    }
  });

  router.put('/password', requireCsrf, async (req, res, next) => {
    try {
      const parsed = changePasswordSchema.safeParse(req.body);
      if (!parsed.success) return apiError(res, formatZodError(parsed.error), 400);

      const userWithSecret = await findUserById(req.currentUser._id, { includeSecret: true });
      if (!verifyPassword(parsed.data.current_password, userWithSecret?.password_hash)) {
        return apiError(res, 'Current password is incorrect.', 400);
      }

      await updateUser(req.currentUser._id, {
        password_hash: hashPassword(parsed.data.new_password),
      });
      return apiSuccess(res, null, 'Password updated successfully.');
    } catch (err) {
      return next(err);
    }
  });

  router.get('/stats', async (req, res, next) => {
    try {
      const [complaints, unread_notifications] = await Promise.all([
        countUserComplaints(req.currentUser._id),
        countUnreadNotifications(req.currentUser._id),
      ]);
      return apiSuccess(res, { complaints, unread_notifications }, 'Citizen stats loaded.');
    } catch (err) {
      return next(err);
    }
  });

  router.get('/notifications', async (req, res, next) => {
    try {
      const [docs, unread_count] = await Promise.all([
        listUserNotifications(req.currentUser._id, { limit: 40 }),
        countUnreadNotifications(req.currentUser._id),
      ]);
      return apiSuccess(
        res,
        { notifications: docs.map(serializeNotification), unread_count },
        'Notifications loaded.'
      );
    } catch (err) {
      return next(err);
    }
  });

  router.put('/notifications/read-all', requireCsrf, async (req, res, next) => {
    try {
      const count = await markAllNotificationsRead(req.currentUser._id);
      return apiSuccess(res, { updated: count }, 'All notifications marked as read.');
    } catch (err) {
      return next(err);
    }
  });

  router.put('/notifications/:id/read', requireCsrf, async (req, res, next) => {
    try {
      const oid = parseObjectId(req.params.id);
      if (!oid) return apiError(res, 'Invalid notification ID.', 400);
      const ok = await markNotificationRead(oid, req.currentUser._id);
      if (!ok) return apiError(res, 'Notification not found.', 404);
      return apiSuccess(res, null, 'Notification marked as read.');
    } catch (err) {
      return next(err);
    }
  });

  return router;
}
