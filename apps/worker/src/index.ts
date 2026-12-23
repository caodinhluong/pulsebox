import pg from 'pg';
import { Redis } from 'ioredis';
import { Queue, Worker } from 'bullmq';
import {
  FEEDBACK_QUEUE_NAME,
  RECLUSTER_QUEUE_NAME,
  WEBHOOK_QUEUE_NAME,
  type FeedbackAnalysisJobData,
  type ReclusterJobData,
  type WebhookDeliveryJobData,
} from '@pulsebox/shared';
import { loadWorkerConfig } from './config.js';
import { createAIProvider } from './ai/factory.js';
import { processFeedbackJob } from './processor.js';
import { processWebhookDeliveryJob } from './webhook.js';
import { processReclusterJob } from './recluster.js';

async function main() {
  const config = loadWorkerConfig();
  const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 12 });
  const redis = new Redis(config.redisUrl, { maxRetriesPerRequest: null });
  const webhookQueue = new Queue<WebhookDeliveryJobData>(WEBHOOK_QUEUE_NAME, {
    connection: { url: config.redisUrl },
    defaultJobOptions: {
      attempts: 5,
      backoff: { type: 'exponential', delay: 1000 },
      removeOnComplete: { count: 500 },
      removeOnFail: { count: 200 },
    },
  });
  const ai = createAIProvider(config);

  console.log(
    `[pulsebox-worker] v2.0 starting consumers: feedback="${FEEDBACK_QUEUE_NAME}", webhook="${WEBHOOK_QUEUE_NAME}", recluster="${RECLUSTER_QUEUE_NAME}" | ai="${ai.name}"`,
  );

  const feedbackWorker = new Worker<FeedbackAnalysisJobData>(
    FEEDBACK_QUEUE_NAME,
    async (job) => {
      const result = await processFeedbackJob(pool, ai, config, job.data, {
        redis,
        webhookQueue,
      });
      if (!result.skipped) {
        console.log(
          `[pulsebox-worker] Processed ${result.feedbackId} -> cluster=${result.cluster.clusterId} (${result.cluster.createdNew ? 'NEW' : `sim=${result.cluster.similarity}`}) | impact=${result.cluster.impactScore}${result.spikeAlert ? ` | SPIKE z=${result.spikeAlert.zScore}` : ''}`,
        );
      }
      return result;
    },
    {
      connection: { url: config.redisUrl },
      concurrency: config.concurrency,
    },
  );

  const webhookWorker = new Worker<WebhookDeliveryJobData>(
    WEBHOOK_QUEUE_NAME,
    async (job) => {
      const res = await processWebhookDeliveryJob(pool, redis, job.data);
      console.log(
        `[pulsebox-worker] Webhook ${res.deliveryId} delivered HTTP ${res.httpStatus} in ${res.latencyMs}ms`,
      );
      return res;
    },
    {
      connection: { url: config.redisUrl },
      concurrency: 4,
    },
  );

  const reclusterWorker = new Worker<ReclusterJobData>(
    RECLUSTER_QUEUE_NAME,
    async (job) => {
      const res = await processReclusterJob(
        pool,
        redis,
        config.clusterSimilarityThreshold,
        job.data,
      );
      console.log(
        `[pulsebox-worker] Reclustered project=${res.projectId}: ${res.processedCount} feedbacks -> ${res.clustersCount} clusters`,
      );
      return res;
    },
    {
      connection: { url: config.redisUrl },
      concurrency: 1,
    },
  );

  feedbackWorker.on('failed', (job, err) => {
    console.error(`[pulsebox-worker] Feedback job ${job?.id} failed:`, err.message);
  });
  webhookWorker.on('failed', (job, err) => {
    console.error(`[pulsebox-worker] Webhook job ${job?.id} failed:`, err.message);
  });

  const shutdown = async () => {
    await Promise.all([
      feedbackWorker.close(),
      webhookWorker.close(),
      reclusterWorker.close(),
      webhookQueue.close(),
    ]);
    await redis.quit();
    await pool.end();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[pulsebox-worker] Fatal startup error:', err);
  process.exit(1);
});
