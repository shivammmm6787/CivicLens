/**
 * database/collections/departments.js
 */
import { ObjectId } from 'mongodb';
import { getDb } from '../connection.js';
import { DEFAULT_DEPARTMENTS } from '../schemas.js';

const COLLECTION = 'departments';

function col(db) {
  return (db || getDb()).collection(COLLECTION);
}

function toOid(id) {
  return id instanceof ObjectId ? id : new ObjectId(String(id));
}

export async function seedDefaultDepartments(db) {
  const c = col(db);
  let inserted = 0;
  const now = new Date();
  for (const dept of DEFAULT_DEPARTMENTS) {
    const existing = await c.findOne({ code: dept.code });
    if (!existing) {
      await c.insertOne({ ...dept, is_active: true, created_at: now });
      inserted += 1;
    }
  }
  return inserted;
}

export async function listDepartments(db) {
  return col(db).find({ is_active: true }).sort({ name: 1 }).toArray();
}

export async function findDepartmentById(deptId, db) {
  return col(db).findOne({ _id: toOid(deptId) });
}

export async function createDepartment(doc, db) {
  const res = await col(db).insertOne(doc);
  return res.insertedId;
}
