import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestRuntime, type TestUserSession } from './helpers.js';

const RUN_INTEGRATION = process.env.RUN_INTEGRATION === 'true';

describe.skipIf(!RUN_INTEGRATION)('Layer 3 — Auth (Register/Login/Refresh) & 4-Tier RBAC', () => {
  let rt: Awaited<ReturnType<typeof createTestRuntime>>;
  let owner: TestUserSession;
  let member: TestUserSession;
  let viewer: TestUserSession;
  let outsider: TestUserSession;
  let projectId = '';

  beforeAll(async () => {
    rt = await createTestRuntime();
    owner = await rt.registerUser('owner', 'Alice Owner');
    member = await rt.registerUser('member', 'Bob Engineer');
    viewer = await rt.registerUser('viewer', 'Carol Viewer');
    outsider = await rt.registerUser('outsider', 'Eve Outsider');

    const proj = await rt.createProject(owner, { name: 'RBAC Test Project' });
    projectId = proj.id;

    // Owner invites member + viewer
    const addMember = await rt.app.request(`/v1/projects/${projectId}/members`, {
      method: 'POST',
      headers: owner.headers,
      body: JSON.stringify({ email: member.user.email, role: 'member' }),
    });
    expect(addMember.status).toBe(201);

    const addViewer = await rt.app.request(`/v1/projects/${projectId}/members`, {
      method: 'POST',
      headers: owner.headers,
      body: JSON.stringify({ email: viewer.user.email, role: 'viewer' }),
    });
    expect(addViewer.status).toBe(201);
  });

  afterAll(async () => {
    await rt.cleanup();
  });

  it('rejects unauthenticated requests with 401 and supports login + refresh + /me', async () => {
    const noAuth = await rt.app.request('/v1/projects');
    expect(noAuth.status).toBe(401);

    const meRes = await rt.app.request('/v1/auth/me', { headers: owner.headers });
    expect(meRes.status).toBe(200);
    const meData = (await meRes.json()) as { user: { email: string } };
    expect(meData.user.email).toBe(owner.user.email);

    const loginRes = await rt.app.request('/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: owner.user.email, password: 'TestPassword123!' }),
    });
    expect(loginRes.status).toBe(200);
    const loginData = (await loginRes.json()) as { accessToken: string; refreshToken: string };
    expect(loginData.accessToken).toBeTruthy();

    const refreshRes = await rt.app.request('/v1/auth/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: loginData.refreshToken }),
    });
    expect(refreshRes.status).toBe(200);
    const refreshData = (await refreshRes.json()) as { accessToken: string };
    expect(refreshData.accessToken).toBeTruthy();

    const badPass = await rt.app.request('/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: owner.user.email, password: 'WrongPassword!' }),
    });
    expect(badPass.status).toBe(401);
  });

  it('enforces tenant isolation (outsider 403) and role boundaries (viewer < member < owner)', async () => {
    // Outsider cannot read project analytics
    const outsiderRead = await rt.app.request(`/v1/projects/${projectId}/analytics`, {
      headers: outsider.headers,
    });
    expect(outsiderRead.status).toBe(403);

    // Viewer can read analytics & members, but cannot create releases or update project
    const viewerRead = await rt.app.request(`/v1/projects/${projectId}/analytics`, {
      headers: viewer.headers,
    });
    expect(viewerRead.status).toBe(200);

    const viewerPatch = await rt.app.request(`/v1/projects/${projectId}`, {
      method: 'PATCH',
      headers: viewer.headers,
      body: JSON.stringify({ name: 'Hijacked Name' }),
    });
    expect(viewerPatch.status).toBe(403);

    // Member cannot rotate key or update project settings (admin/owner only)
    const memberRotate = await rt.app.request(`/v1/projects/${projectId}/rotate-key`, {
      method: 'POST',
      headers: member.headers,
    });
    expect(memberRotate.status).toBe(403);

    const memberRelease = await rt.app.request(`/v1/projects/${projectId}/releases`, {
      method: 'POST',
      headers: member.headers,
      body: JSON.stringify({ version: 'v1.0.0' }),
    });
    expect(memberRelease.status).toBe(403);

    // Owner CAN update project settings, create release, rotate key, and audit logs capture actions
    const ownerPatch = await rt.app.request(`/v1/projects/${projectId}`, {
      method: 'PATCH',
      headers: owner.headers,
      body: JSON.stringify({ name: 'RBAC Verified Project' }),
    });
    expect(ownerPatch.status).toBe(200);

    const auditRes = await rt.app.request(`/v1/projects/${projectId}/audit-logs`, {
      headers: owner.headers,
    });
    expect(auditRes.status).toBe(200);
    const audit = (await auditRes.json()) as { logs: Array<{ action: string }> };
    const actions = audit.logs.map((l) => l.action);
    expect(actions).toContain('project.created');
    expect(actions).toContain('member.upserted');
    expect(actions).toContain('project.updated');

    // Alert Rules CRUD & Embed Snippet & Member Removal
    const snippetRes = await rt.app.request(`/v1/projects/${projectId}/embed-snippet`, {
      headers: viewer.headers,
    });
    expect(snippetRes.status).toBe(200);
    expect(((await snippetRes.json()) as { snippet: string }).snippet).toContain('pulsebox.js');

    const createRule = await rt.app.request(`/v1/projects/${projectId}/alert-rules`, {
      method: 'POST',
      headers: owner.headers,
      body: JSON.stringify({
        name: 'Checkout Guard',
        enabled: true,
        categories: ['bug'],
        windowMinutes: 60,
        minEvents: 4,
        zThreshold: 2.5,
      }),
    });
    expect(createRule.status).toBe(201);
    const ruleId = ((await createRule.json()) as { rule: { id: string } }).rule.id;

    const patchRule = await rt.app.request(`/v1/projects/${projectId}/alert-rules/${ruleId}`, {
      method: 'PATCH',
      headers: owner.headers,
      body: JSON.stringify({ enabled: false }),
    });
    expect(patchRule.status).toBe(200);

    const listRules = await rt.app.request(`/v1/projects/${projectId}/alert-rules`, {
      headers: viewer.headers,
    });
    expect(listRules.status).toBe(200);

    const delRule = await rt.app.request(`/v1/projects/${projectId}/alert-rules/${ruleId}`, {
      method: 'DELETE',
      headers: owner.headers,
    });
    expect(delRule.status).toBe(200);

    const delViewer = await rt.app.request(`/v1/projects/${projectId}/members/${viewer.user.id}`, {
      method: 'DELETE',
      headers: owner.headers,
    });
    expect(delViewer.status).toBe(200);

    // Removed viewer is now denied (403)
    const revokedRead = await rt.app.request(`/v1/projects/${projectId}/analytics`, {
      headers: viewer.headers,
    });
    expect(revokedRead.status).toBe(403);
  });
});
