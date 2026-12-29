/**
 * database/collections/sessions.js
 * Server-side sessions stored hashed by SHA-256(sid) with TTL expiration.
 */
import { ObjectId } from 'mongodb';
import { getDb } from '../connection.js';

const COLLECTION = 'sessions';

function col(db) {
  return (db || getDb()).collection(COLLECTION);
}

export async function findSession(sidHash, db) {
  return col(db).findOne({
    _id: sidHash,
    expires_at: { $gt: new Date() },
  });
}

export async function saveSession({ sidHash, userId = null, csrfToken, expiresAt }, db) {
  const doc = {
    user_id: userId ? (userId instanceof ObjectId ? userId : new ObjectId(String(userId))) : null,
    csrf_token: csrfToken,
    expires_at: expiresAt,
    updated_at: new Date(),
  };
  await col(db).updateOne(
    { _id: sidHash },
    { $set: doc, $setOnInsert: { created_at: new Date() } },
    { upsert: true }
  );
}

export async function deleteSession(sidHash, db) {
  await col(db).deleteOne({ _id: sidHash });
}

export async function revokeUserSessions(userId, db) {
  const oid = userId instanceof ObjectId ? userId : new ObjectId(String(userId));
  await col(db).deleteMany({ user_id: oid });
}
