import { Hono } from 'hono';
import type pg from 'pg';
import type { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import {
  RRF_K,
  ReassignFeedbackSchema,
  computeImpactScore,
  formatPgVector,
  l2Normalize,
  localEmbedText,
  parsePgVector,
  type FeedbackAnalysisJobData,
  type UrgencyLevel,
} from '@pulsebox/shared';
import type { ApiConfig } from '../config.js';
import {
  assertProjectRole,
  requireAuth,
  writeAuditLog,
  type AuthEnv,
} from '../lib/auth.js';
import { publishProjectEvent } from '../lib/queue.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function csvEscape(value: unknown): string {
  const s = value === null || value === undefined ? '' : String(value);
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

async function recomputeClusterFromFeedbacks(
  client: pg.PoolClient,
  clusterId: string,
): Promise<{ deleted: boolean; feedbackCount: number }> {
  const rows = await client.query<{
    embedding: string | null;
    sentiment_score: number | null;
    urgency: string | null;
    end_user_id: string | null;
    email: string | null;
    id: string;
    end_user_plan: string;
    created_at: string;
    has_err: boolean;
  }>(
    `SELECT id, embedding::text AS embedding, sentiment_score, urgency, end_user_id, email,
            end_user_plan, created_at,
            jsonb_array_length(COALESCE(context_json->'consoleErrors', '[]'::jsonb)) > 0 AS has_err
     FROM feedbacks
     WHERE cluster_id = $1`,
    [clusterId],
  );

  if (rows.rows.length === 0) {
    await client.query(`DELETE FROM feedback_clusters WHERE id = $1`, [clusterId]);
    return { deleted: true, feedbackCount: 0 };
  }

  const count = rows.rows.length;
  const vecs = rows.rows
    .map((r) => (r.embedding ? parsePgVector(r.embedding) : null))
    .filter((v): v is number[] => Boolean(v && v.length > 0));

  let avgVec: number[] | null = null;
  if (vecs.length > 0) {
    const dim = vecs[0]!.length;
    const sums = new Array<number>(dim).fill(0);
    for (const v of vecs) {
      for (let i = 0; i < dim; i++) sums[i] = (sums[i] ?? 0) + (v[i] ?? 0);
    }
    avgVec = l2Normalize(sums.map((s) => s / vecs.length));
  }

  const uniqueUsers = new Set(rows.rows.map((r) => r.end_user_id || r.email || r.id));
  const entCount = rows.rows.filter((r) => r.end_user_plan === 'enterprise').length;
  const proCount = rows.rows.filter((r) => r.end_user_plan === 'pro').length;
  const avgSent =
    rows.rows.reduce((acc, r) => acc + (r.sentiment_score ?? 0), 0) / count;
  const now24h = Date.now() - 24 * 3600_000;
  const recent24h = rows.rows.filter((r) => new Date(r.created_at).getTime() >= now24h).length;
  const withErrors = rows.rows.filter((r) => r.has_err).length;

  const urgencies: Partial<Record<UrgencyLevel, number>> = {};
  for (const r of rows.rows) {
    const u = r.urgency as UrgencyLevel | null;
    if (u) urgencies[u] = (urgencies[u] ?? 0) + 1;
  }

  const impact = computeImpactScore({
    count,
    uniqueUsersCount: uniqueUsers.size,
    enterpriseCount: entCount,
    proCount,
    avgSentiment: avgSent,
    urgencyCounts: urgencies,
    recent24hCount: recent24h,
    withConsoleErrorsCount: withErrors,
  });

  if (avgVec) {
    await client.query(
      `UPDATE feedback_clusters
       SET centroid = $1::vector,
           feedback_count = $2,
           unique_users_count = $3,
           enterprise_count = $4,
           avg_sentiment = $5,
           impact_score = $6,
           updated_at = NOW()
       WHERE id = $7`,
      [
        formatPgVector(avgVec),
        count,
        uniqueUsers.size,
        entCount,
        Math.round(avgSent * 100) / 100,
        impact,
        clusterId,
      ],
    );
  } else {
    await client.query(
      `UPDATE feedback_clusters
       SET feedback_count = $1,
           unique_users_count = $2,
           enterprise_count = $3,
           avg_sentiment = $4,
           impact_score = $5,
           updated_at = NOW()
       WHERE id = $6`,
      [
        count,
        uniqueUsers.size,
        entCount,
        Math.round(avgSent * 100) / 100,
        impact,
        clusterId,
      ],
    );
  }

  return { deleted: false, feedbackCount: count };
}

export function createFeedbacksRouter(
  pool: pg.Pool,
  config: ApiConfig,
  feedbackQueue: Queue<FeedbackAnalysisJobData>,
  redis?: Redis,
) {
  const app = new Hono<AuthEnv>();
  app.use('*', requireAuth(config.jwtSecret));

  // GET /v1/projects/:id/feedbacks?q=...&category=...&urgency=...&plan=...&appVersion=...&hasErrors=true
  // Runs real PostgreSQL Hybrid Retrieval: FTS (ts_rank_cd) + pgvector (<=>) fused with RRF (k=60)!
  app.get('/projects/:id/feedbacks', async (c) => {
    const projectId = c.req.param('id');
    if (!UUID_RE.test(projectId)) return c.json({ error: 'Invalid project id' }, 400);
    const guard = await assertProjectRole(pool, c, projectId, 'viewer');
    if (!guard.ok) return guard.response;

    const q = (c.req.query('q') || '').trim();
    const category = c.req.query('category');
    const urgency = c.req.query('urgency');
    const plan = c.req.query('plan');
    const appVersion = c.req.query('appVersion');
    const hasErrors = c.req.query('hasErrors') === 'true';
    const limit = Math.min(100, Math.max(1, Number(c.req.query('limit') || 30)));
    const offset = Math.max(0, Number(c.req.query('offset') || 0));

    const buildExtraFilters = (params: unknown[], where: string[]) => {
      if (category && category !== 'all') {
        params.push(category);
        where.push(`f.category = $${params.length}`);
      }
      if (urgency && urgency !== 'all') {
        params.push(urgency);
        where.push(`f.urgency = $${params.length}`);
      }
      if (plan && plan !== 'all') {
        params.push(plan);
        where.push(`f.end_user_plan = $${params.length}`);
      }
      if (appVersion && appVersion !== 'all') {
        params.push(appVersion);
        where.push(`f.app_version = $${params.length}`);
      }
      if (hasErrors) {
        where.push(
          `jsonb_array_length(COALESCE(f.context_json->'consoleErrors', '[]'::jsonb)) > 0`,
        );
      }
    };

    if (q.length >= 2) {
      const queryVec = formatPgVector(localEmbedText(q));
      const params: unknown[] = [projectId, queryVec, q, RRF_K];
      const where: string[] = ['f.project_id = $1', 'f.embedding IS NOT NULL'];
      buildExtraFilters(params, where);
      params.push(limit, offset);
      const limitIdx = params.length - 1;
      const offsetIdx = params.length;

      const res = await pool.query(
        `WITH q_in AS (
           SELECT websearch_to_tsquery('english', $3) AS tsq,
                  $2::vector AS qvec
         ),
         scored AS (
           SELECT f.id, f.cluster_id AS "clusterId", fc.title AS "clusterTitle",
                  f.raw_text AS "rawText", f.rating, f.end_user_id AS "endUserId",
                  f.end_user_plan AS "endUserPlan", f.pii_redacted AS "piiRedacted",
                  f.category, f.urgency, f.sentiment_score AS "sentimentScore",
                  f.summary, f.tags, f.context_json AS "context",
                  f.breadcrumbs_json AS "breadcrumbs", f.app_version AS "appVersion",
                  f.status, f.created_at AS "createdAt",
                  COALESCE(ts_rank_cd(f.search_tsv, q_in.tsq), 0)::real AS "ftsScore",
                  GREATEST(0, ROUND((1 - (f.embedding <=> q_in.qvec))::numeric, 3))::real AS "similarity",
                  ROW_NUMBER() OVER (
                    ORDER BY COALESCE(ts_rank_cd(f.search_tsv, q_in.tsq), 0) DESC, f.created_at DESC
                  )::int AS "ftsRank",
                  ROW_NUMBER() OVER (
                    ORDER BY (f.embedding <=> q_in.qvec) ASC, f.created_at DESC
                  )::int AS "vectorRank"
           FROM feedbacks f
           CROSS JOIN q_in
           LEFT JOIN feedback_clusters fc ON fc.id = f.cluster_id
           WHERE ${where.join(' AND ')}
         )
         SELECT s.*,
                ROUND(((1.0 / ($4 + s."ftsRank")) + (1.0 / ($4 + s."vectorRank")))::numeric, 6)::real AS "rrfScore"
         FROM scored s
         ORDER BY "rrfScore" DESC, s."similarity" DESC
         LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
        params,
      );

      return c.json({ mode: 'hybrid_rrf', query: q, rrfK: RRF_K, feedbacks: res.rows });
    }

    const params: unknown[] = [projectId];
    const where: string[] = ['f.project_id = $1'];
    buildExtraFilters(params, where);
    params.push(limit, offset);

    const res = await pool.query(
      `SELECT f.id, f.cluster_id AS "clusterId", fc.title AS "clusterTitle",
              f.raw_text AS "rawText", f.rating, f.end_user_id AS "endUserId",
              f.end_user_plan AS "endUserPlan", f.pii_redacted AS "piiRedacted",
              f.category, f.urgency, f.sentiment_score AS "sentimentScore",
              f.summary, f.tags, f.context_json AS "context",
              f.breadcrumbs_json AS "breadcrumbs", f.app_version AS "appVersion",
              f.status, f.created_at AS "createdAt"
       FROM feedbacks f
       LEFT JOIN feedback_clusters fc ON fc.id = f.cluster_id
       WHERE ${where.join(' AND ')}
       ORDER BY f.created_at DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );

    return c.json({ mode: 'chronological', feedbacks: res.rows });
  });

  // GET /v1/projects/:id/feedbacks/export?format=csv|json
  app.get('/projects/:id/feedbacks/export', async (c) => {
    const projectId = c.req.param('id');
    if (!UUID_RE.test(projectId)) return c.json({ error: 'Invalid project id' }, 400);
    const guard = await assertProjectRole(pool, c, projectId, 'viewer');
    if (!guard.ok) return guard.response;

    const format = (c.req.query('format') || 'csv').toLowerCase();
    const res = await pool.query(
      `SELECT f.id, f.created_at AS "createdAt", f.category, f.urgency,
              f.sentiment_score AS "sentimentScore", f.end_user_plan AS "endUserPlan",
              f.app_version AS "appVersion", f.pii_redacted AS "piiRedacted",
              fc.title AS "clusterTitle", f.raw_text AS "rawText"
       FROM feedbacks f
       LEFT JOIN feedback_clusters fc ON fc.id = f.cluster_id
       WHERE f.project_id = $1
       ORDER BY f.created_at DESC
       LIMIT 1000`,
      [projectId],
    );

    if (format === 'json') {
      c.header('Content-Disposition', 'attachment; filename="pulsebox-feedbacks.json"');
      return c.json({ exportedAt: new Date().toISOString(), count: res.rows.length, feedbacks: res.rows });
    }

    const headers = [
      'id',
      'createdAt',
      'category',
      'urgency',
      'sentimentScore',
      'endUserPlan',
      'appVersion',
      'piiRedacted',
      'clusterTitle',
      'rawText',
    ];
    const lines = [
      headers.join(','),
      ...res.rows.map((r) => headers.map((h) => csvEscape(r[h])).join(',')),
    ];
    c.header('Content-Type', 'text/csv; charset=utf-8');
    c.header('Content-Disposition', 'attachment; filename="pulsebox-feedbacks.csv"');
    return c.body(lines.join('\n'));
  });

  // GET /v1/feedbacks/:id
  app.get('/feedbacks/:id', async (c) => {
    const id = c.req.param('id');
    if (!UUID_RE.test(id)) return c.json({ error: 'Invalid feedback id' }, 400);

    const res = await pool.query<{ projectId: string } & Record<string, unknown>>(
      `SELECT f.id, f.project_id AS "projectId", f.cluster_id AS "clusterId",
              fc.title AS "clusterTitle", f.raw_text AS "rawText",
              f.rating, f.email, f.end_user_id AS "endUserId", f.end_user_plan AS "endUserPlan",
              f.pii_redacted AS "piiRedacted", f.category, f.urgency,
              f.sentiment_score AS "sentimentScore", f.summary, f.tags,
              f.context_json AS "context", f.breadcrumbs_json AS "breadcrumbs",
              f.app_version AS "appVersion", f.status, f.ai_provider AS "aiProvider",
              f.error_message AS "errorMessage", f.retry_count AS "retryCount",
              f.created_at AS "createdAt", f.processed_at AS "processedAt"
       FROM feedbacks f
       LEFT JOIN feedback_clusters fc ON fc.id = f.cluster_id
       WHERE f.id = $1`,
      [id],
    );
    const fb = res.rows[0];
    if (!fb) return c.json({ error: 'Feedback not found' }, 404);

    const guard = await assertProjectRole(pool, c, fb.projectId, 'viewer');
    if (!guard.ok) return guard.response;

    return c.json({ feedback: fb });
  });

  // POST /v1/feedbacks/:id/reassign -> Move feedback to targetClusterId OR split into brand new cluster!
  app.post('/feedbacks/:id/reassign', async (c) => {
    const id = c.req.param('id');
    if (!UUID_RE.test(id)) return c.json({ error: 'Invalid feedback id' }, 400);

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON payload' }, 400);
    }
    const parsed = ReassignFeedbackSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400);
    }

    const fbLookup = await pool.query<{
      id: string;
      project_id: string;
      cluster_id: string | null;
      category: string | null;
      summary: string | null;
      raw_text: string;
      embedding: string | null;
      sentiment_score: number | null;
      tags: string[];
    }>(
      `SELECT id, project_id, cluster_id, category, summary, raw_text,
              embedding::text AS embedding, sentiment_score, tags
       FROM feedbacks WHERE id = $1`,
      [id],
    );
    const fb = fbLookup.rows[0];
    if (!fb) return c.json({ error: 'Feedback not found' }, 404);

    const guard = await assertProjectRole(pool, c, fb.project_id, 'member');
    if (!guard.ok) return guard.response;

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const oldClusterId = fb.cluster_id;
      let nextClusterId = parsed.data.targetClusterId ?? null;
      let createdNewCluster = false;

      if (nextClusterId) {
        const tgt = await client.query<{ id: string; project_id: string }>(
          `SELECT id, project_id FROM feedback_clusters WHERE id = $1 FOR UPDATE`,
          [nextClusterId],
        );
        if (!tgt.rows[0] || tgt.rows[0].project_id !== fb.project_id) {
          await client.query('ROLLBACK');
          return c.json({ error: 'Target cluster not found in project' }, 404);
        }
      } else {
        // Split into a brand-new cluster!
        const vec = fb.embedding || formatPgVector(localEmbedText(fb.raw_text));
        const title = parsed.data.newClusterTitle || (fb.summary || fb.raw_text).slice(0, 120);
        const ins = await client.query<{ id: string }>(
          `INSERT INTO feedback_clusters (project_id, title, summary, category, status, centroid, feedback_count, avg_sentiment, impact_score, tags)
           VALUES ($1, $2, $3, $4, 'open', $5::vector, 1, $6, 40, $7::jsonb)
           RETURNING id`,
          [
            fb.project_id,
            title,
            fb.summary || fb.raw_text.slice(0, 200),
            fb.category || 'bug',
            vec,
            fb.sentiment_score ?? 0,
            JSON.stringify(fb.tags || []),
          ],
        );
        nextClusterId = ins.rows[0]!.id;
        createdNewCluster = true;
      }

      if (oldClusterId && oldClusterId !== nextClusterId) {
        await client.query(`SELECT id FROM feedback_clusters WHERE id = $1 FOR UPDATE`, [
          oldClusterId,
        ]);
      }

      await client.query(`UPDATE feedbacks SET cluster_id = $1 WHERE id = $2`, [
        nextClusterId,
        id,
      ]);

      const nextStats = await recomputeClusterFromFeedbacks(client, nextClusterId);
      const oldStats =
        oldClusterId && oldClusterId !== nextClusterId
          ? await recomputeClusterFromFeedbacks(client, oldClusterId)
          : null;

      await client.query('COMMIT');

      const user = c.get('user');
      await writeAuditLog(pool, {
        projectId: fb.project_id,
        userId: user.id,
        actorEmail: user.email,
        action: createdNewCluster ? 'cluster.split_feedback' : 'cluster.reassigned_feedback',
        targetType: 'feedback',
        targetId: id,
        metadata: { oldClusterId, nextClusterId, oldClusterDeleted: oldStats?.deleted ?? false },
      });

      await publishProjectEvent(redis, {
        type: 'cluster.updated',
        projectId: fb.project_id,
        timestamp: new Date().toISOString(),
        data: { feedbackId: id, oldClusterId, nextClusterId, createdNewCluster },
      });

      return c.json({
        feedbackId: id,
        oldClusterId,
        oldClusterDeleted: oldStats?.deleted ?? false,
        nextClusterId,
        createdNewCluster,
        nextClusterFeedbackCount: nextStats.feedbackCount,
      });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  });

  // POST /v1/feedbacks/:id/retry -> recover failed feedback from DLQ
  app.post('/feedbacks/:id/retry', async (c) => {
    const id = c.req.param('id');
    if (!UUID_RE.test(id)) return c.json({ error: 'Invalid feedback id' }, 400);

    const fbRes = await pool.query<{ id: string; project_id: string; status: string }>(
      `SELECT id, project_id, status FROM feedbacks WHERE id = $1`,
      [id],
    );
    const fb = fbRes.rows[0];
    if (!fb) return c.json({ error: 'Feedback not found' }, 404);

    const guard = await assertProjectRole(pool, c, fb.project_id, 'admin');
    if (!guard.ok) return guard.response;

    await pool.query(
      `UPDATE feedbacks
       SET status = 'pending', error_message = NULL, retry_count = retry_count + 1
       WHERE id = $1`,
      [id],
    );

    await feedbackQueue.add(
      'analyze-feedback',
      { feedbackId: fb.id, projectId: fb.project_id },
      { jobId: `fb_retry_${fb.id}_${Date.now()}` },
    );

    const user = c.get('user');
    await writeAuditLog(pool, {
      projectId: fb.project_id,
      userId: user.id,
      actorEmail: user.email,
      action: 'feedback.dlq_retried',
      targetType: 'feedback',
      targetId: fb.id,
    });

    return c.json({ feedbackId: fb.id, status: 'queued' }, 202);
  });

  return app;
}
