import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestRuntime, type TestUserSession } from './helpers.js';

const RUN_INTEGRATION = process.env.RUN_INTEGRATION === 'true';

describe.skipIf(!RUN_INTEGRATION)(
  'Layer 3 — Ingest Security: Origin Allowlist, 24h Key Rotation Grace, Server PII Shield & Batch',
  () => {
    let rt: Awaited<ReturnType<typeof createTestRuntime>>;
    let owner: TestUserSession;
    let projectId = '';
    let originalKey = '';

    beforeAll(async () => {
      rt = await createTestRuntime();
      owner = await rt.registerUser('sec_owner');
      const proj = await rt.createProject(owner, {
        name: 'Security Test Project',
        allowedOrigins: ['https://trusted.app'],
      });
      projectId = proj.id;
      originalKey = proj.publicKey;
    });

    afterAll(async () => {
      await rt.cleanup();
    });

    it('blocks disallowed origins and exposes remote SDK widget config', async () => {
      const blocked = await rt.app.request('/v1/ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'https://evil.app' },
        body: JSON.stringify({ projectKey: originalKey, text: 'Blocked origin test' }),
      });
      expect(blocked.status).toBe(403);

      // Update remote widget config as owner
      const upd = await rt.app.request(`/v1/projects/${projectId}`, {
        method: 'PATCH',
        headers: owner.headers,
        body: JSON.stringify({
          widgetConfig: { theme: 'dark', locale: 'vi', accentColor: '#22c55e' },
        }),
      });
      expect(upd.status).toBe(200);

      const cfgRes = await rt.app.request(`/v1/sdk/config/${originalKey}`, {
        headers: { Origin: 'https://trusted.app' },
      });
      expect(cfgRes.status).toBe(200);
      const cfg = (await cfgRes.json()) as {
        config: { theme: string; locale: string; accentColor: string };
      };
      expect(cfg.config.theme).toBe('dark');
      expect(cfg.config.locale).toBe('vi');
      expect(cfg.config.accentColor).toBe('#22c55e');
    });

    it('scrubs credit cards, Bearer tokens, and API keys server-side before DB persistence', async () => {
      const res = await rt.app.request('/v1/ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'https://trusted.app' },
        body: JSON.stringify({
          projectKey: originalKey,
          text: 'Checkout failed on Visa 4532-0151-1283-0366 with key sk_live_1234567890abcdef and Bearer secretJwtToken99',
          context: {
            consoleErrors: [{ message: 'Auth header Bearer topSecret12345 failed' }],
            breadcrumbs: [
              {
                type: 'custom',
                message: 'User phone 0912345678 clicked pay',
                timestamp: new Date().toISOString(),
              },
            ],
          },
        }),
      });
      expect(res.status).toBe(202);
      const body = (await res.json()) as { feedbackId: string; piiRedacted: boolean };
      expect(body.piiRedacted).toBe(true);

      const dbRow = await rt.pool.query<{
        raw_text: string;
        pii_redacted: boolean;
        context_json: { consoleErrors: Array<{ message: string }> };
        breadcrumbs_json: Array<{ message: string }>;
      }>(`SELECT raw_text, pii_redacted, context_json, breadcrumbs_json FROM feedbacks WHERE id = $1`, [
        body.feedbackId,
      ]);
      const row = dbRow.rows[0]!;
      expect(row.pii_redacted).toBe(true);
      expect(row.raw_text).toContain('[REDACTED_CARD]');
      expect(row.raw_text).toContain('[REDACTED_API_KEY]');
      expect(row.raw_text).toContain('Bearer [REDACTED_TOKEN]');
      expect(row.raw_text).not.toContain('4532');
      expect(row.raw_text).not.toContain('sk_live_');
      expect(row.context_json.consoleErrors[0]?.message).toContain('Bearer [REDACTED_TOKEN]');
      expect(row.breadcrumbs_json[0]?.message).toContain('[REDACTED_PHONE]');
    });

    it('supports zero-downtime key rotation during 24h grace window and rejects expired old key', async () => {
      const rot = await rt.app.request(`/v1/projects/${projectId}/rotate-key`, {
        method: 'POST',
        headers: owner.headers,
        body: JSON.stringify({ rotateWebhookSecret: true }),
      });
      expect(rot.status).toBe(200);
      const rotData = (await rot.json()) as {
        publicKey: string;
        previousPublicKey: string;
        graceHours: number;
      };
      expect(rotData.previousPublicKey).toBe(originalKey);
      expect(rotData.publicKey).not.toBe(originalKey);

      // Both old key (within 24h grace) and new key succeed
      const oldOk = await rt.app.request('/v1/ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'https://trusted.app' },
        body: JSON.stringify({ projectKey: originalKey, text: 'Submitted via old key during grace' }),
      });
      expect(oldOk.status).toBe(202);

      const newOk = await rt.app.request('/v1/ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'https://trusted.app' },
        body: JSON.stringify({ projectKey: rotData.publicKey, text: 'Submitted via new rotated key' }),
      });
      expect(newOk.status).toBe(202);

      // Fast-forward key_rotated_at past 24h grace window
      await rt.pool.query(
        `UPDATE projects SET key_rotated_at = NOW() - INTERVAL '25 hours' WHERE id = $1`,
        [projectId],
      );

      const oldExpired = await rt.app.request('/v1/ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'https://trusted.app' },
        body: JSON.stringify({ projectKey: originalKey, text: 'Old key after 25h should fail' }),
      });
      expect(oldExpired.status).toBe(401);

      // Batch ingest with rotated key deduplicates replays
      const batchKey = `batch_idem_${Date.now()}`;
      const batchRes = await rt.app.request('/v1/ingest/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'https://trusted.app' },
        body: JSON.stringify({
          projectKey: rotData.publicKey,
          items: [
            { text: 'Offline batch feedback item one', idempotencyKey: batchKey },
            { text: 'Offline batch feedback item one', idempotencyKey: batchKey },
            { text: 'Offline batch feedback item two' },
          ],
        }),
      });
      expect(batchRes.status).toBe(202);
      const batchJson = (await batchRes.json()) as {
        accepted: number;
        deduplicated: number;
        results: Array<{ deduplicated: boolean }>;
      };
      expect(batchJson.accepted).toBe(2);
      expect(batchJson.deduplicated).toBe(1);
    });
  },
);
