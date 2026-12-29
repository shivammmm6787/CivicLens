/**
 * database/collections/complaintUpdates.js
 */
import { ObjectId } from 'mongodb';
import { getDb } from '../connection.js';

const COLLECTION = 'complaint_updates';

function col(db) {
  return (db || getDb()).collection(COLLECTION);
}

function toOid(id) {
  return id instanceof ObjectId ? id : new ObjectId(String(id));
}

export async function addComplaintUpdate(doc, db) {
  const res = await col(db).insertOne(doc);
  return res.insertedId;
}

export async function getUpdatesForComplaint(complaintObjectId, db) {
  return col(db)
    .find({ complaint_object_id: toOid(complaintObjectId) })
    .sort({ created_at: 1 })
    .toArray();
}

export async function deleteUpdatesForComplaint(complaintObjectId, db) {
  const res = await col(db).deleteMany({ complaint_object_id: toOid(complaintObjectId) });
  return res.deletedCount;
}
