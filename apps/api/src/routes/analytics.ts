import { Hono } from 'hono';
import type pg from 'pg';
import type { ApiConfig } from '../config.js';
import {
  assertProjectRole,
  requireAuth,
  writeAuditLog,
  type AuthEnv,
} from '../lib/auth.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createAnalyticsRouter(pool: pg.Pool, config: ApiConfig) {
  const app = new Hono<AuthEnv>();
  app.use('*', requireAuth(config.jwtSecret));

  app.get('/projects/:id/analytics', async (c) => {
    const projectId = c.req.param('id');
    if (!UUID_RE.test(projectId)) return c.json({ error: 'Invalid project id' }, 400);
    const guard = await assertProjectRole(pool, c, projectId, 'viewer');
    if (!guard.ok) return guard.response;

    const [kpiRes, timelineRes, catRes, alertsRes, releasesRes] = await Promise.all([
      pool.query(
        `SELECT
           (SELECT COUNT(*)::int FROM feedbacks WHERE project_id = $1) AS "totalFeedbacks",
           (SELECT COUNT(*)::int FROM feedbacks WHERE project_id = $1 AND status = 'pending') AS "pendingCount",
           (SELECT COUNT(*)::int FROM feedbacks WHERE project_id = $1 AND status = 'failed') AS "failedCount",
           (SELECT COUNT(*)::int FROM feedbacks WHERE project_id = $1 AND pii_redacted = TRUE) AS "piiRedactedCount",
           (SELECT COUNT(*)::int FROM feedbacks WHERE project_id = $1 AND created_at >= NOW() - INTERVAL '24 hours') AS "last24hCount",
           (SELECT COUNT(*)::int FROM feedback_clusters WHERE project_id = $1 AND status IN ('open', 'investigating')) AS "openClusters",
           (SELECT COALESCE(ROUND(AVG(sentiment_score)::numeric, 2), 0)::real FROM feedbacks WHERE project_id = $1 AND sentiment_score IS NOT NULL) AS "avgSentiment",
           (SELECT COUNT(*)::int FROM spike_alerts WHERE project_id = $1 AND acknowledged = FALSE) AS "activeSpikes",
           (SELECT COUNT(*)::int FROM feedbacks WHERE project_id = $1 AND jsonb_array_length(COALESCE(context_json->'consoleErrors', '[]'::jsonb)) > 0) AS "withRuntimeErrors"`,
        [projectId],
      ),
      pool.query(
        `WITH days AS (
           SELECT generate_series(
             date_trunc('day', NOW() - INTERVAL '13 days'),
             date_trunc('day', NOW()),
             INTERVAL '1 day'
           ) AS day
         )
         SELECT to_char(d.day, 'YYYY-MM-DD') AS date,
                COUNT(f.id)::int AS count,
                COUNT(f.id) FILTER (WHERE f.category = 'bug')::int AS "bugCount",
                COALESCE(ROUND(AVG(f.sentiment_score)::numeric, 2), 0)::real AS "avgSentiment"
         FROM days d
         LEFT JOIN feedbacks f
           ON f.project_id = $1
          AND date_trunc('day', f.created_at) = d.day
         GROUP BY d.day
         ORDER BY d.day ASC`,
        [projectId],
      ),
      pool.query(
        `SELECT COALESCE(category, 'pending') AS category,
                COUNT(*)::int AS count,
                COALESCE(ROUND(AVG(sentiment_score)::numeric, 2), 0)::real AS "avgSentiment"
         FROM feedbacks
         WHERE project_id = $1
         GROUP BY COALESCE(category, 'pending')
         ORDER BY count DESC`,
        [projectId],
      ),
      pool.query(
        `SELECT sa.id, sa.cluster_id AS "clusterId", sa.release_id AS "releaseId",
                r.version AS "releaseVersion", sa.title, sa.category,
                sa.baseline_mean AS "baselineMean", sa.current_count AS "currentCount",
                sa.z_score AS "zScore", sa.ratio, sa.acknowledged,
                sa.webhook_delivered AS "webhookDelivered",
                sa.triggered_at AS "triggeredAt"
         FROM spike_alerts sa
         LEFT JOIN releases r ON r.id = sa.release_id
         WHERE sa.project_id = $1
         ORDER BY sa.acknowledged ASC, sa.triggered_at DESC
         LIMIT 20`,
        [projectId],
      ),
      pool.query(
        `SELECT id, version, notes, to_char(released_at, 'YYYY-MM-DD') AS date,
                released_at AS "releasedAt"
         FROM releases
         WHERE project_id = $1
         ORDER BY released_at ASC`,
        [projectId],
      ),
    ]);

    return c.json({
      kpi: kpiRes.rows[0],
      timeline: timelineRes.rows,
      categories: catRes.rows,
      alerts: alertsRes.rows,
      releases: releasesRes.rows,
    });
  });

  app.post('/alerts/:id/acknowledge', async (c) => {
    const id = c.req.param('id');
    if (!UUID_RE.test(id)) return c.json({ error: 'Invalid alert id' }, 400);

    const lookup = await pool.query<{ project_id: string }>(
      `SELECT project_id FROM spike_alerts WHERE id = $1`,
      [id],
    );
    if (!lookup.rows[0]) return c.json({ error: 'Alert not found' }, 404);

    const guard = await assertProjectRole(pool, c, lookup.rows[0].project_id, 'member');
    if (!guard.ok) return guard.response;

    const res = await pool.query(
      `UPDATE spike_alerts SET acknowledged = TRUE WHERE id = $1
       RETURNING id, acknowledged`,
      [id],
    );

    const user = c.get('user');
    await writeAuditLog(pool, {
      projectId: lookup.rows[0].project_id,
      userId: user.id,
      actorEmail: user.email,
      action: 'alert.acknowledged',
      targetType: 'spike_alert',
      targetId: id,
    });

    return c.json({ alert: res.rows[0] });
  });

  return app;
}
