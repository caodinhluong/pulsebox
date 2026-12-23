import { Hono } from 'hono';
import type pg from 'pg';
import type { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import {
  BatchIngestSchema,
  IngestFeedbackSchema,
  scrubPii,
  type FeedbackAnalysisJobData,
  type FeedbackContext,
  type IngestFeedbackInput,
} from '@pulsebox/shared';
import { isOriginAllowed } from '../lib/origin.js';
import type { SlidingWindowRateLimiter } from '../lib/rate-limit.js';
import { publishProjectEvent } from '../lib/queue.js';

export interface IngestDeps {
  pool: pg.Pool;
  redis?: Redis;
  feedbackQueue: Queue<FeedbackAnalysisJobData>;
  rateLimiter: SlidingWindowRateLimiter;
  keyRotationGraceHours: number;
}

interface ResolvedProject {
  id: string;
  name: string;
  allowed_origins: string[];
  widget_config_json: Record<string, unknown>;
}

async function resolveProjectByKey(
  pool: pg.Pool,
  projectKey: string,
  graceHours: number,
): Promise<ResolvedProject | null> {
  const res = await pool.query<ResolvedProject>(
    `SELECT id, name, allowed_origins, widget_config_json
     FROM projects
     WHERE public_key = $1
        OR (
          previous_public_key = $1
          AND key_rotated_at IS NOT NULL
          AND key_rotated_at >= NOW() - ($2 * INTERVAL '1 hour')
        )
     LIMIT 1`,
    [projectKey, graceHours],
  );
  return res.rows[0] ?? null;
}

function scrubContext(context?: FeedbackContext): {
  context: FeedbackContext | null;
  redacted: boolean;
} {
  if (!context) return { context: null, redacted: false };
  let anyRedacted = false;
  const cleanErrors = (context.consoleErrors || []).map((err) => {
    const res = scrubPii(err.message);
    if (res.redacted) anyRedacted = true;
    return { ...err, message: res.scrubbed };
  });
  const cleanBreadcrumbs = (context.breadcrumbs || []).map((b) => {
    const res = scrubPii(b.message);
    if (res.redacted) anyRedacted = true;
    return { ...b, message: res.scrubbed };
  });
  return {
    context: {
      ...context,
      consoleErrors: cleanErrors,
      breadcrumbs: cleanBreadcrumbs,
    },
    redacted: anyRedacted,
  };
}

async function persistSingleFeedback(
  deps: IngestDeps,
  projectId: string,
  input: Omit<IngestFeedbackInput, 'projectKey'>,
): Promise<{ feedbackId: string; status: string; deduplicated: boolean; piiRedacted: boolean }> {
  if (input.idempotencyKey) {
    const existing = await deps.pool.query<{ id: string; status: string; pii_redacted: boolean }>(
      `SELECT id, status, pii_redacted FROM feedbacks
       WHERE project_id = $1 AND idempotency_key = $2
       LIMIT 1`,
      [projectId, input.idempotencyKey],
    );
    if (existing.rows[0]) {
      return {
        feedbackId: existing.rows[0].id,
        status: existing.rows[0].status,
        deduplicated: true,
        piiRedacted: existing.rows[0].pii_redacted,
      };
    }
  }

  const textScrub = scrubPii(input.text);
  const ctxScrub = scrubContext(input.context);
  const piiRedacted = textScrub.redacted || ctxScrub.redacted;
  const breadcrumbs = ctxScrub.context?.breadcrumbs ?? [];
  const endUserId = input.endUser?.id || input.email || null;
  const endUserPlan = input.endUser?.plan || 'free';
  const contactEmail = input.email || input.endUser?.email || null;

  const insertRes = await deps.pool.query<{ id: string; inserted: boolean }>(
    `INSERT INTO feedbacks
      (project_id, raw_text, rating, email, end_user_id, end_user_plan, pii_redacted, hint_category, context_json, breadcrumbs_json, app_version, idempotency_key, status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb, $11, $12, 'pending')
     ON CONFLICT (project_id, idempotency_key) WHERE idempotency_key IS NOT NULL
     DO UPDATE SET idempotency_key = EXCLUDED.idempotency_key
     RETURNING id, (xmax = 0) AS inserted`,
    [
      projectId,
      textScrub.scrubbed,
      input.rating ?? null,
      contactEmail,
      endUserId,
      endUserPlan,
      piiRedacted,
      input.hintCategory ?? null,
      ctxScrub.context ? JSON.stringify(ctxScrub.context) : null,
      JSON.stringify(breadcrumbs),
      ctxScrub.context?.appVersion ?? null,
      input.idempotencyKey ?? null,
    ],
  );

  const row = insertRes.rows[0]!;
  if (!row.inserted) {
    return {
      feedbackId: row.id,
      status: 'pending',
      deduplicated: true,
      piiRedacted,
    };
  }

  await deps.feedbackQueue.add(
    'analyze-feedback',
    { feedbackId: row.id, projectId },
    { jobId: `fb_${row.id}` },
  );

  await publishProjectEvent(deps.redis, {
    type: 'feedback.queued',
    projectId,
    timestamp: new Date().toISOString(),
    data: { feedbackId: row.id, piiRedacted, endUserPlan },
  });

  return {
    feedbackId: row.id,
    status: 'queued',
    deduplicated: false,
    piiRedacted,
  };
}

export function createIngestRouter(deps: IngestDeps) {
  const app = new Hono();

  // Remote Widget SDK Configuration (Public, Origin-Checked)
  app.get('/config/:projectKey', async (c) => {
    const projectKey = c.req.param('projectKey');
    const project = await resolveProjectByKey(
      deps.pool,
      projectKey,
      deps.keyRotationGraceHours,
    );
    if (!project) return c.json({ error: 'Invalid projectKey' }, 404);

    const origin = c.req.header('origin');
    if (!isOriginAllowed(origin, project.allowed_origins || ['*'])) {
      return c.json({ error: `Origin '${origin}' is not allowed` }, 403);
    }

    c.header('Cache-Control', 'public, max-age=60');
    return c.json({
      projectName: project.name,
      config: project.widget_config_json,
    });
  });

  // Single Feedback Ingest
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
    const project = await resolveProjectByKey(
      deps.pool,
      input.projectKey,
      deps.keyRotationGraceHours,
    );
    if (!project) {
      return c.json({ error: 'Invalid projectKey' }, 401);
    }

    const origin = c.req.header('origin');
    if (!isOriginAllowed(origin, project.allowed_origins || ['*'])) {
      return c.json({ error: `Origin '${origin}' is not allowed for this project` }, 403);
    }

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

    const saved = await persistSingleFeedback(deps, project.id, input);
    return c.json(
      {
        feedbackId: saved.feedbackId,
        projectId: project.id,
        status: saved.status,
        deduplicated: saved.deduplicated,
        piiRedacted: saved.piiRedacted,
      },
      saved.deduplicated ? 200 : 202,
    );
  });

  // Batch Ingest (up to 25 items, e.g. offline flush or server-side import)
  app.post('/batch', async (c) => {
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON payload' }, 400);
    }

    const parsed = BatchIngestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400);
    }

    const project = await resolveProjectByKey(
      deps.pool,
      parsed.data.projectKey,
      deps.keyRotationGraceHours,
    );
    if (!project) return c.json({ error: 'Invalid projectKey' }, 401);

    const origin = c.req.header('origin');
    if (!isOriginAllowed(origin, project.allowed_origins || ['*'])) {
      return c.json({ error: `Origin '${origin}' is not allowed` }, 403);
    }

    const clientIp =
      c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ||
      c.req.header('x-real-ip') ||
      'local';
    const rl = await deps.rateLimiter.check(`${project.id}:${clientIp}`);
    if (!rl.allowed) {
      return c.json({ error: 'Rate limit exceeded', retryAfterMs: rl.resetMs }, 429);
    }

    const results = [];
    for (const item of parsed.data.items) {
      results.push(await persistSingleFeedback(deps, project.id, item));
    }

    return c.json(
      {
        projectId: project.id,
        accepted: results.filter((r) => !r.deduplicated).length,
        deduplicated: results.filter((r) => r.deduplicated).length,
        results,
      },
      202,
    );
  });

  return app;
}
