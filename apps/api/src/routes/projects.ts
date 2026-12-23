import { Hono } from 'hono';
import crypto from 'node:crypto';
import type pg from 'pg';
import type { Queue } from 'bullmq';
import {
  AddMemberSchema,
  CreateAlertRuleSchema,
  CreateProjectSchema,
  CreateReleaseSchema,
  UpdateAlertRuleSchema,
  UpdateProjectSchema,
  type WebhookDeliveryJobData,
  type WebhookFormat,
} from '@pulsebox/shared';
import type { ApiConfig } from '../config.js';
import {
  assertProjectRole,
  requireAuth,
  writeAuditLog,
  type AuthEnv,
} from '../lib/auth.js';

function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function createProjectsRouter(
  pool: pg.Pool,
  config: ApiConfig,
  webhookQueue: Queue<WebhookDeliveryJobData>,
) {
  const app = new Hono<AuthEnv>();
  app.use('*', requireAuth(config.jwtSecret));

  // GET /v1/projects -> list projects the authenticated user belongs to
  app.get('/', async (c) => {
    const user = c.get('user');
    const res = await pool.query(
      `SELECT p.id, p.name, p.slug, p.public_key AS "publicKey",
              p.previous_public_key AS "previousPublicKey",
              p.key_rotated_at AS "keyRotatedAt",
              p.allowed_origins AS "allowedOrigins",
              p.webhook_url AS "webhookUrl",
              p.webhook_format AS "webhookFormat",
              CASE WHEN pm.role IN ('admin', 'owner') THEN p.webhook_secret ELSE NULL END AS "webhookSecret",
              p.public_roadmap_enabled AS "publicRoadmapEnabled",
              p.widget_config_json AS "widgetConfig",
              p.created_at AS "createdAt",
              pm.role AS "myRole",
              (SELECT COUNT(*)::int FROM feedbacks f WHERE f.project_id = p.id) AS "feedbackCount",
              (SELECT COUNT(*)::int FROM feedback_clusters fc WHERE fc.project_id = p.id) AS "clusterCount",
              (SELECT COUNT(*)::int FROM spike_alerts sa WHERE sa.project_id = p.id AND sa.acknowledged = FALSE) AS "activeAlertCount"
       FROM projects p
       JOIN project_members pm ON pm.project_id = p.id AND pm.user_id = $1
       ORDER BY p.created_at ASC`,
      [user.id],
    );
    return c.json({ projects: res.rows });
  });

  // POST /v1/projects -> create project & make caller 'owner'
  app.post('/', async (c) => {
    const user = c.get('user');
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
    const webhookSecret = `whsec_${crypto.randomBytes(16).toString('hex')}`;

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const res = await client.query<{ id: string }>(
        `INSERT INTO projects (name, slug, public_key, allowed_origins, webhook_url, webhook_secret, webhook_format, public_roadmap_enabled)
         VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8)
         RETURNING id, name, slug, public_key AS "publicKey",
                   allowed_origins AS "allowedOrigins", webhook_url AS "webhookUrl",
                   webhook_secret AS "webhookSecret", webhook_format AS "webhookFormat",
                   public_roadmap_enabled AS "publicRoadmapEnabled",
                   widget_config_json AS "widgetConfig",
                   created_at AS "createdAt"`,
        [
          parsed.data.name,
          slug,
          publicKey,
          JSON.stringify(parsed.data.allowedOrigins),
          parsed.data.webhookUrl || null,
          webhookSecret,
          parsed.data.webhookFormat,
          parsed.data.publicRoadmapEnabled,
        ],
      );
      const proj = res.rows[0]!;
      await client.query(
        `INSERT INTO project_members (project_id, user_id, role) VALUES ($1, $2, 'owner')`,
        [proj.id, user.id],
      );
      await client.query(
        `INSERT INTO alert_rules (project_id, name, enabled, categories, window_minutes, min_events, z_threshold)
         VALUES ($1, 'Default Spike Guard', TRUE, '["bug","performance"]'::jsonb, 180, 3, 2.0)`,
        [proj.id],
      );
      await client.query('COMMIT');

      await writeAuditLog(pool, {
        projectId: proj.id,
        userId: user.id,
        actorEmail: user.email,
        action: 'project.created',
        targetType: 'project',
        targetId: proj.id,
        metadata: { name: parsed.data.name },
      });

      return c.json({ project: { ...proj, myRole: 'owner' } }, 201);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  });

  // PATCH /v1/projects/:id -> update project settings, webhook config, or remote widget config
  app.patch('/:id', async (c) => {
    const id = c.req.param('id');
    if (!UUID_RE.test(id)) return c.json({ error: 'Invalid project id' }, 400);
    const guard = await assertProjectRole(pool, c, id, 'admin');
    if (!guard.ok) return guard.response;

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON payload' }, 400);
    }
    const parsed = UpdateProjectSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400);
    }

    const d = parsed.data;
    const currentRes = await pool.query<{ widget_config_json: Record<string, unknown> }>(
      `SELECT widget_config_json FROM projects WHERE id = $1`,
      [id],
    );
    if (!currentRes.rows[0]) return c.json({ error: 'Project not found' }, 404);

    const nextWidgetCfg = d.widgetConfig
      ? { ...currentRes.rows[0].widget_config_json, ...d.widgetConfig }
      : null;

    const res = await pool.query(
      `UPDATE projects
       SET name = COALESCE($1, name),
           allowed_origins = COALESCE($2::jsonb, allowed_origins),
           webhook_url = CASE WHEN $3::boolean THEN $4 ELSE webhook_url END,
           webhook_format = COALESCE($5, webhook_format),
           public_roadmap_enabled = COALESCE($6, public_roadmap_enabled),
           widget_config_json = COALESCE($7::jsonb, widget_config_json)
       WHERE id = $8
       RETURNING id, name, slug, public_key AS "publicKey",
                 allowed_origins AS "allowedOrigins", webhook_url AS "webhookUrl",
                 webhook_secret AS "webhookSecret", webhook_format AS "webhookFormat",
                 public_roadmap_enabled AS "publicRoadmapEnabled",
                 widget_config_json AS "widgetConfig"`,
      [
        d.name ?? null,
        d.allowedOrigins ? JSON.stringify(d.allowedOrigins) : null,
        d.webhookUrl !== undefined,
        d.webhookUrl || null,
        d.webhookFormat ?? null,
        d.publicRoadmapEnabled ?? null,
        nextWidgetCfg ? JSON.stringify(nextWidgetCfg) : null,
        id,
      ],
    );

    const user = c.get('user');
    await writeAuditLog(pool, {
      projectId: id,
      userId: user.id,
      actorEmail: user.email,
      action: 'project.updated',
      targetType: 'project',
      targetId: id,
      metadata: { fields: Object.keys(d) },
    });

    return c.json({ project: res.rows[0] });
  });

  // DELETE /v1/projects/:id -> owner only
  app.delete('/:id', async (c) => {
    const id = c.req.param('id');
    if (!UUID_RE.test(id)) return c.json({ error: 'Invalid project id' }, 400);
    const guard = await assertProjectRole(pool, c, id, 'owner');
    if (!guard.ok) return guard.response;

    await pool.query(`DELETE FROM projects WHERE id = $1`, [id]);
    return c.json({ deleted: true, projectId: id });
  });

  // POST /v1/projects/:id/rotate-key -> zero-downtime key rotation (24h grace on previous_public_key)
  app.post('/:id/rotate-key', async (c) => {
    const id = c.req.param('id');
    if (!UUID_RE.test(id)) return c.json({ error: 'Invalid project id' }, 400);
    const guard = await assertProjectRole(pool, c, id, 'owner');
    if (!guard.ok) return guard.response;

    let rotateWebhookSecret = false;
    try {
      const body = (await c.req.json()) as { rotateWebhookSecret?: boolean };
      rotateWebhookSecret = Boolean(body?.rotateWebhookSecret);
    } catch {
      rotateWebhookSecret = false;
    }

    const nextKey = `pb_live_${crypto.randomBytes(12).toString('hex')}`;
    const nextWhSecret = rotateWebhookSecret
      ? `whsec_${crypto.randomBytes(16).toString('hex')}`
      : null;

    const res = await pool.query(
      `UPDATE projects
       SET previous_public_key = public_key,
           public_key = $1,
           key_rotated_at = NOW(),
           webhook_secret = COALESCE($2, webhook_secret)
       WHERE id = $3
       RETURNING id, public_key AS "publicKey", previous_public_key AS "previousPublicKey",
                 key_rotated_at AS "keyRotatedAt", webhook_secret AS "webhookSecret"`,
      [nextKey, nextWhSecret, id],
    );

    const user = c.get('user');
    await writeAuditLog(pool, {
      projectId: id,
      userId: user.id,
      actorEmail: user.email,
      action: 'project.key_rotated',
      targetType: 'project',
      targetId: id,
      metadata: { rotateWebhookSecret, graceHours: config.keyRotationGraceHours },
    });

    return c.json({
      ...res.rows[0],
      graceHours: config.keyRotationGraceHours,
    });
  });

  // Team Members RBAC Management
  app.get('/:id/members', async (c) => {
    const id = c.req.param('id');
    if (!UUID_RE.test(id)) return c.json({ error: 'Invalid project id' }, 400);
    const guard = await assertProjectRole(pool, c, id, 'viewer');
    if (!guard.ok) return guard.response;

    const res = await pool.query(
      `SELECT u.id, u.email, u.name, pm.role, pm.created_at AS "joinedAt"
       FROM project_members pm
       JOIN users u ON u.id = pm.user_id
       WHERE pm.project_id = $1
       ORDER BY pm.created_at ASC`,
      [id],
    );
    return c.json({ members: res.rows });
  });

  app.post('/:id/members', async (c) => {
    const id = c.req.param('id');
    if (!UUID_RE.test(id)) return c.json({ error: 'Invalid project id' }, 400);
    const guard = await assertProjectRole(pool, c, id, 'owner');
    if (!guard.ok) return guard.response;

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON payload' }, 400);
    }
    const parsed = AddMemberSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400);
    }

    const userRes = await pool.query<{ id: string; email: string; name: string }>(
      `SELECT id, email, name FROM users WHERE email = $1 LIMIT 1`,
      [parsed.data.email.toLowerCase()],
    );
    const targetUser = userRes.rows[0];
    if (!targetUser) {
      return c.json({ error: 'User with that email does not exist yet' }, 404);
    }

    await pool.query(
      `INSERT INTO project_members (project_id, user_id, role)
       VALUES ($1, $2, $3)
       ON CONFLICT (project_id, user_id) DO UPDATE SET role = EXCLUDED.role`,
      [id, targetUser.id, parsed.data.role],
    );

    const actor = c.get('user');
    await writeAuditLog(pool, {
      projectId: id,
      userId: actor.id,
      actorEmail: actor.email,
      action: 'member.upserted',
      targetType: 'user',
      targetId: targetUser.id,
      metadata: { email: targetUser.email, role: parsed.data.role },
    });

    return c.json({ member: { ...targetUser, role: parsed.data.role } }, 201);
  });

  app.delete('/:id/members/:userId', async (c) => {
    const id = c.req.param('id');
    const targetUserId = c.req.param('userId');
    if (!UUID_RE.test(id) || !UUID_RE.test(targetUserId)) {
      return c.json({ error: 'Invalid id' }, 400);
    }
    const guard = await assertProjectRole(pool, c, id, 'owner');
    if (!guard.ok) return guard.response;

    const actor = c.get('user');
    if (actor.id === targetUserId) {
      return c.json({ error: 'Owner cannot remove themselves from the project' }, 400);
    }

    await pool.query(`DELETE FROM project_members WHERE project_id = $1 AND user_id = $2`, [
      id,
      targetUserId,
    ]);

    await writeAuditLog(pool, {
      projectId: id,
      userId: actor.id,
      actorEmail: actor.email,
      action: 'member.removed',
      targetType: 'user',
      targetId: targetUserId,
    });

    return c.json({ removed: true });
  });

  // Audit Logs
  app.get('/:id/audit-logs', async (c) => {
    const id = c.req.param('id');
    if (!UUID_RE.test(id)) return c.json({ error: 'Invalid project id' }, 400);
    const guard = await assertProjectRole(pool, c, id, 'viewer');
    if (!guard.ok) return guard.response;

    const res = await pool.query(
      `SELECT id, actor_email AS "actorEmail", action, target_type AS "targetType",
              target_id AS "targetId", metadata_json AS "metadata", created_at AS "createdAt"
       FROM audit_logs
       WHERE project_id = $1
       ORDER BY created_at DESC
       LIMIT 50`,
      [id],
    );
    return c.json({ logs: res.rows });
  });

  // Embed Snippet
  app.get('/:id/embed-snippet', async (c) => {
    const id = c.req.param('id');
    if (!UUID_RE.test(id)) return c.json({ error: 'Invalid project id' }, 400);
    const guard = await assertProjectRole(pool, c, id, 'viewer');
    if (!guard.ok) return guard.response;

    const res = await pool.query<{ public_key: string; name: string }>(
      `SELECT public_key, name FROM projects WHERE id = $1`,
      [id],
    );
    const project = res.rows[0];
    if (!project) return c.json({ error: 'Project not found' }, 404);

    const apiBase = config.publicApiUrl.replace(/\/$/, '');
    const snippet = `<script\n  src="${apiBase}/sdk/pulsebox.js"\n  data-project-key="${project.public_key}"\n  data-api-url="${apiBase}"\n  data-app-version="v2.4.0"\n  defer\n></script>`;

    return c.json({
      projectId: id,
      projectName: project.name,
      publicKey: project.public_key,
      snippet,
    });
  });

  // Releases & Regression Diff
  app.get('/:id/releases', async (c) => {
    const id = c.req.param('id');
    if (!UUID_RE.test(id)) return c.json({ error: 'Invalid project id' }, 400);
    const guard = await assertProjectRole(pool, c, id, 'viewer');
    if (!guard.ok) return guard.response;

    const res = await pool.query(
      `SELECT r.id, r.project_id AS "projectId", r.version, r.notes, r.released_at AS "releasedAt",
              (SELECT COUNT(*)::int FROM feedbacks f WHERE f.project_id = r.project_id AND f.app_version = r.version) AS "feedbackCount",
              (SELECT COUNT(*)::int FROM feedbacks f WHERE f.project_id = r.project_id AND f.app_version = r.version AND f.category = 'bug') AS "bugCount",
              (SELECT COUNT(*)::int FROM spike_alerts sa WHERE sa.release_id = r.id) AS "spikeCount"
       FROM releases r
       WHERE r.project_id = $1
       ORDER BY r.released_at DESC`,
      [id],
    );
    return c.json({ releases: res.rows });
  });

  app.post('/:id/releases', async (c) => {
    const id = c.req.param('id');
    if (!UUID_RE.test(id)) return c.json({ error: 'Invalid project id' }, 400);
    const guard = await assertProjectRole(pool, c, id, 'admin');
    if (!guard.ok) return guard.response;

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

    const user = c.get('user');
    await writeAuditLog(pool, {
      projectId: id,
      userId: user.id,
      actorEmail: user.email,
      action: 'release.created',
      targetType: 'release',
      targetId: res.rows[0]!.id,
      metadata: { version: parsed.data.version },
    });

    return c.json({ release: res.rows[0] }, 201);
  });

  // GET /v1/projects/:id/releases/:releaseId/diff -> Compare 48h before vs 48h after release
  app.get('/:id/releases/:releaseId/diff', async (c) => {
    const id = c.req.param('id');
    const releaseId = c.req.param('releaseId');
    if (!UUID_RE.test(id) || !UUID_RE.test(releaseId)) {
      return c.json({ error: 'Invalid id' }, 400);
    }
    const guard = await assertProjectRole(pool, c, id, 'viewer');
    if (!guard.ok) return guard.response;

    const relRes = await pool.query<{
      id: string;
      version: string;
      notes: string | null;
      released_at: string;
    }>(`SELECT id, version, notes, released_at FROM releases WHERE id = $1 AND project_id = $2`, [
      releaseId,
      id,
    ]);
    const release = relRes.rows[0];
    if (!release) return c.json({ error: 'Release not found' }, 404);

    const [beforeRes, afterRes, topClustersRes] = await Promise.all([
      pool.query<{
        total: number;
        bugs: number;
        avgSentiment: number;
        withErrors: number;
      }>(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE category = 'bug')::int AS bugs,
                COALESCE(ROUND(AVG(sentiment_score)::numeric, 2), 0)::real AS "avgSentiment",
                COUNT(*) FILTER (WHERE jsonb_array_length(COALESCE(context_json->'consoleErrors', '[]'::jsonb)) > 0)::int AS "withErrors"
         FROM feedbacks
         WHERE project_id = $1
           AND created_at >= ($2::timestamptz - INTERVAL '72 hours')
           AND created_at < $2::timestamptz`,
        [id, release.released_at],
      ),
      pool.query<{
        total: number;
        bugs: number;
        avgSentiment: number;
        withErrors: number;
      }>(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE category = 'bug')::int AS bugs,
                COALESCE(ROUND(AVG(sentiment_score)::numeric, 2), 0)::real AS "avgSentiment",
                COUNT(*) FILTER (WHERE jsonb_array_length(COALESCE(context_json->'consoleErrors', '[]'::jsonb)) > 0)::int AS "withErrors"
         FROM feedbacks
         WHERE project_id = $1
           AND (
             app_version = $3
             OR (created_at >= $2::timestamptz AND created_at <= ($2::timestamptz + INTERVAL '72 hours'))
           )`,
        [id, release.released_at, release.version],
      ),
      pool.query(
        `SELECT fc.id, fc.title, fc.category, fc.impact_score AS "impactScore",
                COUNT(f.id)::int AS "reportsInRelease"
         FROM feedbacks f
         JOIN feedback_clusters fc ON fc.id = f.cluster_id
         WHERE f.project_id = $1
           AND (f.app_version = $2 OR f.created_at >= $3::timestamptz)
         GROUP BY fc.id
         ORDER BY "reportsInRelease" DESC, fc.impact_score DESC
         LIMIT 5`,
        [id, release.version, release.released_at],
      ),
    ]);

    const before = beforeRes.rows[0]!;
    const after = afterRes.rows[0]!;
    const bugRateBefore = before.total > 0 ? Math.round((before.bugs / before.total) * 1000) / 10 : 0;
    const bugRateAfter = after.total > 0 ? Math.round((after.bugs / after.total) * 1000) / 10 : 0;

    return c.json({
      release: {
        id: release.id,
        version: release.version,
        notes: release.notes,
        releasedAt: release.released_at,
      },
      before: { ...before, bugRatePct: bugRateBefore },
      after: { ...after, bugRatePct: bugRateAfter },
      deltas: {
        bugCountDelta: after.bugs - before.bugs,
        bugRatePctDelta: Math.round((bugRateAfter - bugRateBefore) * 10) / 10,
        sentimentDelta: Math.round((after.avgSentiment - before.avgSentiment) * 100) / 100,
      },
      topClusters: topClustersRes.rows,
    });
  });

  // Alert Rules CRUD
  app.get('/:id/alert-rules', async (c) => {
    const id = c.req.param('id');
    if (!UUID_RE.test(id)) return c.json({ error: 'Invalid project id' }, 400);
    const guard = await assertProjectRole(pool, c, id, 'viewer');
    if (!guard.ok) return guard.response;

    const res = await pool.query(
      `SELECT id, name, enabled, categories, window_minutes AS "windowMinutes",
              min_events AS "minEvents", z_threshold AS "zThreshold", created_at AS "createdAt"
       FROM alert_rules
       WHERE project_id = $1
       ORDER BY created_at ASC`,
      [id],
    );
    return c.json({ rules: res.rows });
  });

  app.post('/:id/alert-rules', async (c) => {
    const id = c.req.param('id');
    if (!UUID_RE.test(id)) return c.json({ error: 'Invalid project id' }, 400);
    const guard = await assertProjectRole(pool, c, id, 'admin');
    if (!guard.ok) return guard.response;

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON payload' }, 400);
    }
    const parsed = CreateAlertRuleSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400);
    }

    const d = parsed.data;
    const res = await pool.query(
      `INSERT INTO alert_rules (project_id, name, enabled, categories, window_minutes, min_events, z_threshold)
       VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7)
       RETURNING id, name, enabled, categories, window_minutes AS "windowMinutes",
                 min_events AS "minEvents", z_threshold AS "zThreshold", created_at AS "createdAt"`,
      [id, d.name, d.enabled, JSON.stringify(d.categories), d.windowMinutes, d.minEvents, d.zThreshold],
    );
    return c.json({ rule: res.rows[0] }, 201);
  });

  app.patch('/:id/alert-rules/:ruleId', async (c) => {
    const id = c.req.param('id');
    const ruleId = c.req.param('ruleId');
    if (!UUID_RE.test(id) || !UUID_RE.test(ruleId)) return c.json({ error: 'Invalid id' }, 400);
    const guard = await assertProjectRole(pool, c, id, 'admin');
    if (!guard.ok) return guard.response;

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON payload' }, 400);
    }
    const parsed = UpdateAlertRuleSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400);
    }

    const d = parsed.data;
    const res = await pool.query(
      `UPDATE alert_rules
       SET name = COALESCE($1, name),
           enabled = COALESCE($2, enabled),
           categories = COALESCE($3::jsonb, categories),
           window_minutes = COALESCE($4, window_minutes),
           min_events = COALESCE($5, min_events),
           z_threshold = COALESCE($6, z_threshold)
       WHERE id = $7 AND project_id = $8
       RETURNING id, name, enabled, categories, window_minutes AS "windowMinutes",
                 min_events AS "minEvents", z_threshold AS "zThreshold"`,
      [
        d.name ?? null,
        d.enabled ?? null,
        d.categories ? JSON.stringify(d.categories) : null,
        d.windowMinutes ?? null,
        d.minEvents ?? null,
        d.zThreshold ?? null,
        ruleId,
        id,
      ],
    );
    if (!res.rows[0]) return c.json({ error: 'Alert rule not found' }, 404);
    return c.json({ rule: res.rows[0] });
  });

  app.delete('/:id/alert-rules/:ruleId', async (c) => {
    const id = c.req.param('id');
    const ruleId = c.req.param('ruleId');
    if (!UUID_RE.test(id) || !UUID_RE.test(ruleId)) return c.json({ error: 'Invalid id' }, 400);
    const guard = await assertProjectRole(pool, c, id, 'admin');
    if (!guard.ok) return guard.response;

    await pool.query(`DELETE FROM alert_rules WHERE id = $1 AND project_id = $2`, [ruleId, id]);
    return c.json({ deleted: true });
  });

  // Webhooks: Test Ping, Delivery Logs & Manual Retry
  app.get('/:id/webhooks/deliveries', async (c) => {
    const id = c.req.param('id');
    if (!UUID_RE.test(id)) return c.json({ error: 'Invalid project id' }, 400);
    const guard = await assertProjectRole(pool, c, id, 'viewer');
    if (!guard.ok) return guard.response;

    const res = await pool.query(
      `SELECT id, alert_id AS "alertId", event_type AS "eventType", target_url AS "targetUrl",
              format, status, http_status AS "httpStatus", attempts, latency_ms AS "latencyMs",
              last_error AS "lastError", created_at AS "createdAt", delivered_at AS "deliveredAt"
       FROM webhook_deliveries
       WHERE project_id = $1
       ORDER BY created_at DESC
       LIMIT 30`,
      [id],
    );
    return c.json({ deliveries: res.rows });
  });

  app.post('/:id/webhooks/test', async (c) => {
    const id = c.req.param('id');
    if (!UUID_RE.test(id)) return c.json({ error: 'Invalid project id' }, 400);
    const guard = await assertProjectRole(pool, c, id, 'admin');
    if (!guard.ok) return guard.response;

    const projRes = await pool.query<{
      name: string;
      webhook_url: string | null;
      webhook_secret: string;
      webhook_format: WebhookFormat;
    }>(`SELECT name, webhook_url, webhook_secret, webhook_format FROM projects WHERE id = $1`, [id]);
    const proj = projRes.rows[0];
    if (!proj || !proj.webhook_url) {
      return c.json({ error: 'Configure a webhookUrl on the project first' }, 400);
    }

    const payload = {
      event: 'pulsebox.webhook_test',
      projectId: id,
      projectName: proj.name,
      title: `PulseBox HMAC Webhook Test Ping (${proj.name})`,
      triggeredAt: new Date().toISOString(),
    };

    const ins = await pool.query<{ id: string }>(
      `INSERT INTO webhook_deliveries (project_id, event_type, target_url, format, payload_json, status)
       VALUES ($1, 'pulsebox.webhook_test', $2, $3, $4::jsonb, 'queued')
       RETURNING id`,
      [id, proj.webhook_url, proj.webhook_format, JSON.stringify(payload)],
    );
    const deliveryId = ins.rows[0]!.id;

    await webhookQueue.add(
      'deliver-webhook',
      {
        deliveryId,
        projectId: id,
        url: proj.webhook_url,
        format: proj.webhook_format,
        secret: proj.webhook_secret,
        payload,
      },
      { jobId: `wh_${deliveryId}` },
    );

    return c.json({ deliveryId, status: 'queued' }, 202);
  });

  app.post('/:id/webhooks/deliveries/:deliveryId/retry', async (c) => {
    const id = c.req.param('id');
    const deliveryId = c.req.param('deliveryId');
    if (!UUID_RE.test(id) || !UUID_RE.test(deliveryId)) return c.json({ error: 'Invalid id' }, 400);
    const guard = await assertProjectRole(pool, c, id, 'admin');
    if (!guard.ok) return guard.response;

    const delRes = await pool.query<{
      id: string;
      alert_id: string | null;
      target_url: string;
      format: WebhookFormat;
      payload_json: Record<string, unknown>;
      webhook_secret: string;
    }>(
      `SELECT d.id, d.alert_id, d.target_url, d.format, d.payload_json, p.webhook_secret
       FROM webhook_deliveries d
       JOIN projects p ON p.id = d.project_id
       WHERE d.id = $1 AND d.project_id = $2`,
      [deliveryId, id],
    );
    const d = delRes.rows[0];
    if (!d) return c.json({ error: 'Webhook delivery not found' }, 404);

    await pool.query(`UPDATE webhook_deliveries SET status = 'queued', last_error = NULL WHERE id = $1`, [
      deliveryId,
    ]);

    await webhookQueue.add('deliver-webhook', {
      deliveryId: d.id,
      projectId: id,
      alertId: d.alert_id,
      url: d.target_url,
      format: d.format,
      secret: d.webhook_secret,
      payload: d.payload_json,
    });

    return c.json({ deliveryId: d.id, status: 'queued' }, 202);
  });

  // DLQ Failed Feedback Jobs Inspector
  app.get('/:id/jobs/failed', async (c) => {
    const id = c.req.param('id');
    if (!UUID_RE.test(id)) return c.json({ error: 'Invalid project id' }, 400);
    const guard = await assertProjectRole(pool, c, id, 'viewer');
    if (!guard.ok) return guard.response;

    const res = await pool.query(
      `SELECT id, raw_text AS "rawText", status, error_message AS "errorMessage",
              retry_count AS "retryCount", app_version AS "appVersion", created_at AS "createdAt"
       FROM feedbacks
       WHERE project_id = $1 AND status = 'failed'
       ORDER BY created_at DESC
       LIMIT 50`,
      [id],
    );
    return c.json({ failedFeedbacks: res.rows });
  });

  return app;
}
