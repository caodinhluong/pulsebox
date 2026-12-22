import { Hono } from 'hono';
import type pg from 'pg';
import {
  MergeClustersSchema,
  UpdateClusterStatusSchema,
  computeImpactScore,
  formatPgVector,
  l2Normalize,
  parsePgVector,
  type UrgencyLevel,
} from '@pulsebox/shared';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createClustersRouter(pool: pg.Pool) {
  const app = new Hono();

  // GET /v1/projects/:id/clusters
  app.get('/projects/:id/clusters', async (c) => {
    const projectId = c.req.param('id');
    if (!UUID_RE.test(projectId)) return c.json({ error: 'Invalid project id' }, 400);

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
          : 'fc.impact_score DESC, fc.last_seen_at DESC';

    const res = await pool.query(
      `SELECT fc.id, fc.project_id AS "projectId", fc.title, fc.summary,
              fc.category, fc.status, fc.feedback_count AS "feedbackCount",
              fc.avg_sentiment AS "avgSentiment", fc.impact_score AS "impactScore",
              fc.tags, fc.first_seen_at AS "firstSeenAt", fc.last_seen_at AS "lastSeenAt",
              (SELECT COUNT(*)::int FROM feedbacks f
               WHERE f.cluster_id = fc.id AND f.created_at >= NOW() - INTERVAL '24 hours') AS "recent24hCount",
              (SELECT COUNT(*)::int FROM feedbacks f
               WHERE f.cluster_id = fc.id AND jsonb_array_length(COALESCE(f.context_json->'consoleErrors', '[]'::jsonb)) > 0) AS "withErrorsCount",
              (SELECT COUNT(*)::int FROM spike_alerts sa
               WHERE sa.cluster_id = fc.id AND sa.acknowledged = FALSE) AS "activeSpikeCount"
       FROM feedback_clusters fc
       WHERE ${where.join(' AND ')}
       ORDER BY ${orderBy}`,
      params,
    );

    return c.json({ clusters: res.rows });
  });

  // GET /v1/clusters/:id
  app.get('/clusters/:id', async (c) => {
    const id = c.req.param('id');
    if (!UUID_RE.test(id)) return c.json({ error: 'Invalid cluster id' }, 400);

    const clusterRes = await pool.query(
      `SELECT id, project_id AS "projectId", title, summary, category, status,
              feedback_count AS "feedbackCount", avg_sentiment AS "avgSentiment",
              impact_score AS "impactScore", tags,
              first_seen_at AS "firstSeenAt", last_seen_at AS "lastSeenAt"
       FROM feedback_clusters
       WHERE id = $1`,
      [id],
    );
    const cluster = clusterRes.rows[0];
    if (!cluster) return c.json({ error: 'Cluster not found' }, 404);

    const fbRes = await pool.query(
      `SELECT id, raw_text AS "rawText", rating, email, category, urgency,
              sentiment_score AS "sentimentScore", summary, tags,
              context_json AS "context", app_version AS "appVersion",
              status, ai_provider AS "aiProvider",
              created_at AS "createdAt", processed_at AS "processedAt"
       FROM feedbacks
       WHERE cluster_id = $1
       ORDER BY created_at DESC`,
      [id],
    );

    return c.json({ cluster, feedbacks: fbRes.rows });
  });

  // PATCH /v1/clusters/:id
  app.patch('/clusters/:id', async (c) => {
    const id = c.req.param('id');
    if (!UUID_RE.test(id)) return c.json({ error: 'Invalid cluster id' }, 400);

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

    const res = await pool.query(
      `UPDATE feedback_clusters
       SET status = $1,
           title = COALESCE($2, title),
           updated_at = NOW()
       WHERE id = $3
       RETURNING id, project_id AS "projectId", title, summary, category, status,
                 feedback_count AS "feedbackCount", avg_sentiment AS "avgSentiment",
                 impact_score AS "impactScore", tags,
                 first_seen_at AS "firstSeenAt", last_seen_at AS "lastSeenAt"`,
      [parsed.data.status, parsed.data.title ?? null, id],
    );
    if (!res.rows[0]) return c.json({ error: 'Cluster not found' }, 404);

    return c.json({ cluster: res.rows[0] });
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

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const rows = await client.query<{
        id: string;
        project_id: string;
        centroid: string;
        feedback_count: number;
        tags: string[];
      }>(
        `SELECT id, project_id, centroid::text AS centroid, feedback_count, tags
         FROM feedback_clusters
         WHERE id IN ($1, $2)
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

      // Weighted centroid merge
      const srcVec = parsePgVector(source.centroid);
      const tgtVec = parsePgVector(target.centroid);
      const total = Math.max(1, source.feedback_count + target.feedback_count);
      const mergedCentroid = l2Normalize(
        tgtVec.map(
          (v, idx) =>
            (v * target.feedback_count + (srcVec[idx] ?? 0) * source.feedback_count) / total,
        ),
      );

      // Re-assign feedbacks & alerts
      await client.query(`UPDATE feedbacks SET cluster_id = $1 WHERE cluster_id = $2`, [
        targetId,
        sourceId,
      ]);
      await client.query(`UPDATE spike_alerts SET cluster_id = $1 WHERE cluster_id = $2`, [
        targetId,
        sourceId,
      ]);

      // Recompute aggregate metrics from moved feedbacks
      const statsRes = await client.query<{
        cnt: number;
        avg_sent: number;
        recent_24h: number;
        with_errors: number;
        min_at: string;
        max_at: string;
        urgencies: Record<string, number>;
      }>(
        `SELECT COUNT(*)::int AS cnt,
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
             avg_sentiment = $3,
             impact_score = $4,
             tags = $5::jsonb,
             first_seen_at = COALESCE($6, first_seen_at),
             last_seen_at = COALESCE($7, last_seen_at),
             updated_at = NOW()
         WHERE id = $8
         RETURNING id, project_id AS "projectId", title, summary, category, status,
                   feedback_count AS "feedbackCount", avg_sentiment AS "avgSentiment",
                   impact_score AS "impactScore", tags`,
        [
          formatPgVector(mergedCentroid),
          st.cnt,
          Math.round(st.avg_sent * 100) / 100,
          impactScore,
          JSON.stringify(mergedTags),
          st.min_at,
          st.max_at,
          targetId,
        ],
      );

      await client.query(`DELETE FROM feedback_clusters WHERE id = $1`, [sourceId]);
      await client.query('COMMIT');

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
