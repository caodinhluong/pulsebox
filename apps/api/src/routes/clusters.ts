import { Hono } from 'hono';
import type pg from 'pg';
import type { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import {
  CreateCommentSchema,
  MergeClustersSchema,
  UpdateClusterStatusSchema,
  computeImpactScore,
  formatPgVector,
  l2Normalize,
  parsePgVector,
  type ReclusterJobData,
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

export function createClustersRouter(
  pool: pg.Pool,
  config: ApiConfig,
  reclusterQueue: Queue<ReclusterJobData>,
  redis?: Redis,
) {
  const app = new Hono<AuthEnv>();
  app.use('*', requireAuth(config.jwtSecret));

  // GET /v1/projects/:id/clusters
  app.get('/projects/:id/clusters', async (c) => {
    const projectId = c.req.param('id');
    if (!UUID_RE.test(projectId)) return c.json({ error: 'Invalid project id' }, 400);
    const guard = await assertProjectRole(pool, c, projectId, 'viewer');
    if (!guard.ok) return guard.response;

    const status = c.req.query('status');
    const category = c.req.query('category');
    const sort = c.req.query('sort') || 'impact';

    const params: unknown[] = [projectId];
    const where: string[] = ['fc.project_id = $1'];

    if (status && status !== 'all') {
      params.push(status);
      where.push(`fc.status = $${params.length}`);
    }
    if (category && category !== 'all') {
      params.push(category);
      where.push(`fc.category = $${params.length}`);
    }

    const orderBy =
      sort === 'recent'
        ? 'fc.last_seen_at DESC'
        : sort === 'count'
          ? 'fc.feedback_count DESC, fc.impact_score DESC'
          : sort === 'upvotes'
            ? 'fc.upvote_count DESC, fc.impact_score DESC'
            : 'fc.impact_score DESC, fc.last_seen_at DESC';

    const res = await pool.query(
      `SELECT fc.id, fc.project_id AS "projectId", fc.title, fc.summary,
              fc.category, fc.status, fc.feedback_count AS "feedbackCount",
              fc.unique_users_count AS "uniqueUsersCount",
              fc.enterprise_count AS "enterpriseCount",
              fc.avg_sentiment AS "avgSentiment", fc.impact_score AS "impactScore",
              fc.tags, fc.assignee_id AS "assigneeId", u.name AS "assigneeName",
              fc.public_visible AS "publicVisible", fc.upvote_count AS "upvoteCount",
              fc.first_seen_at AS "firstSeenAt", fc.last_seen_at AS "lastSeenAt",
              (SELECT COUNT(*)::int FROM feedbacks f
               WHERE f.cluster_id = fc.id AND f.created_at >= NOW() - INTERVAL '24 hours') AS "recent24hCount",
              (SELECT COUNT(*)::int FROM feedbacks f
               WHERE f.cluster_id = fc.id AND jsonb_array_length(COALESCE(f.context_json->'consoleErrors', '[]'::jsonb)) > 0) AS "withErrorsCount",
              (SELECT COUNT(*)::int FROM spike_alerts sa
               WHERE sa.cluster_id = fc.id AND sa.acknowledged = FALSE) AS "activeSpikeCount",
              (SELECT COUNT(*)::int FROM cluster_comments cc
               WHERE cc.cluster_id = fc.id) AS "commentsCount"
       FROM feedback_clusters fc
       LEFT JOIN users u ON u.id = fc.assignee_id
       WHERE ${where.join(' AND ')}
       ORDER BY ${orderBy}`,
      params,
    );

    return c.json({ clusters: res.rows });
  });

  // POST /v1/projects/:id/recluster -> enqueue background re-clustering job
  app.post('/projects/:id/recluster', async (c) => {
    const projectId = c.req.param('id');
    if (!UUID_RE.test(projectId)) return c.json({ error: 'Invalid project id' }, 400);
    const guard = await assertProjectRole(pool, c, projectId, 'admin');
    if (!guard.ok) return guard.response;

    let similarityThreshold: number | undefined;
    try {
      const body = (await c.req.json()) as { similarityThreshold?: number };
      if (typeof body.similarityThreshold === 'number' && body.similarityThreshold >= 0.3 && body.similarityThreshold <= 0.95) {
        similarityThreshold = body.similarityThreshold;
      }
    } catch {
      // optional body
    }

    const job = await reclusterQueue.add('recluster-project', {
      projectId,
      similarityThreshold,
    });

    const user = c.get('user');
    await writeAuditLog(pool, {
      projectId,
      userId: user.id,
      actorEmail: user.email,
      action: 'project.recluster_requested',
      targetType: 'project',
      targetId: projectId,
      metadata: { jobId: job.id, similarityThreshold },
    });

    return c.json({ jobId: job.id, status: 'queued' }, 202);
  });

  // GET /v1/clusters/:id
  app.get('/clusters/:id', async (c) => {
    const id = c.req.param('id');
    if (!UUID_RE.test(id)) return c.json({ error: 'Invalid cluster id' }, 400);

    const clusterRes = await pool.query<{ projectId: string } & Record<string, unknown>>(
      `SELECT fc.id, fc.project_id AS "projectId", fc.title, fc.summary, fc.category, fc.status,
              fc.feedback_count AS "feedbackCount", fc.unique_users_count AS "uniqueUsersCount",
              fc.enterprise_count AS "enterpriseCount",
              fc.avg_sentiment AS "avgSentiment", fc.impact_score AS "impactScore", fc.tags,
              fc.assignee_id AS "assigneeId", u.name AS "assigneeName",
              fc.public_visible AS "publicVisible", fc.upvote_count AS "upvoteCount",
              fc.first_seen_at AS "firstSeenAt", fc.last_seen_at AS "lastSeenAt"
       FROM feedback_clusters fc
       LEFT JOIN users u ON u.id = fc.assignee_id
       WHERE fc.id = $1`,
      [id],
    );
    const cluster = clusterRes.rows[0];
    if (!cluster) return c.json({ error: 'Cluster not found' }, 404);

    const guard = await assertProjectRole(pool, c, cluster.projectId, 'viewer');
    if (!guard.ok) return guard.response;

    const [fbRes, commentsRes] = await Promise.all([
      pool.query(
        `SELECT id, raw_text AS "rawText", rating, email, end_user_id AS "endUserId",
                end_user_plan AS "endUserPlan", pii_redacted AS "piiRedacted",
                category, urgency, sentiment_score AS "sentimentScore", summary, tags,
                context_json AS "context", breadcrumbs_json AS "breadcrumbs",
                app_version AS "appVersion", status, ai_provider AS "aiProvider",
                created_at AS "createdAt", processed_at AS "processedAt"
         FROM feedbacks
         WHERE cluster_id = $1
         ORDER BY created_at DESC`,
        [id],
      ),
      pool.query(
        `SELECT id, user_id AS "userId", author_name AS "authorName", body, created_at AS "createdAt"
         FROM cluster_comments
         WHERE cluster_id = $1
         ORDER BY created_at ASC`,
        [id],
      ),
    ]);

    return c.json({ cluster, feedbacks: fbRes.rows, comments: commentsRes.rows });
  });

  // PATCH /v1/clusters/:id -> status, title, assigneeId, publicVisible
  app.patch('/clusters/:id', async (c) => {
    const id = c.req.param('id');
    if (!UUID_RE.test(id)) return c.json({ error: 'Invalid cluster id' }, 400);

    const ownerLookup = await pool.query<{ project_id: string }>(
      `SELECT project_id FROM feedback_clusters WHERE id = $1`,
      [id],
    );
    const existing = ownerLookup.rows[0];
    if (!existing) return c.json({ error: 'Cluster not found' }, 404);

    const guard = await assertProjectRole(pool, c, existing.project_id, 'member');
    if (!guard.ok) return guard.response;

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON payload' }, 400);
    }

    const parsed = UpdateClusterStatusSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400);
    }

    const d = parsed.data;
    const res = await pool.query(
      `UPDATE feedback_clusters
       SET status = COALESCE($1, status),
           title = COALESCE($2, title),
           assignee_id = CASE WHEN $3::boolean THEN $4::uuid ELSE assignee_id END,
           public_visible = COALESCE($5, public_visible),
           updated_at = NOW()
       WHERE id = $6
       RETURNING id, project_id AS "projectId", title, summary, category, status,
                 feedback_count AS "feedbackCount", unique_users_count AS "uniqueUsersCount",
                 enterprise_count AS "enterpriseCount", avg_sentiment AS "avgSentiment",
                 impact_score AS "impactScore", tags, assignee_id AS "assigneeId",
                 public_visible AS "publicVisible", upvote_count AS "upvoteCount"`,
      [
        d.status ?? null,
        d.title ?? null,
        d.assigneeId !== undefined,
        d.assigneeId ?? null,
        d.publicVisible ?? null,
        id,
      ],
    );

    const user = c.get('user');
    await writeAuditLog(pool, {
      projectId: existing.project_id,
      userId: user.id,
      actorEmail: user.email,
      action: 'cluster.updated',
      targetType: 'cluster',
      targetId: id,
      metadata: d as Record<string, unknown>,
    });

    await publishProjectEvent(redis, {
      type: 'cluster.updated',
      projectId: existing.project_id,
      timestamp: new Date().toISOString(),
      data: { clusterId: id, ...d },
    });

    return c.json({ cluster: res.rows[0] });
  });

  // POST /v1/clusters/:id/comments -> add internal triage comment
  app.post('/clusters/:id/comments', async (c) => {
    const id = c.req.param('id');
    if (!UUID_RE.test(id)) return c.json({ error: 'Invalid cluster id' }, 400);

    const lookup = await pool.query<{ project_id: string }>(
      `SELECT project_id FROM feedback_clusters WHERE id = $1`,
      [id],
    );
    if (!lookup.rows[0]) return c.json({ error: 'Cluster not found' }, 404);

    const guard = await assertProjectRole(pool, c, lookup.rows[0].project_id, 'member');
    if (!guard.ok) return guard.response;

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON payload' }, 400);
    }
    const parsed = CreateCommentSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400);
    }

    const user = c.get('user');
    const res = await pool.query(
      `INSERT INTO cluster_comments (cluster_id, user_id, author_name, body)
       VALUES ($1, $2, $3, $4)
       RETURNING id, cluster_id AS "clusterId", user_id AS "userId", author_name AS "authorName", body, created_at AS "createdAt"`,
      [id, user.id, user.name, parsed.data.body],
    );

    return c.json({ comment: res.rows[0] }, 201);
  });

  // POST /v1/clusters/:id/merge -> atomically merge source cluster into targetClusterId
  app.post('/clusters/:id/merge', async (c) => {
    const sourceId = c.req.param('id');
    if (!UUID_RE.test(sourceId)) return c.json({ error: 'Invalid source cluster id' }, 400);

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON payload' }, 400);
    }
    const parsed = MergeClustersSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400);
    }

    const targetId = parsed.data.targetClusterId;
    if (sourceId === targetId) {
      return c.json({ error: 'Cannot merge a cluster into itself' }, 400);
    }

    const preCheck = await pool.query<{ project_id: string }>(
      `SELECT project_id FROM feedback_clusters WHERE id = $1`,
      [sourceId],
    );
    if (!preCheck.rows[0]) return c.json({ error: 'Source cluster not found' }, 404);
    const guard = await assertProjectRole(pool, c, preCheck.rows[0].project_id, 'member');
    if (!guard.ok) return guard.response;

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const rows = await client.query<{
        id: string;
        project_id: string;
        centroid: string;
        feedback_count: number;
        upvote_count: number;
        tags: string[];
      }>(
        `SELECT id, project_id, centroid::text AS centroid, feedback_count, upvote_count, tags
         FROM feedback_clusters
         WHERE id IN ($1, $2)
         ORDER BY id ASC
         FOR UPDATE`,
        [sourceId, targetId],
      );

      const source = rows.rows.find((r) => r.id === sourceId);
      const target = rows.rows.find((r) => r.id === targetId);
      if (!source || !target) {
        await client.query('ROLLBACK');
        return c.json({ error: 'Source or target cluster not found' }, 404);
      }
      if (source.project_id !== target.project_id) {
        await client.query('ROLLBACK');
        return c.json({ error: 'Clusters must belong to the same project' }, 400);
      }

      const srcVec = parsePgVector(source.centroid);
      const tgtVec = parsePgVector(target.centroid);
      const total = Math.max(1, source.feedback_count + target.feedback_count);
      const mergedCentroid = l2Normalize(
        tgtVec.map(
          (v, idx) =>
            (v * target.feedback_count + (srcVec[idx] ?? 0) * source.feedback_count) / total,
        ),
      );

      await client.query(`UPDATE feedbacks SET cluster_id = $1 WHERE cluster_id = $2`, [
        targetId,
        sourceId,
      ]);
      await client.query(`UPDATE spike_alerts SET cluster_id = $1 WHERE cluster_id = $2`, [
        targetId,
        sourceId,
      ]);
      await client.query(`UPDATE cluster_comments SET cluster_id = $1 WHERE cluster_id = $2`, [
        targetId,
        sourceId,
      ]);

      const statsRes = await client.query<{
        cnt: number;
        unique_users: number;
        ent_cnt: number;
        pro_cnt: number;
        avg_sent: number;
        recent_24h: number;
        with_errors: number;
        min_at: string;
        max_at: string;
        urgencies: Record<string, number>;
      }>(
        `SELECT COUNT(*)::int AS cnt,
                COUNT(DISTINCT COALESCE(end_user_id, email, id::text))::int AS unique_users,
                COUNT(*) FILTER (WHERE end_user_plan = 'enterprise')::int AS ent_cnt,
                COUNT(*) FILTER (WHERE end_user_plan = 'pro')::int AS pro_cnt,
                COALESCE(AVG(sentiment_score), 0)::real AS avg_sent,
                COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '24 hours')::int AS recent_24h,
                COUNT(*) FILTER (WHERE jsonb_array_length(COALESCE(context_json->'consoleErrors', '[]'::jsonb)) > 0)::int AS with_errors,
                MIN(created_at) AS min_at,
                MAX(created_at) AS max_at,
                jsonb_build_object(
                  'critical', COUNT(*) FILTER (WHERE urgency = 'critical'),
                  'high', COUNT(*) FILTER (WHERE urgency = 'high'),
                  'medium', COUNT(*) FILTER (WHERE urgency = 'medium'),
                  'low', COUNT(*) FILTER (WHERE urgency = 'low')
                ) AS urgencies
         FROM feedbacks
         WHERE cluster_id = $1`,
        [targetId],
      );

      const st = statsRes.rows[0]!;
      const impactScore = computeImpactScore({
        count: st.cnt,
        uniqueUsersCount: st.unique_users,
        enterpriseCount: st.ent_cnt,
        proCount: st.pro_cnt,
        avgSentiment: st.avg_sent,
        urgencyCounts: st.urgencies as Partial<Record<UrgencyLevel, number>>,
        recent24hCount: st.recent_24h,
        withConsoleErrorsCount: st.with_errors,
      });

      const mergedTags = Array.from(
        new Set([...(target.tags || []), ...(source.tags || [])]),
      ).slice(0, 6);

      const updated = await client.query(
        `UPDATE feedback_clusters
         SET centroid = $1::vector,
             feedback_count = $2,
             unique_users_count = $3,
             enterprise_count = $4,
             avg_sentiment = $5,
             impact_score = $6,
             upvote_count = upvote_count + $7,
             tags = $8::jsonb,
             first_seen_at = COALESCE($9, first_seen_at),
             last_seen_at = COALESCE($10, last_seen_at),
             updated_at = NOW()
         WHERE id = $11
         RETURNING id, project_id AS "projectId", title, summary, category, status,
                   feedback_count AS "feedbackCount", unique_users_count AS "uniqueUsersCount",
                   enterprise_count AS "enterpriseCount", avg_sentiment AS "avgSentiment",
                   impact_score AS "impactScore", tags`,
        [
          formatPgVector(mergedCentroid),
          st.cnt,
          st.unique_users,
          st.ent_cnt,
          Math.round(st.avg_sent * 100) / 100,
          impactScore,
          source.upvote_count,
          JSON.stringify(mergedTags),
          st.min_at,
          st.max_at,
          targetId,
        ],
      );

      await client.query(`DELETE FROM feedback_clusters WHERE id = $1`, [sourceId]);
      await client.query('COMMIT');

      const user = c.get('user');
      await writeAuditLog(pool, {
        projectId: source.project_id,
        userId: user.id,
        actorEmail: user.email,
        action: 'cluster.merged',
        targetType: 'cluster',
        targetId,
        metadata: { sourceClusterId: sourceId, totalFeedbacks: st.cnt },
      });

      await publishProjectEvent(redis, {
        type: 'cluster.updated',
        projectId: source.project_id,
        timestamp: new Date().toISOString(),
        data: { mergedInto: targetId, deletedClusterId: sourceId },
      });

      return c.json({ mergedInto: updated.rows[0], deletedClusterId: sourceId });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  });

  return app;
}
