/**
 * database/init.js
 * ----------------
 * CLI script to initialize MongoDB validators, indexes, and default departments.
 * Run from project root: `node database/init.js`
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { connectDatabase, closeDatabase } from './connection.js';
import { ensureIndexes } from './indexes.js';
import { seedDefaultDepartments } from './collections/departments.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../.env') });

async function main() {
  const departmentsOnly = process.argv.includes('--departments-only');
  const db = await connectDatabase();

  if (departmentsOnly) {
    const count = await seedDefaultDepartments(db);
    console.log(`Seeded ${count} missing municipal departments.`);
  } else {
    const { insertedDepartments } = await ensureIndexes(db);
    console.log(
      `CivicLens MongoDB initialized (validators, indexes, TTL policies). Inserted ${insertedDepartments} new departments.`
    );
  }
}

main()
  .catch((err) => {
    console.error('Database initialization failed:', err.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDatabase();
  });
