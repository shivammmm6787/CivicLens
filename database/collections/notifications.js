/**
 * database/collections/notifications.js
 */
import { ObjectId } from 'mongodb';
import { getDb } from '../connection.js';

const COLLECTION = 'notifications';

function col(db) {
  return (db || getDb()).collection(COLLECTION);
}

function toOid(id) {
  return id instanceof ObjectId ? id : new ObjectId(String(id));
}

export async function createNotification(
  { userId, title, message, type = 'info', complaintId = null, complaintObjectId = null },
  db
) {
  const doc = {
    user_id: toOid(userId),
    title,
    message,
    type,
    complaint_id: complaintId,
    complaint_object_id: complaintObjectId ? toOid(complaintObjectId) : null,
    is_read: false,
    created_at: new Date(),
  };
  const res = await col(db).insertOne(doc);
  return res.insertedId;
}

export async function listUserNotifications(userId, { limit = 40 } = {}, db) {
  return col(db)
    .find({ user_id: toOid(userId) })
    .sort({ created_at: -1 })
    .limit(Math.min(Math.max(1, limit), 100))
    .toArray();
}

export async function countUnreadNotifications(userId, db) {
  return col(db).countDocuments({ user_id: toOid(userId), is_read: false });
}

export async function markNotificationRead(notificationId, userId, db) {
  const res = await col(db).updateOne(
    { _id: toOid(notificationId), user_id: toOid(userId) },
    { $set: { is_read: true, read_at: new Date() } }
  );
  return res.matchedCount > 0;
}

export async function markAllNotificationsRead(userId, db) {
  const res = await col(db).updateMany(
    { user_id: toOid(userId), is_read: false },
    { $set: { is_read: true, read_at: new Date() } }
  );
  return res.modifiedCount;
}
