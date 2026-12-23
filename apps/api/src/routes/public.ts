import crypto from 'node:crypto';
import { Hono } from 'hono';
import type pg from 'pg';
import { PublicVoteSchema } from '@pulsebox/shared';
import type { SlidingWindowRateLimiter } from '../lib/rate-limit.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createPublicRouter(
  pool: pg.Pool,
  rateLimiter: SlidingWindowRateLimiter,
) {
  const app = new Hono();

  // GET /v1/public/:slug/roadmap -> public roadmap board (no login required)
  app.get('/:slug/roadmap', async (c) => {
    const slug = c.req.param('slug').trim().toLowerCase();
    const projRes = await pool.query<{
      id: string;
      name: string;
      slug: string;
      public_roadmap_enabled: boolean;
    }>(
      `SELECT id, name, slug, public_roadmap_enabled FROM projects WHERE slug = $1 LIMIT 1`,
      [slug],
    );
    const project = projRes.rows[0];
    if (!project || !project.public_roadmap_enabled) {
      return c.json({ error: 'Public roadmap not found or disabled' }, 404);
    }

    const itemsRes = await pool.query(
      `SELECT id, title, summary, category, status,
              feedback_count AS "feedbackCount",
              upvote_count AS "upvoteCount",
              tags, updated_at AS "updatedAt"
       FROM feedback_clusters
       WHERE project_id = $1
         AND public_visible = TRUE
         AND status <> 'ignored'
       ORDER BY upvote_count DESC, impact_score DESC`,
      [project.id],
    );

    const releasesRes = await pool.query(
      `SELECT id, version, notes, released_at AS "releasedAt"
       FROM releases
       WHERE project_id = $1
       ORDER BY released_at DESC
       LIMIT 6`,
      [project.id],
    );

    return c.json({
      project: { id: project.id, name: project.name, slug: project.slug },
      items: itemsRes.rows,
      changelog: releasesRes.rows,
    });
  });

  // POST /v1/public/:slug/clusters/:clusterId/vote -> idempotent upvote toggle
  app.post('/:slug/clusters/:clusterId/vote', async (c) => {
    const slug = c.req.param('slug').trim().toLowerCase();
    const clusterId = c.req.param('clusterId');
    if (!UUID_RE.test(clusterId)) return c.json({ error: 'Invalid cluster id' }, 400);

    const ip =
      c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ||
      c.req.header('x-real-ip') ||
      'local';
    const rl = await rateLimiter.check(`vote:${slug}:${ip}`);
    if (!rl.allowed) {
      return c.json({ error: 'Too many vote requests' }, 429);
    }

    let rawBody: unknown = {};
    try {
      rawBody = await c.req.json();
    } catch {
      rawBody = {};
    }
    const parsed = PublicVoteSchema.safeParse(rawBody);
    const voterSeed =
      (parsed.success && parsed.data.voterId) ||
      `${ip}:${c.req.header('user-agent') || 'browser'}`;
    const voterHash = crypto.createHash('sha256').update(voterSeed).digest('hex').slice(0, 32);

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const clusterRes = await client.query<{ id: string; upvote_count: number }>(
        `SELECT fc.id, fc.upvote_count
         FROM feedback_clusters fc
         JOIN projects p ON p.id = fc.project_id
         WHERE p.slug = $1
           AND p.public_roadmap_enabled = TRUE
           AND fc.id = $2
           AND fc.public_visible = TRUE
         FOR UPDATE OF fc`,
        [slug, clusterId],
      );
      if (!clusterRes.rows[0]) {
        await client.query('ROLLBACK');
        return c.json({ error: 'Public roadmap item not found' }, 404);
      }

      const existing = await client.query(
        `SELECT 1 FROM roadmap_votes WHERE cluster_id = $1 AND voter_hash = $2`,
        [clusterId, voterHash],
      );

      let voted: boolean;
      let nextCount: number;
      if (existing.rows.length > 0) {
        await client.query(
          `DELETE FROM roadmap_votes WHERE cluster_id = $1 AND voter_hash = $2`,
          [clusterId, voterHash],
        );
        const upd = await client.query<{ upvote_count: number }>(
          `UPDATE feedback_clusters SET upvote_count = GREATEST(0, upvote_count - 1) WHERE id = $1 RETURNING upvote_count`,
          [clusterId],
        );
        voted = false;
        nextCount = upd.rows[0]!.upvote_count;
      } else {
        await client.query(
          `INSERT INTO roadmap_votes (cluster_id, voter_hash) VALUES ($1, $2)`,
          [clusterId, voterHash],
        );
        const upd = await client.query<{ upvote_count: number }>(
          `UPDATE feedback_clusters SET upvote_count = upvote_count + 1 WHERE id = $1 RETURNING upvote_count`,
          [clusterId],
        );
        voted = true;
        nextCount = upd.rows[0]!.upvote_count;
      }

      await client.query('COMMIT');
      return c.json({ clusterId, voted, upvoteCount: nextCount });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  });

  return app;
}
