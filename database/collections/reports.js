/**
 * database/collections/reports.js
 */
import { ObjectId } from 'mongodb';
import { getDb } from '../connection.js';

const COLLECTION = 'public_reports';

function col(db) {
  return (db || getDb()).collection(COLLECTION);
}

function toOid(id) {
  return id instanceof ObjectId ? id : new ObjectId(String(id));
}

export async function listPublicReports({ publishedOnly = true, limit = 20 } = {}, db) {
  const query = publishedOnly ? { published: true } : {};
  return col(db)
    .find(query)
    .sort({ published_at: -1, created_at: -1 })
    .limit(Math.min(Math.max(1, limit), 100))
    .toArray();
}

export async function createPublicReport(doc, db) {
  const res = await col(db).insertOne(doc);
  return res.insertedId;
}

export async function deletePublicReport(id, db) {
  const res = await col(db).deleteOne({ _id: toOid(id) });
  return res.deletedCount > 0;
}
