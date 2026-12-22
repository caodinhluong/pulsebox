import { Hono } from 'hono';
import crypto from 'node:crypto';
import type pg from 'pg';
import { CreateProjectSchema, CreateReleaseSchema } from '@pulsebox/shared';

function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createProjectsRouter(pool: pg.Pool, publicApiUrl: string) {
  const app = new Hono();

  app.get('/', async (c) => {
    const res = await pool.query(
      `SELECT p.id, p.name, p.slug, p.public_key AS "publicKey",
              p.allowed_origins AS "allowedOrigins", p.webhook_url AS "webhookUrl",
              p.created_at AS "createdAt",
              (SELECT COUNT(*)::int FROM feedbacks f WHERE f.project_id = p.id) AS "feedbackCount",
              (SELECT COUNT(*)::int FROM feedback_clusters fc WHERE fc.project_id = p.id) AS "clusterCount",
              (SELECT COUNT(*)::int FROM spike_alerts sa WHERE sa.project_id = p.id AND sa.acknowledged = FALSE) AS "activeAlertCount"
       FROM projects p
       ORDER BY p.created_at ASC`,
    );
    return c.json({ projects: res.rows });
  });

  app.post('/', async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON payload' }, 400);
    }
    const parsed = CreateProjectSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400);
    }

    const baseSlug = slugify(parsed.data.name) || 'project';
    const rand = crypto.randomBytes(4).toString('hex');
    const slug = `${baseSlug}-${rand.slice(0, 4)}`;
    const publicKey = `pb_live_${crypto.randomBytes(12).toString('hex')}`;

    const res = await pool.query(
      `INSERT INTO projects (name, slug, public_key, allowed_origins, webhook_url)
       VALUES ($1, $2, $3, $4::jsonb, $5)
       RETURNING id, name, slug, public_key AS "publicKey",
                 allowed_origins AS "allowedOrigins", webhook_url AS "webhookUrl",
                 created_at AS "createdAt"`,
      [
        parsed.data.name,
        slug,
        publicKey,
        JSON.stringify(parsed.data.allowedOrigins),
        parsed.data.webhookUrl || null,
      ],
    );

    return c.json({ project: res.rows[0] }, 201);
  });

  app.get('/:id/embed-snippet', async (c) => {
    const id = c.req.param('id');
    if (!UUID_RE.test(id)) return c.json({ error: 'Invalid project id' }, 400);

    const res = await pool.query<{ public_key: string; name: string }>(
      `SELECT public_key, name FROM projects WHERE id = $1`,
      [id],
    );
    const project = res.rows[0];
    if (!project) return c.json({ error: 'Project not found' }, 404);

    const apiBase = publicApiUrl.replace(/\/$/, '');
    const snippet = `<script\n  src="${apiBase}/sdk/pulsebox.js"\n  data-project-key="${project.public_key}"\n  data-api-url="${apiBase}"\n  data-app-version="v2.4.0"\n  defer\n></script>`;

    return c.json({
      projectId: id,
      projectName: project.name,
      publicKey: project.public_key,
      snippet,
    });
  });

  app.get('/:id/releases', async (c) => {
    const id = c.req.param('id');
    if (!UUID_RE.test(id)) return c.json({ error: 'Invalid project id' }, 400);

    const res = await pool.query(
      `SELECT id, project_id AS "projectId", version, notes, released_at AS "releasedAt"
       FROM releases
       WHERE project_id = $1
       ORDER BY released_at DESC`,
      [id],
    );
    return c.json({ releases: res.rows });
  });

  app.post('/:id/releases', async (c) => {
    const id = c.req.param('id');
    if (!UUID_RE.test(id)) return c.json({ error: 'Invalid project id' }, 400);

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON payload' }, 400);
    }
    const parsed = CreateReleaseSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400);
    }

    const res = await pool.query(
      `INSERT INTO releases (project_id, version, notes, released_at)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (project_id, version)
       DO UPDATE SET notes = COALESCE(EXCLUDED.notes, releases.notes), released_at = EXCLUDED.released_at
       RETURNING id, project_id AS "projectId", version, notes, released_at AS "releasedAt"`,
      [
        id,
        parsed.data.version,
        parsed.data.notes ?? null,
        parsed.data.releasedAt ?? new Date().toISOString(),
      ],
    );
    return c.json({ release: res.rows[0] }, 201);
  });

  return app;
}
