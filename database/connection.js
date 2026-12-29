/**
 * database/connection.js
 * ----------------------
 * Singleton MongoDB connection manager shared by the Express backend and
 * database CLI scripts. Supports injecting an in-memory DB during tests.
 */

import { MongoClient } from 'mongodb';

let clientInstance = null;
let dbInstance = null;
let overrideDb = null;

export function setDbOverride(db) {
  overrideDb = db;
}

export function clearDbOverride() {
  overrideDb = null;
}

export function getDb() {
  if (overrideDb) return overrideDb;
  if (!dbInstance) {
    throw new Error('MongoDB is not connected. Call connectDatabase() first.');
  }
  return dbInstance;
}

export function isDbConnected() {
  return Boolean(overrideDb || dbInstance);
}

export async function connectDatabase({ uri, dbName } = {}) {
  if (overrideDb) return overrideDb;
  if (dbInstance) return dbInstance;

  const mongoUri = (uri ?? process.env.MONGO_URI ?? '').trim();
  const databaseName = (dbName ?? process.env.DATABASE_NAME ?? 'civiclens').trim() || 'civiclens';

  if (!mongoUri) {
    throw new Error('MONGO_URI is not configured. Add your MongoDB connection string to .env.');
  }

  clientInstance = new MongoClient(mongoUri, {
    maxPoolSize: 20,
    serverSelectionTimeoutMS: 8000,
  });

  await clientInstance.connect();
  dbInstance = clientInstance.db(databaseName);
  return dbInstance;
}

export async function pingDatabase() {
  if (overrideDb) {
    return { connected: true, message: 'Connected (test database).' };
  }
  if (!dbInstance) {
    return { connected: false, message: 'MONGO_URI not configured or database not connected.' };
  }
  try {
    await dbInstance.command({ ping: 1 });
    return { connected: true, message: 'MongoDB connected.' };
  } catch (err) {
    return { connected: false, message: err.message || 'MongoDB ping failed.' };
  }
}

export async function closeDatabase() {
  if (clientInstance) {
    await clientInstance.close();
  }
  clientInstance = null;
  dbInstance = null;
}
