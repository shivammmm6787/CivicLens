/**
 * backend/src/scripts/createAdmin.js
 * ----------------------------------
 * Secure interactive CLI helper to create or promote an administrator account.
 * Run: `npm run create-admin` inside backend/
 */
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { closeDatabase, connectDatabase } from '../../../database/connection.js';
import { ensureIndexes } from '../../../database/indexes.js';
import { createUser, findUserByEmail, updateUser } from '../../../database/collections/users.js';
import { loadConfig } from '../config.js';
import { hashPassword } from '../utils/crypto.js';

async function main() {
  const config = loadConfig();
  const db = await connectDatabase({ uri: config.mongoUri, dbName: config.databaseName });
  await ensureIndexes(db);

  const rl = readline.createInterface({ input, output });
  try {
    console.log('\n=== CivicLens Admin Account Setup ===');
    const fullName = (await rl.question('Admin full name: ')).trim();
    const email = (await rl.question('Admin email: ')).trim().toLowerCase();
    if (fullName.length < 2 || !email.includes('@')) {
      console.error('Valid name and email are required.');
      return;
    }

    const existing = await findUserByEmail(email, db);
    if (existing) {
      const answer = (await rl.question('Account exists. Promote to admin? (y/N): ')).trim().toLowerCase();
      if (answer === 'y') {
        await updateUser(existing._id, { role: 'admin', is_active: true, email_verified: true }, db);
        console.log(`Promoted ${email} to administrator.`);
      }
      return;
    }

    const password = await rl.question('Admin password (min 8 chars, letter + number): ');
    if (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
      console.error('Password does not meet complexity requirements.');
      return;
    }

    const now = new Date();
    await createUser(
      {
        full_name: fullName,
        email,
        password_hash: hashPassword(password),
        phone: '',
        address: '',
        role: 'admin',
        is_active: true,
        email_verified: true,
        email_verified_at: now,
        created_at: now,
        updated_at: now,
        last_login_at: null,
      },
      db
    );
    console.log(`Administrator account created for ${email}.`);
  } finally {
    rl.close();
    await closeDatabase();
  }
}

main().catch((err) => {
  console.error('Failed to create admin:', err.message);
  process.exitCode = 1;
});
