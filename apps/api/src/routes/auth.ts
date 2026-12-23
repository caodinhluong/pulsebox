import { Hono } from 'hono';
import type pg from 'pg';
import { LoginSchema, RegisterSchema } from '@pulsebox/shared';
import type { ApiConfig } from '../config.js';
import {
  hashPassword,
  requireAuth,
  signJwt,
  verifyJwt,
  verifyPassword,
  type AuthEnv,
} from '../lib/auth.js';

export function createAuthRouter(pool: pg.Pool, config: ApiConfig) {
  const app = new Hono<AuthEnv>();

  const issueTokens = (user: { id: string; email: string; name: string }) => {
    const accessToken = signJwt(
      { sub: user.id, email: user.email, name: user.name, type: 'access' },
      config.jwtSecret,
      config.jwtExpiresInSec,
    );
    const refreshToken = signJwt(
      { sub: user.id, email: user.email, name: user.name, type: 'refresh' },
      config.jwtSecret,
      config.refreshExpiresInSec,
    );
    return { accessToken, refreshToken, expiresIn: config.jwtExpiresInSec };
  };

  app.post('/register', async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON payload' }, 400);
    }
    const parsed = RegisterSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400);
    }

    const email = parsed.data.email.toLowerCase();
    const existing = await pool.query<{ id: string }>(
      `SELECT id FROM users WHERE email = $1 LIMIT 1`,
      [email],
    );
    if (existing.rows.length > 0) {
      return c.json({ error: 'Email already registered' }, 409);
    }

    const passwordHash = await hashPassword(parsed.data.password);
    const res = await pool.query<{ id: string; email: string; name: string; created_at: string }>(
      `INSERT INTO users (email, password_hash, name)
       VALUES ($1, $2, $3)
       RETURNING id, email, name, created_at`,
      [email, passwordHash, parsed.data.name],
    );
    const user = res.rows[0]!;
    const tokens = issueTokens(user);

    return c.json(
      {
        user: { id: user.id, email: user.email, name: user.name, createdAt: user.created_at },
        ...tokens,
      },
      201,
    );
  });

  app.post('/login', async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON payload' }, 400);
    }
    const parsed = LoginSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'Validation failed', details: parsed.error.flatten() }, 400);
    }

    const email = parsed.data.email.toLowerCase();
    const res = await pool.query<{
      id: string;
      email: string;
      name: string;
      password_hash: string;
      created_at: string;
    }>(`SELECT id, email, name, password_hash, created_at FROM users WHERE email = $1 LIMIT 1`, [
      email,
    ]);
    const user = res.rows[0];
    if (!user || !(await verifyPassword(parsed.data.password, user.password_hash))) {
      return c.json({ error: 'Invalid email or password' }, 401);
    }

    const tokens = issueTokens(user);
    return c.json({
      user: { id: user.id, email: user.email, name: user.name, createdAt: user.created_at },
      ...tokens,
    });
  });

  app.post('/refresh', async (c) => {
    let body: { refreshToken?: string };
    try {
      body = (await c.req.json()) as { refreshToken?: string };
    } catch {
      return c.json({ error: 'Invalid JSON payload' }, 400);
    }
    if (!body.refreshToken) {
      return c.json({ error: 'refreshToken is required' }, 400);
    }
    const claims = verifyJwt(body.refreshToken, config.jwtSecret, 'refresh');
    if (!claims) {
      return c.json({ error: 'Invalid or expired refresh token' }, 401);
    }

    const res = await pool.query<{ id: string; email: string; name: string }>(
      `SELECT id, email, name FROM users WHERE id = $1 LIMIT 1`,
      [claims.sub],
    );
    const user = res.rows[0];
    if (!user) return c.json({ error: 'User not found' }, 401);

    return c.json({ user, ...issueTokens(user) });
  });

  app.get('/me', requireAuth(config.jwtSecret), async (c) => {
    const user = c.get('user');
    const memberships = await pool.query<{ projectId: string; projectName: string; role: string }>(
      `SELECT pm.project_id AS "projectId", p.name AS "projectName", pm.role
       FROM project_members pm
       JOIN projects p ON p.id = pm.project_id
       WHERE pm.user_id = $1
       ORDER BY p.created_at ASC`,
      [user.id],
    );
    return c.json({ user, memberships: memberships.rows });
  });

  app.post('/logout', (c) => c.json({ ok: true }));

  return app;
}
