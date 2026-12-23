import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LocalSemanticProvider } from '../../apps/worker/src/ai/local.js';
import { processFeedbackJob } from '../../apps/worker/src/processor.js';
import { processReclusterJob } from '../../apps/worker/src/recluster.js';
import { createApp } from '../../apps/api/src/app.js';
import { createTestRuntime, type TestUserSession } from './helpers.js';

const RUN_INTEGRATION = process.env.RUN_INTEGRATION === 'true';

describe.skipIf(!RUN_INTEGRATION)(
  'Layer 3 — End-to-End Pipeline: Clustering, Hybrid RRF, Merge/Split, Release Diff & Export',
  () => {
    let rt: Awaited<ReturnType<typeof createTestRuntime>>;
    let owner: TestUserSession;
    const ai = new LocalSemanticProvider();
    let projectId = '';
    let publicKey = '';
    let releaseId = '';
    const checkoutFeedbackIds: string[] = [];

    beforeAll(async () => {
      rt = await createTestRuntime();
      owner = await rt.registerUser('pipe_owner');
      const proj = await rt.createProject(owner, {
        name: `Pipeline Test ${Date.now()}`,
        allowedOrigins: ['https://trusted.test'],
      });
      projectId = proj.id;
      publicKey = proj.publicKey;

      const relRes = await rt.app.request(`/v1/projects/${projectId}/releases`, {
        method: 'POST',
        headers: owner.headers,
        body: JSON.stringify({ version: 'v9.0.0', notes: 'Major Stripe v3 checkout update' }),
      });
      expect(relRes.status).toBe(201);
      releaseId = ((await relRes.json()) as { release: { id: string } }).release.id;
    });

    afterAll(async () => {
      await rt.cleanup();
    });

    it('deduplicates idempotent ingest, clusters via pgvector with Enterprise impact, and triggers Z-score spike', async () => {
      // 1. Seed a dark mode feature request + verify idempotency replay
      const idemKey = `idem_${Date.now()}`;
      const first = await rt.app.request('/v1/ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'https://trusted.test' },
        body: JSON.stringify({
          projectKey: publicKey,
          text: 'Please add dark mode theme toggle to settings screen',
          hintCategory: 'feature',
          idempotencyKey: idemKey,
        }),
      });
      expect(first.status).toBe(202);
      const firstJson = (await first.json()) as { feedbackId: string; deduplicated: boolean };
      expect(firstJson.deduplicated).toBe(false);

      const replay = await rt.app.request('/v1/ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'https://trusted.test' },
        body: JSON.stringify({
          projectKey: publicKey,
          text: 'Please add dark mode theme toggle to settings screen',
          hintCategory: 'feature',
          idempotencyKey: idemKey,
        }),
      });
      expect(replay.status).toBe(200);
      expect(((await replay.json()) as { deduplicated: boolean }).deduplicated).toBe(true);

      await processFeedbackJob(rt.pool, ai, rt.workerConfig, {
        feedbackId: firstJson.feedbackId,
        projectId,
      });

      // 2. Submit 3 semantically similar checkout crash reports from distinct B2B users
      const texts = [
        'Stripe checkout payment crashed with ERR_STRIPE_500 server error',
        'Credit card payment failed on checkout after v9.0.0 release',
        'Cannot pay invoice at checkout, pay button throws 500 error',
      ];
      const clusterIds = new Set<string>();
      let triggeredSpike = false;

      for (let i = 0; i < texts.length; i++) {
        const res = await rt.app.request('/v1/ingest', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Origin: 'https://trusted.test' },
          body: JSON.stringify({
            projectKey: publicKey,
            text: texts[i],
            rating: 1,
            hintCategory: 'bug',
            endUser: { id: `cust_${i}`, plan: i === 0 ? 'enterprise' : 'pro' },
            context: {
              appVersion: 'v9.0.0',
              pathname: '/checkout',
              consoleErrors: [{ type: 'error', message: 'TypeError: paymentIntent is undefined' }],
            },
          }),
        });
        expect(res.status).toBe(202);
        const { feedbackId } = (await res.json()) as { feedbackId: string };
        checkoutFeedbackIds.push(feedbackId);

        const out = await processFeedbackJob(
          rt.pool,
          ai,
          rt.workerConfig,
          { feedbackId, projectId },
          { webhookQueue: rt.queues.webhookQueue, redis: rt.queues.redis },
        );
        expect(out.skipped).toBe(false);
        if (!out.skipped) {
          clusterIds.add(out.cluster.clusterId);
          if (out.spikeAlert) triggeredSpike = true;
        }
      }

      expect(clusterIds.size).toBe(1);
      expect(triggeredSpike).toBe(true);

      // 3. Verify Hybrid RRF Search (FTS + pgvector) ranks exact token & semantic match #1
      const searchRes = await rt.app.request(
        `/v1/projects/${projectId}/feedbacks?q=ERR_STRIPE_500+payment&hasErrors=true`,
        { headers: owner.headers },
      );
      expect(searchRes.status).toBe(200);
      const searchJson = (await searchRes.json()) as {
        mode: string;
        feedbacks: Array<{
          rawText: string;
          rrfScore: number;
          ftsRank: number;
          vectorRank: number;
          similarity: number;
        }>;
      };
      expect(searchJson.mode).toBe('hybrid_rrf');
      expect(searchJson.feedbacks[0]?.rawText).toContain('ERR_STRIPE_500');
      expect(searchJson.feedbacks[0]?.rrfScore).toBeGreaterThan(0);
      expect(searchJson.feedbacks[0]?.ftsRank).toBe(1);

      // 4. Verify analytics correlates spike to v9.0.0
      const analyticsRes = await rt.app.request(`/v1/projects/${projectId}/analytics`, {
        headers: owner.headers,
      });
      expect(analyticsRes.status).toBe(200);
      const analytics = (await analyticsRes.json()) as {
        alerts: Array<{ releaseVersion: string; zScore: number }>;
      };
      expect(analytics.alerts.length).toBeGreaterThanOrEqual(1);
      expect(analytics.alerts[0]?.releaseVersion).toBe('v9.0.0');
    });

    it('supports cluster split/reassign, atomic merge, release regression diff, CSV/JSON export, recluster & 429 rate limits', async () => {
      // Split one checkout feedback into a brand-new standalone cluster
      const splitRes = await rt.app.request(`/v1/feedbacks/${checkoutFeedbackIds[0]}/reassign`, {
        method: 'POST',
        headers: owner.headers,
        body: JSON.stringify({
          targetClusterId: null,
          newClusterTitle: 'Isolated Stripe 500 Incident',
        }),
      });
      expect(splitRes.status).toBe(200);
      const splitData = (await splitRes.json()) as {
        createdNewCluster: boolean;
        nextClusterId: string;
        oldClusterId: string;
      };
      expect(splitData.createdNewCluster).toBe(true);
      expect(splitData.nextClusterId).not.toBe(splitData.oldClusterId);

      // Merge the split cluster back into the original cluster atomically
      const mergeRes = await rt.app.request(`/v1/clusters/${splitData.nextClusterId}/merge`, {
        method: 'POST',
        headers: owner.headers,
        body: JSON.stringify({ targetClusterId: splitData.oldClusterId }),
      });
      expect(mergeRes.status).toBe(200);
      const mergeJson = (await mergeRes.json()) as { mergedInto: { feedbackCount: number } };
      expect(mergeJson.mergedInto.feedbackCount).toBe(3);

      // Release Regression Diff
      const diffRes = await rt.app.request(
        `/v1/projects/${projectId}/releases/${releaseId}/diff`,
        { headers: owner.headers },
      );
      expect(diffRes.status).toBe(200);
      const diff = (await diffRes.json()) as {
        after: { total: number; bugs: number };
        topClusters: Array<{ reportsInRelease: number }>;
      };
      expect(diff.after.bugs).toBeGreaterThanOrEqual(3);
      expect(diff.topClusters.length).toBeGreaterThanOrEqual(1);

      // CSV & JSON Exports
      const csvRes = await rt.app.request(`/v1/projects/${projectId}/feedbacks/export?format=csv`, {
        headers: owner.headers,
      });
      expect(csvRes.status).toBe(200);
      const csvText = await csvRes.text();
      expect(csvText).toContain('id,createdAt,category');
      expect(csvText).toContain('ERR_STRIPE_500');

      const jsonExpRes = await rt.app.request(
        `/v1/projects/${projectId}/feedbacks/export?format=json`,
        { headers: owner.headers },
      );
      expect(jsonExpRes.status).toBe(200);
      const jsonExp = (await jsonExpRes.json()) as { count: number };
      expect(jsonExp.count).toBeGreaterThanOrEqual(4);

      // Re-cluster job runs cleanly
      const reclusterOut = await processReclusterJob(
        rt.pool,
        rt.queues.redis,
        rt.workerConfig.clusterSimilarityThreshold,
        { projectId, similarityThreshold: 0.58 },
      );
      expect(reclusterOut.processedCount).toBeGreaterThanOrEqual(4);

      // Redis sliding-window rate limiter enforces 429 on tight bucket
      const tightApp = createApp({
        pool: rt.pool,
        redis: rt.queues.redis,
        feedbackQueue: rt.queues.feedbackQueue,
        webhookQueue: rt.queues.webhookQueue,
        reclusterQueue: rt.queues.reclusterQueue,
        config: { ...rt.apiConfig, ingestRateLimitMax: 2, ingestRateLimitWindowSec: 30 },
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
          body: JSON.stringify({ projectKey: publicKey, text: `Rate limit probe #${i}` }),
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
        body: JSON.stringify({ projectKey: publicKey, text: 'Rate limit probe #3 should 429' }),
      });
      expect(blocked.status).toBe(429);
      expect(blocked.headers.get('X-RateLimit-Remaining')).toBe('0');
    });
  },
);
