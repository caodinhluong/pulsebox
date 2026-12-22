import { Hono } from 'hono';
import type pg from 'pg';
import type { Queue } from 'bullmq';
import {
  IngestFeedbackSchema,
  type FeedbackAnalysisJobData,
} from '@pulsebox/shared';
import { isOriginAllowed } from '../lib/origin.js';
import type { SlidingWindowRateLimiter } from '../lib/rate-limit.js';

export interface IngestDeps {
  pool: pg.Pool;
  feedbackQueue: Queue<FeedbackAnalysisJobData>;
  rateLimiter: SlidingWindowRateLimiter;
}

export function createIngestRouter(deps: IngestDeps) {
  const app = new Hono();

  app.post('/', async (c) => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON payload' }, 400);
    }

    const parsed = IngestFeedbackSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        {
          error: 'Validation failed',
          details: parsed.error.flatten().fieldErrors,
        },
        400,
      );
    }

    const input = parsed.data;

    // 1. Resolve project by public key
    const projectRes = await deps.pool.query<{
      id: string;
      allowed_origins: string[];
    }>(
      `SELECT id, allowed_origins FROM projects WHERE public_key = $1 LIMIT 1`,
      [input.projectKey],
    );
    const project = projectRes.rows[0];
    if (!project) {
      return c.json({ error: 'Invalid projectKey' }, 401);
    }

    // 2. Enforce per-project Origin allowlist
    const origin = c.req.header('origin');
    if (!isOriginAllowed(origin, project.allowed_origins || ['*'])) {
      return c.json({ error: `Origin '${origin}' is not allowed for this project` }, 403);
    }

    // 3. Atomic Redis sliding-window rate limit (per project + client IP)
    const forwardedFor = c.req.header('x-forwarded-for');
    const clientIp =
      forwardedFor?.split(',')[0]?.trim() || c.req.header('x-real-ip') || 'local';
    const rl = await deps.rateLimiter.check(`${project.id}:${clientIp}`);
    c.header('X-RateLimit-Limit', String(rl.limit));
    c.header('X-RateLimit-Remaining', String(rl.remaining));
    c.header('X-RateLimit-Reset', String(Math.ceil((Date.now() + rl.resetMs) / 1000)));

    if (!rl.allowed) {
      return c.json(
        {
          error: 'Rate limit exceeded. Please retry shortly.',
          retryAfterMs: rl.resetMs,
        },
        429,
      );
    }

    // 4. Idempotent insert (safe against network retries)
    if (input.idempotencyKey) {
      const existing = await deps.pool.query<{ id: string; status: string }>(
        `SELECT id, status FROM feedbacks
         WHERE project_id = $1 AND idempotency_key = $2
         LIMIT 1`,
        [project.id, input.idempotencyKey],
      );
      if (existing.rows[0]) {
        return c.json(
          {
            feedbackId: existing.rows[0].id,
            projectId: project.id,
            status: existing.rows[0].status,
            deduplicated: true,
          },
          200,
        );
      }
    }

    const insertRes = await deps.pool.query<{ id: string }>(
      `INSERT INTO feedbacks
        (project_id, raw_text, rating, email, hint_category, context_json, app_version, idempotency_key, status)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, 'pending')
       ON CONFLICT (project_id, idempotency_key) WHERE idempotency_key IS NOT NULL
       DO UPDATE SET idempotency_key = EXCLUDED.idempotency_key
       RETURNING id`,
      [
        project.id,
        input.text,
        input.rating ?? null,
        input.email || null,
        input.hintCategory ?? null,
        input.context ? JSON.stringify(input.context) : null,
        input.context?.appVersion ?? null,
        input.idempotencyKey ?? null,
      ],
    );

    const feedbackId = insertRes.rows[0]!.id;

    // 5. Enqueue asynchronous AI analysis + pgvector clustering job
    await deps.feedbackQueue.add(
      'analyze-feedback',
      { feedbackId, projectId: project.id },
      { jobId: `fb_${feedbackId}` },
    );

    return c.json(
      {
        feedbackId,
        projectId: project.id,
        status: 'queued',
        deduplicated: false,
      },
      202,
    );
  });

  return app;
}
