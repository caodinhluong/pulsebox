import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type pg from 'pg';
import type { Redis } from 'ioredis';
import type { Queue } from 'bullmq';
import type {
  FeedbackAnalysisJobData,
  ReclusterJobData,
  WebhookDeliveryJobData,
} from '@pulsebox/shared';
import type { ApiConfig } from './config.js';
import { SlidingWindowRateLimiter } from './lib/rate-limit.js';
import { docsHtml, openApiSpec } from './lib/openapi.js';
import { createAuthRouter } from './routes/auth.js';
import { createIngestRouter } from './routes/ingest.js';
import { createProjectsRouter } from './routes/projects.js';
import { createClustersRouter } from './routes/clusters.js';
import { createFeedbacksRouter } from './routes/feedbacks.js';
import { createAnalyticsRouter } from './routes/analytics.js';
import { createPublicRouter } from './routes/public.js';
import { createStreamRouter } from './routes/stream.js';

export interface AppDependencies {
  pool: pg.Pool;
  redis: Redis;
  feedbackQueue: Queue<FeedbackAnalysisJobData>;
  webhookQueue: Queue<WebhookDeliveryJobData>;
  reclusterQueue: Queue<ReclusterJobData>;
  config: ApiConfig;
}

export function createApp(deps: AppDependencies) {
  const app = new Hono();

  app.use(
    '*',
    cors({
      origin: (origin) => origin || '*',
      allowMethods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'Authorization'],
      exposeHeaders: ['X-RateLimit-Limit', 'X-RateLimit-Remaining', 'X-RateLimit-Reset'],
    }),
  );

  // Health & Infrastructure Diagnostics
  app.get('/health', async (c) => {
    try {
      const [pgRes, redisPong, fbCounts, whCounts] = await Promise.all([
        deps.pool.query<{ extversion: string }>(
          `SELECT extversion FROM pg_extension WHERE extname = 'vector'`,
        ),
        deps.redis.ping(),
        deps.feedbackQueue.getJobCounts('waiting', 'active', 'completed', 'failed'),
        deps.webhookQueue.getJobCounts('waiting', 'active', 'completed', 'failed'),
      ]);

      return c.json({
        status: 'ok',
        version: '2.0.0',
        postgres: 'connected',
        pgvector: pgRes.rows[0]?.extversion ?? 'missing',
        redis: redisPong,
        queue: fbCounts,
        webhookQueue: whCounts,
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      return c.json(
        {
          status: 'degraded',
          error: err instanceof Error ? err.message : 'Health check failed',
        },
        503,
      );
    }
  });

  // OpenAPI & Interactive Docs
  app.get('/openapi.json', (c) => c.json(openApiSpec));
  app.get('/docs', (c) => c.html(docsHtml));

  // Serve compiled embeddable Shadow DOM widget bundle directly
  app.get('/sdk/pulsebox.js', (c) => {
    const candidates = [
      resolve(process.cwd(), 'apps/widget/dist/pulsebox.iife.js'),
      resolve(process.cwd(), '../widget/dist/pulsebox.iife.js'),
      resolve(import.meta.dirname, '../../../widget/dist/pulsebox.iife.js'),
    ];
    const found = candidates.find((p) => existsSync(p));
    if (!found) {
      return c.text('// Widget bundle not built yet. Run `npm run build:widget`.', 404);
    }
    const js = readFileSync(found, 'utf-8');
    c.header('Content-Type', 'application/javascript; charset=utf-8');
    c.header('Cache-Control', 'public, max-age=300');
    return c.body(js);
  });

  const rateLimiter = new SlidingWindowRateLimiter(
    deps.redis,
    deps.config.ingestRateLimitMax,
    deps.config.ingestRateLimitWindowSec,
  );

  // Public Ingest + SDK Remote Config API
  const ingestRouter = createIngestRouter({
    pool: deps.pool,
    redis: deps.redis,
    feedbackQueue: deps.feedbackQueue,
    rateLimiter,
    keyRotationGraceHours: deps.config.keyRotationGraceHours,
  });
  app.route('/v1/ingest', ingestRouter);
  app.route('/v1/sdk', ingestRouter);

  // Public Roadmap & Upvote Portal API (No Auth Required, Rate Limited)
  app.route('/v1/public', createPublicRouter(deps.pool, rateLimiter));

  // Authentication API
  app.route('/v1/auth', createAuthRouter(deps.pool, deps.config));

  // Protected Dashboard, Analytics, Clusters, Feedbacks & Live SSE API
  app.route('/v1/projects', createProjectsRouter(deps.pool, deps.config, deps.webhookQueue));
  app.route('/v1', createClustersRouter(deps.pool, deps.config, deps.reclusterQueue, deps.redis));
  app.route('/v1', createFeedbacksRouter(deps.pool, deps.config, deps.feedbackQueue, deps.redis));
  app.route('/v1', createAnalyticsRouter(deps.pool, deps.config));
  app.route('/v1', createStreamRouter(deps.pool, deps.config));

  app.onError((err, c) => {
    console.error('[pulsebox-api] Unhandled error:', err);
    return c.json({ error: 'Internal server error' }, 500);
  });

  return app;
}
