import { describe, expect, it } from 'vitest';
import {
  hasRequiredRole,
  hashPassword,
  signJwt,
  verifyJwt,
  verifyPassword,
} from '../../apps/api/src/lib/auth.js';

describe('Auth crypto (scrypt, HS256 JWT) & 4-tier RBAC matrix', () => {
  it('hashes passwords with unique per-password salts and verifies in constant time', async () => {
    const h1 = await hashPassword('pulsebox123');
    const h2 = await hashPassword('pulsebox123');

    expect(h1).not.toBe(h2);
    expect(h1.startsWith('scrypt:')).toBe(true);
    expect(await verifyPassword('pulsebox123', h1)).toBe(true);
    expect(await verifyPassword('wrongpass', h1)).toBe(false);
    expect(await verifyPassword('pulsebox123', 'invalid_format')).toBe(false);
  });

  it('signs and verifies HS256 JWTs and rejects expired, tampered, wrong-secret, or wrong-type tokens', () => {
    const secret = 'test-jwt-secret-key';
    const now = 1_700_000_000;
    const access = signJwt(
      { sub: 'u-1', email: 'dev@pulsebox.dev', name: 'Dev', type: 'access' },
      secret,
      3600,
      now,
    );

    const claims = verifyJwt(access, secret, 'access', now + 100);
    expect(claims?.sub).toBe('u-1');
    expect(claims?.email).toBe('dev@pulsebox.dev');

    // Type mismatch (access used where refresh required)
    expect(verifyJwt(access, secret, 'refresh', now + 100)).toBeNull();
    // Expired
    expect(verifyJwt(access, secret, 'access', now + 3601)).toBeNull();
    // Wrong secret
    expect(verifyJwt(access, 'other-secret', 'access', now + 100)).toBeNull();
    // Tampered payload
    const parts = access.split('.');
    const tampered = `${parts[0]}.${parts[1]}x.${parts[2]}`;
    expect(verifyJwt(tampered, secret, 'access', now + 100)).toBeNull();
    // Malformed
    expect(verifyJwt('not.a.valid.jwt', secret)).toBeNull();
  });

  it('enforces the complete 4x4 RBAC hierarchy (viewer < member < admin < owner)', () => {
    const roles = ['viewer', 'member', 'admin', 'owner'] as const;
    for (let actualIdx = 0; actualIdx < roles.length; actualIdx++) {
      for (let reqIdx = 0; reqIdx < roles.length; reqIdx++) {
        expect(hasRequiredRole(roles[actualIdx], roles[reqIdx])).toBe(actualIdx >= reqIdx);
      }
    }
    expect(hasRequiredRole(null, 'viewer')).toBe(false);
    expect(hasRequiredRole(undefined, 'viewer')).toBe(false);
  });
});
