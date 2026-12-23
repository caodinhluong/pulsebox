import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parsePgVector } from '@pulsebox/shared';
import { LocalSemanticProvider } from '../../apps/worker/src/ai/local.js';
import { processFeedbackJob } from '../../apps/worker/src/processor.js';
import { createApp } from '../../apps/api/src/app.js';
import { createTestRuntime, type TestUserSession } from '../integration/helpers.js';

const RUN_INTEGRATION = process.env.RUN_INTEGRATION === 'true';

describe.skipIf(!RUN_INTEGRATION)(
  'Layer 4 — Concurrency & Stress: Parallel Clustering, Idempotency Race & Rate Limit Burst',
  () => {
    let rt: Awaited<ReturnType<typeof createTestRuntime>>;
    let owner: TestUserSession;
    const ai = new LocalSemanticProvider();

    beforeAll(async () => {
      rt = await createTestRuntime({ ingestRateLimitMax: 500 });
      owner = await rt.registerUser('stress_owner');
    });

    afterAll(async () => {
      await rt.cleanup();
    });

    it('clusters 20 concurrent cold-start identical crash jobs into strictly 1 cluster with unit-norm centroid & zero deadlocks', async () => {
      const proj = await rt.createProject(owner, { name: `Stress Cluster ${Date.now()}` });

      const feedbackIds: string[] = [];
      for (let i = 0; i < 20; i++) {
        const res = await rt.app.request('/v1/ingest', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            projectKey: proj.publicKey,
            text: `Stripe checkout payment crashed with 500 error on pay click (#${i})`,
            rating: 1,
            hintCategory: 'bug',
            endUser: { id: `parallel_user_${i}`, plan: i < 3 ? 'enterprise' : 'free' },
          }),
        });
        expect(res.status).toBe(202);
        feedbackIds.push(((await res.json()) as { feedbackId: string }).feedbackId);
      }

      // Fire all 20 worker jobs simultaneously in parallel!
      const results = await Promise.all(
        feedbackIds.map((feedbackId) =>
          processFeedbackJob(rt.pool, ai, rt.workerConfig, { feedbackId, projectId: proj.id }),
        ),
      );
      expect(results.every((r) => !r.skipped)).toBe(true);

      const clusterRows = await rt.pool.query<{
        id: string;
        feedback_count: number;
        unique_users_count: number;
        enterprise_count: number;
        centroid: string;
      }>(
        `SELECT id, feedback_count, unique_users_count, enterprise_count, centroid::text AS centroid
         FROM feedback_clusters
         WHERE project_id = $1`,
        [proj.id],
      );

      // Strictly ONE cluster created despite 20 parallel cold-start workers!
      expect(clusterRows.rows).toHaveLength(1);
      const cluster = clusterRows.rows[0]!;
      expect(cluster.feedback_count).toBe(20);
      expect(cluster.unique_users_count).toBe(20);
      expect(cluster.enterprise_count).toBe(3);

      // Verify centroid remains L2 unit-normalized
      const vec = parsePgVector(cluster.centroid);
      const norm = Math.sqrt(vec.reduce((acc, v) => acc + v * v, 0));
      expect(Math.abs(norm - 1)).toBeLessThan(0.01);
    });

    it('deduplicates 30 concurrent /v1/ingest requests sharing the same idempotencyKey into strictly 1 DB row', async () => {
      const proj = await rt.createProject(owner, { name: `Stress Idem ${Date.now()}` });
      const sharedKey = `race_idem_${Date.now()}`;

      const responses = await Promise.all(
        Array.from({ length: 30 }, () =>
          rt.app.request('/v1/ingest', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              projectKey: proj.publicKey,
              text: 'Concurrent retry storm payload with identical idempotency key',
              idempotencyKey: sharedKey,
            }),
          }),
        ),
      );

      const statuses = responses.map((r) => r.status);
      expect(statuses.every((s) => s === 200 || s === 202)).toBe(true);

      const countRes = await rt.pool.query<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt FROM feedbacks WHERE project_id = $1 AND idempotency_key = $2`,
        [proj.id, sharedKey],
      );
      expect(countRes.rows[0]!.cnt).toBe(1);
    });

    it('enforces exact Redis Lua sliding-window concurrency: 25 parallel requests against limit 10 -> 10 allowed, 15 rejected', async () => {
      const proj = await rt.createProject(owner, { name: `Stress RateLimit ${Date.now()}` });
      const tightApp = createApp({
        pool: rt.pool,
        redis: rt.queues.redis,
        feedbackQueue: rt.queues.feedbackQueue,
        webhookQueue: rt.queues.webhookQueue,
        reclusterQueue: rt.queues.reclusterQueue,
        config: { ...rt.apiConfig, ingestRateLimitMax: 10, ingestRateLimitWindowSec: 60 },
      });
      const ip = `203.0.113.${Math.floor(Math.random() * 200) + 1}`;

      const responses = await Promise.all(
        Array.from({ length: 25 }, (_, idx) =>
          tightApp.request('/v1/ingest', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-forwarded-for': ip,
            },
            body: JSON.stringify({
              projectKey: proj.publicKey,
              text: `Concurrent burst request number ${idx}`,
            }),
          }),
        ),
      );

      const accepted = responses.filter((r) => r.status === 202).length;
      const rejected = responses.filter((r) => r.status === 429).length;
      expect(accepted).toBe(10);
      expect(rejected).toBe(15);
    });
  },
);
