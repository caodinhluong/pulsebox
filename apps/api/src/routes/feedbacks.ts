import { Hono } from 'hono';
import type pg from 'pg';
import { formatPgVector, localEmbedText } from '@pulsebox/shared';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createFeedbacksRouter(pool: pg.Pool) {
  const app = new Hono();

  // GET /v1/projects/:id/feedbacks?q=...&category=...&urgency=...&limit=30
  app.get('/projects/:id/feedbacks', async (c) => {
    const projectId = c.req.param('id');
    if (!UUID_RE.test(projectId)) return c.json({ error: 'Invalid project id' }, 400);

    const q = (c.req.query('q') || '').trim();
    const category = c.req.query('category');
    const urgency = c.req.query('urgency');
    const limit = Math.min(100, Math.max(1, Number(c.req.query('limit') || 30)));

    if (q.length >= 2) {
      // Real pgvector semantic similarity search using <=> cosine distance
      const queryVec = formatPgVector(localEmbedText(q));
      const params: unknown[] = [projectId, queryVec];
      const where: string[] = ['f.project_id = $1', 'f.embedding IS NOT NULL'];

      if (category && category !== 'all') {
        params.push(category);
        where.push(`f.category = $${params.length}`);
      }
      if (urgency && urgency !== 'all') {
        params.push(urgency);
        where.push(`f.urgency = $${params.length}`);
      }
      params.push(limit);

      const res = await pool.query(
        `SELECT f.id, f.cluster_id AS "clusterId", fc.title AS "clusterTitle",
                f.raw_text AS "rawText", f.rating, f.category, f.urgency,
                f.sentiment_score AS "sentimentScore", f.summary, f.tags,
                f.context_json AS "context", f.app_version AS "appVersion",
                f.status, f.created_at AS "createdAt",
                ROUND((1 - (f.embedding <=> $2::vector))::numeric, 3)::real AS "similarity"
         FROM feedbacks f
         LEFT JOIN feedback_clusters fc ON fc.id = f.cluster_id
         WHERE ${where.join(' AND ')}
         ORDER BY f.embedding <=> $2::vector ASC
         LIMIT $${params.length}`,
        params,
      );

      return c.json({ mode: 'semantic', query: q, feedbacks: res.rows });
    }

    const params: unknown[] = [projectId];
    const where: string[] = ['f.project_id = $1'];
    if (category && category !== 'all') {
      params.push(category);
      where.push(`f.category = $${params.length}`);
    }
    if (urgency && urgency !== 'all') {
      params.push(urgency);
      where.push(`f.urgency = $${params.length}`);
    }
    params.push(limit);

    const res = await pool.query(
      `SELECT f.id, f.cluster_id AS "clusterId", fc.title AS "clusterTitle",
              f.raw_text AS "rawText", f.rating, f.category, f.urgency,
              f.sentiment_score AS "sentimentScore", f.summary, f.tags,
              f.context_json AS "context", f.app_version AS "appVersion",
              f.status, f.created_at AS "createdAt"
       FROM feedbacks f
       LEFT JOIN feedback_clusters fc ON fc.id = f.cluster_id
       WHERE ${where.join(' AND ')}
       ORDER BY f.created_at DESC
       LIMIT $${params.length}`,
      params,
    );

    return c.json({ mode: 'chronological', feedbacks: res.rows });
  });

  app.get('/feedbacks/:id', async (c) => {
    const id = c.req.param('id');
    if (!UUID_RE.test(id)) return c.json({ error: 'Invalid feedback id' }, 400);

    const res = await pool.query(
      `SELECT f.id, f.project_id AS "projectId", f.cluster_id AS "clusterId",
              fc.title AS "clusterTitle", f.raw_text AS "rawText",
              f.rating, f.email, f.category, f.urgency,
              f.sentiment_score AS "sentimentScore", f.summary, f.tags,
              f.context_json AS "context", f.app_version AS "appVersion",
              f.status, f.ai_provider AS "aiProvider",
              f.created_at AS "createdAt", f.processed_at AS "processedAt"
       FROM feedbacks f
       LEFT JOIN feedback_clusters fc ON fc.id = f.cluster_id
       WHERE f.id = $1`,
      [id],
    );
    if (!res.rows[0]) return c.json({ error: 'Feedback not found' }, 404);
    return c.json({ feedback: res.rows[0] });
  });

  return app;
}
