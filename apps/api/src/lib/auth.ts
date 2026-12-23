import crypto from 'node:crypto';
import type { Context, Next } from 'hono';
import type pg from 'pg';
import type { MemberRole } from '@pulsebox/shared';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
}

export interface JwtClaims {
  sub: string;
  email: string;
  name: string;
  type: 'access' | 'refresh';
  iat: number;
  exp: number;
}

const ROLE_WEIGHT: Record<MemberRole, number> = {
  viewer: 1,
  member: 2,
  admin: 3,
  owner: 4,
};

export function hasRequiredRole(actual: MemberRole | null | undefined, required: MemberRole): boolean {
  if (!actual) return false;
  return (ROLE_WEIGHT[actual] ?? 0) >= ROLE_WEIGHT[required];
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
  return `scrypt:${salt}:${derived.toString('hex')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hexKey] = parts;
  if (!salt || !hexKey) return false;
  const derived = await new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
  const storedBuf = Buffer.from(hexKey, 'hex');
  return storedBuf.length === derived.length && crypto.timingSafeEqual(storedBuf, derived);
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(input: string): string {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64').toString('utf8');
}

export function signJwt(
  payload: Omit<JwtClaims, 'iat' | 'exp'>,
  secret: string,
  expiresInSec: number,
  nowSec = Math.floor(Date.now() / 1000),
): string {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const claims: JwtClaims = {
    ...payload,
    iat: nowSec,
    exp: nowSec + expiresInSec,
  };
  const body = base64UrlEncode(JSON.stringify(claims));
  const sig = base64UrlEncode(
    crypto.createHmac('sha256', secret).update(`${header}.${body}`).digest(),
  );
  return `${header}.${body}.${sig}`;
}

export function verifyJwt(
  token: string,
  secret: string,
  expectedType?: 'access' | 'refresh',
  nowSec = Math.floor(Date.now() / 1000),
): JwtClaims | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  if (!header || !body || !sig) return null;

  const expectedSig = base64UrlEncode(
    crypto.createHmac('sha256', secret).update(`${header}.${body}`).digest(),
  );
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const claims = JSON.parse(base64UrlDecode(body)) as JwtClaims;
    if (!claims.sub || !claims.exp || claims.exp <= nowSec) return null;
    if (expectedType && claims.type !== expectedType) return null;
    return claims;
  } catch {
    return null;
  }
}

export type AuthEnv = {
  Variables: {
    user: AuthUser;
  };
};

export function extractBearerToken(c: Context): string | null {
  const auth = c.req.header('authorization') || '';
  if (auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  // Allow query token specifically for EventSource SSE streams
  const queryToken = c.req.query('token');
  if (queryToken && queryToken.length > 20) {
    return queryToken;
  }
  return null;
}

export function requireAuth(secret: string) {
  return async (c: Context<AuthEnv>, next: Next) => {
    const token = extractBearerToken(c);
    if (!token) {
      return c.json({ error: 'Authentication required' }, 401);
    }
    const claims = verifyJwt(token, secret, 'access');
    if (!claims) {
      return c.json({ error: 'Invalid or expired access token' }, 401);
    }
    c.set('user', { id: claims.sub, email: claims.email, name: claims.name });
    await next();
  };
}

export async function getUserProjectRole(
  pool: pg.Pool,
  userId: string,
  projectId: string,
): Promise<MemberRole | null> {
  const res = await pool.query<{ role: MemberRole }>(
    `SELECT role FROM project_members WHERE project_id = $1 AND user_id = $2 LIMIT 1`,
    [projectId, userId],
  );
  return res.rows[0]?.role ?? null;
}

export async function assertProjectRole(
  pool: pg.Pool,
  c: Context<AuthEnv>,
  projectId: string,
  minRole: MemberRole,
): Promise<{ ok: true; role: MemberRole } | { ok: false; response: Response }> {
  const user = c.get('user');
  const role = await getUserProjectRole(pool, user.id, projectId);
  if (!role) {
    return {
      ok: false,
      response: c.json({ error: 'Project not found or access denied' }, 403),
    };
  }
  if (!hasRequiredRole(role, minRole)) {
    return {
      ok: false,
      response: c.json(
        {
          error: `Insufficient role: requires '${minRole}', current role is '${role}'`,
        },
        403,
      ),
    };
  }
  return { ok: true, role };
}

export async function writeAuditLog(
  pool: pg.Pool,
  params: {
    projectId: string | null;
    userId: string | null;
    actorEmail: string;
    action: string;
    targetType: string;
    targetId?: string | null;
    metadata?: Record<string, unknown>;
  },
): Promise<void> {
  await pool.query(
    `INSERT INTO audit_logs (project_id, user_id, actor_email, action, target_type, target_id, metadata_json)
     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
    [
      params.projectId,
      params.userId,
      params.actorEmail,
      params.action,
      params.targetType,
      params.targetId ?? null,
      JSON.stringify(params.metadata ?? {}),
    ],
  );
}
