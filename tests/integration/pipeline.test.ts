import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { loadConfig } from '../../apps/api/src/config.js';
import { runMigrations } from '../../apps/api/src/db/migrate.js';
import { createQueueClient } from '../../apps/api/src/lib/queue.js';
import { createApp } from '../../apps/api/src/app.js';
import { LocalSemanticProvider } from '../../apps/worker/src/ai/local.js';
import { loadWorkerConfig } from '../../apps/worker/src/config.js';
import { processFeedbackJob } from '../../apps/worker/src/processor.js';

const RUN_INTEGRATION = process.env.RUN_INTEGRATION === 'true';

describe.skipIf(!RUN_INTEGRATION)(
  'End-to-end Ingest -> BullMQ -> pgvector Clustering -> Spike Detection',
  () => {
    const apiConfig = loadConfig();
    const workerConfig = {
      ...loadWorkerConfig(),
      databaseUrl: apiConfig.databaseUrl,
      redisUrl: apiConfig.redisUrl,
      clusterSimilarityThreshold: 0.55,
      spikeMinEvents: 3,
      spikeZThreshold: 2.0,
    };

    const pool = new pg.Pool({ connectionString: apiConfig.databaseUrl });
    const { redis, feedbackQueue } = createQueueClient(apiConfig.redisUrl);
    const app = createApp({ pool, redis, feedbackQueue, config: apiConfig });
    const ai = new LocalSemanticProvider();

    let projectId = '';
    let publicKey = '';

    beforeAll(async () => {
      await runMigrations(pool);
      const projRes = await app.request('/v1/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: `Integration Test ${Date.now()}`,
          allowedOrigins: ['https://trusted.test'],
        }),
      });
      expect(projRes.status).toBe(201);
      const data = (await projRes.json()) as {
        project: { id: string; publicKey: string };
      };
      projectId = data.project.id;
      publicKey = data.project.publicKey;

      await app.request(`/v1/projects/${projectId}/releases`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ version: 'v9.0.0', notes: 'Test release' }),
      });
    });

    afterAll(async () => {
      if (projectId) {
        await pool.query('DELETE FROM projects WHERE id = $1', [projectId]);
      }
      await feedbackQueue.close();
      await redis.quit();
      await pool.end();
    });

    it('rejects disallowed origins and deduplicates idempotent submissions', async () => {
      const blocked = await app.request('/v1/ingest', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://evil.test',
        },
        body: JSON.stringify({
          projectKey: publicKey,
          text: 'Should be rejected by origin policy',
        }),
      });
      expect(blocked.status).toBe(403);

      const idemKey = `idem_${Date.now()}`;
      const first = await app.request('/v1/ingest', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://trusted.test',
        },
        body: JSON.stringify({
          projectKey: publicKey,
          text: 'Please add dark mode theme toggle to settings',
          hintCategory: 'feature',
          idempotencyKey: idemKey,
        }),
      });
      expect(first.status).toBe(202);
      const firstJson = (await first.json()) as { feedbackId: string; deduplicated: boolean };
      expect(firstJson.deduplicated).toBe(false);

      const replay = await app.request('/v1/ingest', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://trusted.test',
        },
        body: JSON.stringify({
          projectKey: publicKey,
          text: 'Please add dark mode theme toggle to settings',
          hintCategory: 'feature',
          idempotencyKey: idemKey,
        }),
      });
      expect(replay.status).toBe(200);
      const replayJson = (await replay.json()) as { feedbackId: string; deduplicated: boolean };
      expect(replayJson.deduplicated).toBe(true);
      expect(replayJson.feedbackId).toBe(firstJson.feedbackId);

      // Process dark mode feedback into its own cluster
      const processed = await processFeedbackJob(pool, ai, workerConfig, {
        feedbackId: firstJson.feedbackId,
        projectId,
      });
      expect(processed.skipped).toBe(false);
    });

    it('clusters 3 similar checkout crash reports via pgvector and fires a post-release spike alert', async () => {
      const texts = [
        'Stripe checkout payment crashed with 500 server error',
        'Credit card payment failed on checkout after v9.0.0 release',
        'Cannot pay invoice at checkout, pay button throws 500 error',
      ];

      const clusterIds = new Set<string>();
      let triggeredSpike = false;

      for (let i = 0; i < texts.length; i++) {
        const res = await app.request('/v1/ingest', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: 'https://trusted.test',
          },
          body: JSON.stringify({
            projectKey: publicKey,
            text: texts[i],
            rating: 1,
            hintCategory: 'bug',
            context: {
              appVersion: 'v9.0.0',
              pathname: '/checkout',
              consoleErrors: [{ type: 'error', message: 'TypeError: paymentIntent is undefined' }],
            },
          }),
        });
        expect(res.status).toBe(202);
        const { feedbackId } = (await res.json()) as { feedbackId: string };
        const out = await processFeedbackJob(pool, ai, workerConfig, {
          feedbackId,
          projectId,
        });
        expect(out.skipped).toBe(false);
        if (!out.skipped) {
          clusterIds.add(out.cluster.clusterId);
          if (out.spikeAlert) triggeredSpike = true;
        }
      }

      // All 3 semantically equivalent checkout errors must merge into ONE pgvector cluster
      expect(clusterIds.size).toBe(1);
      expect(triggeredSpike).toBe(true);

      // Verify semantic search finds checkout errors ranked #1 above dark mode
      const searchRes = await app.request(
        `/v1/projects/${projectId}/feedbacks?q=stripe+payment+error`,
      );
      expect(searchRes.status).toBe(200);
      const searchJson = (await searchRes.json()) as {
        mode: string;
        feedbacks: Array<{ category: string; similarity: number }>;
      };
      expect(searchJson.mode).toBe('semantic');
      expect(searchJson.feedbacks[0]?.category).toBe('bug');
      expect(searchJson.feedbacks[0]?.similarity).toBeGreaterThan(0.5);

      // Verify analytics reports the spike alert correlated to v9.0.0
      const analyticsRes = await app.request(`/v1/projects/${projectId}/analytics`);
      expect(analyticsRes.status).toBe(200);
      const analytics = (await analyticsRes.json()) as {
        alerts: Array<{ releaseVersion: string; zScore: number }>;
      };
      expect(analytics.alerts.length).toBeGreaterThanOrEqual(1);
      expect(analytics.alerts[0]?.releaseVersion).toBe('v9.0.0');
      expect(analytics.alerts[0]?.zScore).toBeGreaterThanOrEqual(2.0);
    });

    it('merges two clusters atomically and enforces Redis sliding-window rate limits', async () => {
      const clustersRes = await app.request(`/v1/projects/${projectId}/clusters`);
      expect(clustersRes.status).toBe(200);
      const { clusters } = (await clustersRes.json()) as {
        clusters: Array<{ id: string; feedbackCount: number }>;
      };
      expect(clusters.length).toBeGreaterThanOrEqual(2);

      const source = clusters[1]!;
      const target = clusters[0]!;
      const expectedTotal = source.feedbackCount + target.feedbackCount;

      const mergeRes = await app.request(`/v1/clusters/${source.id}/merge`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetClusterId: target.id }),
      });
      expect(mergeRes.status).toBe(200);
      const mergeJson = (await mergeRes.json()) as {
        mergedInto: { id: string; feedbackCount: number };
      };
      expect(mergeJson.mergedInto.id).toBe(target.id);
      expect(mergeJson.mergedInto.feedbackCount).toBe(expectedTotal);

      // Verify Redis Lua sliding-window rate limiter triggers 429 on tight bucket
      const tightApp = createApp({
        pool,
        redis,
        feedbackQueue,
        config: { ...apiConfig, ingestRateLimitMax: 2, ingestRateLimitWindowSec: 30 },
      });
      const testIp = `198.51.100.${Math.floor(Math.random() * 200) + 1}`;
      for (let i = 0; i < 2; i++) {
        const ok = await tightApp.request('/v1/ingest', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: 'https://trusted.test',
            'x-forwarded-for': testIp,
          },
          body: JSON.stringify({
            projectKey: publicKey,
            text: `Rate limit probe #${i}`,
          }),
        });
        expect(ok.status).toBe(202);
      }
      const blocked = await tightApp.request('/v1/ingest', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://trusted.test',
          'x-forwarded-for': testIp,
        },
        body: JSON.stringify({
          projectKey: publicKey,
          text: 'Rate limit probe #3 should hit 429',
        }),
      });
      expect(blocked.status).toBe(429);
      expect(blocked.headers.get('X-RateLimit-Remaining')).toBe('0');
    });
  },
);
