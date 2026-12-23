import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { serve } from '@hono/node-server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { verifyWebhookSignature } from '@pulsebox/shared';
import { LocalSemanticProvider } from '../../apps/worker/src/ai/local.js';
import type { AIProvider } from '../../apps/worker/src/ai/types.js';
import { processFeedbackJob } from '../../apps/worker/src/processor.js';
import { processWebhookDeliveryJob } from '../../apps/worker/src/webhook.js';
import { createTestRuntime, type TestUserSession } from './helpers.js';

const RUN_INTEGRATION = process.env.RUN_INTEGRATION === 'true';

describe.skipIf(!RUN_INTEGRATION)(
  'Layer 3 — HMAC Webhook Retry, DLQ Recovery, Live SSE Stream & Public Roadmap Upvotes',
  () => {
    let rt: Awaited<ReturnType<typeof createTestRuntime>>;
    let owner: TestUserSession;
    let projectId = '';
    let projectSlug = '';
    let publicKey = '';
    let webhookSecret = '';

    let receiverServer: http.Server;
    let receiverUrl = '';
    let receiverCalls = 0;
    const verifiedBodies: string[] = [];

    beforeAll(async () => {
      // Local HTTP webhook receiver: returns 500 on first call, 200 on second call with HMAC verification
      receiverServer = http.createServer((req, res) => {
        let raw = '';
        req.on('data', (chunk) => {
          raw += chunk;
        });
        req.on('end', () => {
          receiverCalls++;
          const sig = String(req.headers['x-pulsebox-signature'] || '');
          const check = verifyWebhookSignature(webhookSecret, sig, raw);
          if (!check.valid) {
            res.writeHead(401).end(JSON.stringify(check));
            return;
          }
          verifiedBodies.push(raw);
          if (receiverCalls === 1) {
            res.writeHead(500).end('Transient downstream outage');
            return;
          }
          res.writeHead(200, { 'Content-Type': 'application/json' }).end('{"ok":true}');
        });
      });

      await new Promise<void>((resolve) => receiverServer.listen(0, '127.0.0.1', resolve));
      const port = (receiverServer.address() as AddressInfo).port;
      receiverUrl = `http://127.0.0.1:${port}/webhook`;

      rt = await createTestRuntime();
      owner = await rt.registerUser('wh_owner');
      const proj = await rt.createProject(owner, {
        name: `Webhook & SSE Test ${Date.now()}`,
        webhookUrl: receiverUrl,
      });
      projectId = proj.id;
      projectSlug = proj.slug;
      publicKey = proj.publicKey;
      webhookSecret = proj.webhookSecret;
    });

    afterAll(async () => {
      await new Promise<void>((resolve) => receiverServer.close(() => resolve()));
      await rt.cleanup();
    });

    it('delivers HMAC-signed Slack webhooks, retries after 500, and logs HTTP status & attempts', async () => {
      await rt.app.request(`/v1/projects/${projectId}`, {
        method: 'PATCH',
        headers: owner.headers,
        body: JSON.stringify({ webhookUrl: receiverUrl, webhookFormat: 'slack' }),
      });

      const testRes = await rt.app.request(`/v1/projects/${projectId}/webhooks/test`, {
        method: 'POST',
        headers: owner.headers,
      });
      expect(testRes.status).toBe(202);
      const { deliveryId } = (await testRes.json()) as { deliveryId: string };

      const jobData = {
        deliveryId,
        projectId,
        url: receiverUrl,
        format: 'slack' as const,
        secret: webhookSecret,
        payload: {
          event: 'pulsebox.webhook_test' as const,
          projectId,
          projectName: 'Webhook & SSE Test',
          title: 'HMAC Test Ping',
          triggeredAt: new Date().toISOString(),
        },
      };

      // Attempt 1 hits 500 -> throws for BullMQ backoff retry
      await expect(
        processWebhookDeliveryJob(rt.pool, rt.queues.redis, jobData),
      ).rejects.toThrow(/500/);

      // Attempt 2 succeeds with 200 & valid HMAC signature
      const ok = await processWebhookDeliveryJob(rt.pool, rt.queues.redis, jobData);
      expect(ok.httpStatus).toBe(200);
      expect(verifiedBodies.length).toBe(2);
      expect(verifiedBodies[1]).toContain('"blocks"');

      const logRes = await rt.app.request(`/v1/projects/${projectId}/webhooks/deliveries`, {
        headers: owner.headers,
      });
      expect(logRes.status).toBe(200);
      const logs = (await logRes.json()) as {
        deliveries: Array<{ id: string; status: string; httpStatus: number; attempts: number }>;
      };
      const entry = logs.deliveries.find((d) => d.id === deliveryId);
      expect(entry?.status).toBe('delivered');
      expect(entry?.httpStatus).toBe(200);
      expect(entry?.attempts).toBe(2);
    });

    it('isolates failed jobs in DLQ and recovers them via /v1/feedbacks/:id/retry', async () => {
      const ing = await rt.app.request('/v1/ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectKey: publicKey,
          text: 'Dashboard chart freezes when loading 12 months of metrics',
        }),
      });
      expect(ing.status).toBe(202);
      const { feedbackId } = (await ing.json()) as { feedbackId: string };

      const brokenAi: AIProvider = {
        name: 'failing-mock',
        async analyzeFeedback() {
          throw new Error('Upstream AI 503 overloaded');
        },
        async embedText() {
          throw new Error('Upstream AI 503 overloaded');
        },
      };

      await expect(
        processFeedbackJob(rt.pool, brokenAi, rt.workerConfig, { feedbackId, projectId }),
      ).rejects.toThrow(/Upstream AI 503/);

      const dlqRes = await rt.app.request(`/v1/projects/${projectId}/jobs/failed`, {
        headers: owner.headers,
      });
      expect(dlqRes.status).toBe(200);
      const dlq = (await dlqRes.json()) as {
        failedFeedbacks: Array<{ id: string; errorMessage: string }>;
      };
      expect(dlq.failedFeedbacks.some((f) => f.id === feedbackId)).toBe(true);

      // Retry via API
      const retryRes = await rt.app.request(`/v1/feedbacks/${feedbackId}/retry`, {
        method: 'POST',
        headers: owner.headers,
      });
      expect(retryRes.status).toBe(202);

      // Now run with healthy LocalSemanticProvider -> recovers to processed!
      const recovered = await processFeedbackJob(rt.pool, new LocalSemanticProvider(), rt.workerConfig, {
        feedbackId,
        projectId,
      });
      expect(recovered.skipped).toBe(false);

      const dlqAfter = await rt.app.request(`/v1/projects/${projectId}/jobs/failed`, {
        headers: owner.headers,
      });
      const dlqAfterJson = (await dlqAfter.json()) as { failedFeedbacks: Array<{ id: string }> };
      expect(dlqAfterJson.failedFeedbacks.some((f) => f.id === feedbackId)).toBe(false);
    });

    it('publishes live SSE events over Redis Pub/Sub and supports Public Roadmap upvote toggling', async () => {
      // Spin up real HTTP server for streaming SSE test
      const apiServer = serve({ fetch: rt.app.fetch, port: 0, hostname: '127.0.0.1' });
      await new Promise<void>((resolve) => {
        if (apiServer.listening) resolve();
        else apiServer.once('listening', () => resolve());
      });
      const port = (apiServer.address() as AddressInfo).port;

      const controller = new AbortController();
      const receivedEvents: string[] = [];

      try {
        const sseRes = await fetch(
          `http://127.0.0.1:${port}/v1/projects/${projectId}/stream?token=${encodeURIComponent(owner.accessToken)}`,
          { signal: controller.signal },
        );
        expect(sseRes.status).toBe(200);
        const reader = sseRes.body!.getReader();
        const decoder = new TextDecoder();

        const readUntil = async (needle: string, timeoutMs = 4000) => {
          const deadline = Date.now() + timeoutMs;
          let buf = '';
          while (Date.now() < deadline) {
            const { value, done } = await Promise.race([
              reader.read(),
              new Promise<{ value: undefined; done: true }>((r) =>
                setTimeout(() => r({ value: undefined, done: true }), Math.max(50, deadline - Date.now())),
              ),
            ]);
            if (value) {
              buf += decoder.decode(value, { stream: true });
              receivedEvents.push(buf);
              if (buf.includes(needle)) return buf;
            }
            if (done) break;
          }
          return buf;
        };

        const hello = await readUntil('event: connected');
        expect(hello).toContain('event: connected');

        // Trigger a live ingest + worker process publishing to Redis Pub/Sub
        const ing = await rt.app.request('/v1/ingest', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            projectKey: publicKey,
            text: 'Add keyboard shortcuts for rapid feedback triage workflow',
            hintCategory: 'feature',
          }),
        });
        const { feedbackId } = (await ing.json()) as { feedbackId: string };
        const proc = await processFeedbackJob(
          rt.pool,
          new LocalSemanticProvider(),
          rt.workerConfig,
          { feedbackId, projectId },
          { redis: rt.queues.redis },
        );
        expect(proc.skipped).toBe(false);

        const liveChunk = await readUntil('event: feedback.processed');
        expect(liveChunk).toContain('event: feedback.processed');

        // Make cluster public & test unauthenticated Public Roadmap + Upvote toggle
        const clusterId = !proc.skipped ? proc.cluster.clusterId : '';
        const pubPatch = await rt.app.request(`/v1/clusters/${clusterId}`, {
          method: 'PATCH',
          headers: owner.headers,
          body: JSON.stringify({ status: 'planned', publicVisible: true }),
        });
        expect(pubPatch.status).toBe(200);

        const roadmapRes = await rt.app.request(`/v1/public/${projectSlug}/roadmap`);
        expect(roadmapRes.status).toBe(200);
        const roadmap = (await roadmapRes.json()) as {
          items: Array<{ id: string; upvoteCount: number }>;
        };
        expect(roadmap.items.some((i) => i.id === clusterId)).toBe(true);

        const vote1 = await rt.app.request(`/v1/public/${projectSlug}/clusters/${clusterId}/vote`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ voterId: 'browser_fingerprint_01' }),
        });
        expect(vote1.status).toBe(200);
        expect(await vote1.json()).toMatchObject({ voted: true, upvoteCount: 1 });

        const vote2 = await rt.app.request(`/v1/public/${projectSlug}/clusters/${clusterId}/vote`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ voterId: 'browser_fingerprint_01' }),
        });
        expect(vote2.status).toBe(200);
        expect(await vote2.json()).toMatchObject({ voted: false, upvoteCount: 0 });
      } finally {
        controller.abort();
        await new Promise<void>((resolve) => apiServer.close(() => resolve()));
      }
    });
  },
);
