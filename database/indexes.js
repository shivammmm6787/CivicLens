/**
 * database/indexes.js
 * -------------------
 * Creates MongoDB collection validators ($jsonSchema), performance & TTL
 * indexes, and seeds the 7 default municipal departments idempotently.
 */

import { COLLECTION_VALIDATORS } from './schemas.js';
import { seedDefaultDepartments } from './collections/departments.js';

async function applyValidators(db) {
  const existingCollections = await db.listCollections({}, { nameOnly: true }).toArray();
  const existingNames = new Set(existingCollections.map((c) => c.name));

  for (const [name, validator] of Object.entries(COLLECTION_VALIDATORS)) {
    try {
      if (!existingNames.has(name)) {
        await db.createCollection(name, { validator, validationLevel: 'moderate' });
      } else {
        await db.command({ collMod: name, validator, validationLevel: 'moderate' });
      }
    } catch (err) {
      console.warn(`[db] Could not apply validator for '${name}': ${err.message}`);
    }
  }
}

export async function ensureIndexes(db, { applySchemaValidators = true } = {}) {
  if (applySchemaValidators) {
    await applyValidators(db);
  }

  // 1. users
  await db.collection('users').createIndex({ email: 1 }, { unique: true, name: 'uniq_user_email' });
  await db.collection('users').createIndex({ role: 1, created_at: -1 }, { name: 'idx_user_role_created' });

  // 2. complaints
  await db.collection('complaints').createIndex({ complaint_id: 1 }, { unique: true, name: 'uniq_complaint_id' });
  await db.collection('complaints').createIndex({ user_id: 1, created_at: -1 }, { name: 'idx_complaint_user_created' });
  await db.collection('complaints').createIndex({ status: 1, priority: -1, created_at: -1 }, { name: 'idx_complaint_status_priority' });
  await db.collection('complaints').createIndex({ category: 1, status: 1 }, { name: 'idx_complaint_category_status' });
  await db.collection('complaints').createIndex({ latitude: 1, longitude: 1 }, { name: 'idx_complaint_lat_lng' });
  await db.collection('complaints').createIndex({ assigned_department_id: 1 }, { name: 'idx_complaint_dept' });
  try {
    await db.collection('complaints').createIndex(
      { title: 'text', description: 'text', location_address: 'text' },
      { name: 'txt_complaint_search' }
    );
  } catch (err) {
    console.warn(`[db] Could not create text index on complaints: ${err.message}`);
  }

  // 3. departments
  await db.collection('departments').createIndex({ code: 1 }, { unique: true, name: 'uniq_dept_code' });
  await db.collection('departments').createIndex({ name: 1 }, { unique: true, name: 'uniq_dept_name' });

  // 4. complaint_updates
  await db.collection('complaint_updates').createIndex(
    { complaint_object_id: 1, created_at: 1 },
    { name: 'idx_updates_complaint_time' }
  );

  // 5. password_resets (TTL)
  await db.collection('password_resets').createIndex({ token_hash: 1 }, { unique: true, name: 'uniq_reset_token_hash' });
  await db.collection('password_resets').createIndex({ user_id: 1 }, { name: 'idx_reset_user' });
  await db.collection('password_resets').createIndex({ expires_at: 1 }, { expireAfterSeconds: 0, name: 'ttl_reset_expires' });

  // 6. email_verifications (TTL)
  await db.collection('email_verifications').createIndex({ token_hash: 1 }, { unique: true, name: 'uniq_email_verify_token_hash' });
  await db.collection('email_verifications').createIndex({ user_id: 1 }, { name: 'idx_email_verify_user' });
  await db.collection('email_verifications').createIndex({ expires_at: 1 }, { expireAfterSeconds: 0, name: 'ttl_email_verify_expires' });

  // 7. notifications
  await db.collection('notifications').createIndex(
    { user_id: 1, is_read: 1, created_at: -1 },
    { name: 'idx_notifications_user_read' }
  );

  // 8. sessions (TTL)
  await db.collection('sessions').createIndex({ expires_at: 1 }, { expireAfterSeconds: 0, name: 'ttl_session_expires' });
  await db.collection('sessions').createIndex({ user_id: 1 }, { name: 'idx_session_user' });

  // 9. news_articles & public_reports
  await db.collection('news_articles').createIndex({ published: 1, published_at: -1 }, { name: 'idx_news_published' });
  await db.collection('public_reports').createIndex({ published: 1, published_at: -1 }, { name: 'idx_reports_published' });

  const insertedDepartments = await seedDefaultDepartments(db);
  return { insertedDepartments };
}
