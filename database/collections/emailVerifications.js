/**
 * database/collections/emailVerifications.js
 */
import { ObjectId } from 'mongodb';
import { getDb } from '../connection.js';

const COLLECTION = 'email_verifications';

function col(db) {
  return (db || getDb()).collection(COLLECTION);
}

function toOid(id) {
  return id instanceof ObjectId ? id : new ObjectId(String(id));
}

export async function createEmailVerificationToken({ userId, tokenHash, expiresAt }, db) {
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

export async function findValidEmailVerificationToken(tokenHash, db) {
  return col(db).findOne({
    token_hash: tokenHash,
    used: false,
    expires_at: { $gt: new Date() },
  });
}

export async function markEmailVerificationTokenUsed(id, db) {
  const res = await col(db).updateOne(
    { _id: toOid(id), used: false },
    { $set: { used: true, used_at: new Date() } }
  );
  return res.modifiedCount === 1;
}
