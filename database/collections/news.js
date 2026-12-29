/**
 * database/collections/news.js
 */
import { ObjectId } from 'mongodb';
import { getDb } from '../connection.js';

const COLLECTION = 'news_articles';

function col(db) {
  return (db || getDb()).collection(COLLECTION);
}

function toOid(id) {
  return id instanceof ObjectId ? id : new ObjectId(String(id));
}

export async function listNewsArticles({ publishedOnly = true, limit = 20 } = {}, db) {
  const query = publishedOnly ? { published: true } : {};
  return col(db)
    .find(query)
    .sort({ published_at: -1, created_at: -1 })
    .limit(Math.min(Math.max(1, limit), 100))
    .toArray();
}

export async function createNewsArticle(doc, db) {
  const res = await col(db).insertOne(doc);
  return res.insertedId;
}

export async function updateNewsArticle(id, updates, db) {
  const res = await col(db).updateOne(
    { _id: toOid(id) },
    { $set: { ...updates, updated_at: new Date() } }
  );
  return res.matchedCount > 0;
}

export async function deleteNewsArticle(id, db) {
  const res = await col(db).deleteOne({ _id: toOid(id) });
  return res.deletedCount > 0;
}
