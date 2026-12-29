/**
 * backend/src/server.js
 * ---------------------
 * Node.js + Express HTTP entrypoint for CivicLens.
 */
import { closeDatabase, connectDatabase } from '../../database/connection.js';
import { ensureIndexes } from '../../database/indexes.js';
import { createApp } from './app.js';

const { app, config } = createApp();

async function start() {
  if (config.mongoUri) {
    try {
      const db = await connectDatabase({ uri: config.mongoUri, dbName: config.databaseName });
      await ensureIndexes(db);
      console.log(`[db] Connected to MongoDB database '${config.databaseName}' and ensured indexes.`);
    } catch (err) {
      console.error(`[db] MongoDB connection error: ${err.message}`);
      console.warn('[db] Server starting in degraded mode. Configure MONGO_URI in .env and restart.');
    }
  } else {
    console.warn('[db] MONGO_URI is empty in .env. Database endpoints will return errors until configured.');
  }

  console.log(
    `[ai] Google Gemma 4 model: ${config.gemmaModel} (API key ${config.googleApiKey ? 'configured' : 'MISSING'})`
  );

  const server = app.listen(config.port, () => {
    console.log(`[server] CivicLens Express API listening on http://localhost:${config.port}`);
  });

  const shutdown = async () => {
    console.log('[server] Shutting down gracefully...');
    server.close(async () => {
      await closeDatabase();
      process.exit(0);
    });
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

start();
