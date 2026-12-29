/**
 * database/collections/users.js
 */
import { ObjectId } from 'mongodb';
import { getDb } from '../connection.js';

const COLLECTION = 'users';
export const PUBLIC_USER_PROJECTION = { password_hash: 0 };

function col(db) {
  return (db || getDb()).collection(COLLECTION);
}

function toOid(id) {
  return id instanceof ObjectId ? id : new ObjectId(String(id));
}

export async function createUser(doc, db) {
  const res = await col(db).insertOne(doc);
  return res.insertedId;
}

export async function findUserByEmail(email, db) {
  return col(db).findOne({ email: String(email || '').trim().toLowerCase() });
}

export async function findUserById(userId, { includeSecret = false } = {}, db) {
  const opts = includeSecret ? {} : { projection: PUBLIC_USER_PROJECTION };
  return col(db).findOne({ _id: toOid(userId) }, opts);
}

export async function updateUser(userId, updates, db) {
  const res = await col(db).updateOne(
    { _id: toOid(userId) },
    { $set: { ...updates, updated_at: new Date() } }
  );
  return res.matchedCount > 0;
}

export async function listUsers({ role, search, skip = 0, limit = 50 } = {}, db) {
  const query = {};
  if (role === 'citizen' || role === 'admin') {
    query.role = role;
  }
  if (search && search.trim()) {
    const escaped = search.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    query.$or = [
      { full_name: { $regex: escaped, $options: 'i' } },
      { email: { $regex: escaped, $options: 'i' } },
    ];
  }
  const c = col(db);
  const total = await c.countDocuments(query);
  const docs = await c
    .find(query, { projection: PUBLIC_USER_PROJECTION })
    .sort({ created_at: -1 })
    .skip(Math.max(0, skip))
    .limit(Math.min(Math.max(1, limit), 100))
    .toArray();
  return { users: docs, total };
}

export async function countUsersByRole(db) {
  const c = col(db);
  const [total, citizens, admins, active, verified] = await Promise.all([
    c.countDocuments({}),
    c.countDocuments({ role: 'citizen' }),
    c.countDocuments({ role: 'admin' }),
    c.countDocuments({ is_active: true }),
    c.countDocuments({ email_verified: true }),
  ]);
  return { total, citizens, admins, active, verified };
}
