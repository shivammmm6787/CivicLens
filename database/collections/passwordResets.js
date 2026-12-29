/**
 * database/collections/passwordResets.js
 */
import { ObjectId } from 'mongodb';
import { getDb } from '../connection.js';

const COLLECTION = 'password_resets';

function col(db) {
  return (db || getDb()).collection(COLLECTION);
}

function toOid(id) {
  return id instanceof ObjectId ? id : new ObjectId(String(id));
}

export async function createResetToken({ userId, tokenHash, expiresAt }, db) {
  const c = col(db);
  const now = new Date();
  const oid = toOid(userId);
  await c.updateMany({ user_id: oid, used: false }, { $set: { used: true, used_at: now } });
  const res = await c.insertOne({
    user_id: oid,
    token_hash: tokenHash,
    expires_at: expiresAt,
    used: false,
    created_at: now,
  });
  return res.insertedId;
}

export async function findValidResetToken(tokenHash, db) {
  return col(db).findOne({
    token_hash: tokenHash,
    used: false,
    expires_at: { $gt: new Date() },
  });
}

export async function markResetTokenUsed(resetId, db) {
  const res = await col(db).updateOne(
    { _id: toOid(resetId), used: false },
    { $set: { used: true, used_at: new Date() } }
  );
  return res.modifiedCount === 1;
}
