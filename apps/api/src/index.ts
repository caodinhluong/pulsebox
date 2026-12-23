import { serve } from '@hono/node-server';
import { loadConfig } from './config.js';
import { createDb } from './db/index.js';
import { runMigrations } from './db/migrate.js';
import { runSeed } from './db/seed.js';
import { createQueueClient } from './lib/queue.js';
import { createApp } from './app.js';

async function main() {
  const config = loadConfig();
  const { pool } = createDb(config.databaseUrl);
  await runMigrations(pool);

  if (config.autoSeed) {
    await runSeed(pool, false);
  }

  const { redis, feedbackQueue, webhookQueue, reclusterQueue } = createQueueClient(config.redisUrl);
  const app = createApp({ pool, redis, feedbackQueue, webhookQueue, reclusterQueue, config });

  const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
    console.log(`[pulsebox-api] v2.0 listening on http://localhost:${info.port}`);
    console.log(`[pulsebox-api] Docs: http://localhost:${info.port}/docs`);
    console.log(`[pulsebox-api] Widget SDK: http://localhost:${info.port}/sdk/pulsebox.js`);
  });

  const shutdown = async () => {
    server.close();
    await Promise.all([
      feedbackQueue.close(),
      webhookQueue.close(),
      reclusterQueue.close(),
    ]);
    await redis.quit();
    await pool.end();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[pulsebox-api] Fatal startup error:', err);
  process.exit(1);
});
