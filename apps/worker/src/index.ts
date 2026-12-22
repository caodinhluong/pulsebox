import pg from 'pg';
import { Worker } from 'bullmq';
import {
  FEEDBACK_QUEUE_NAME,
  type FeedbackAnalysisJobData,
} from '@pulsebox/shared';
import { loadWorkerConfig } from './config.js';
import { createAIProvider } from './ai/factory.js';
import { processFeedbackJob } from './processor.js';

async function main() {
  const config = loadWorkerConfig();
  const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10 });
  const ai = createAIProvider(config);

  console.log(
    `[pulsebox-worker] Starting BullMQ consumer on queue="${FEEDBACK_QUEUE_NAME}" | ai="${ai.name}" | similarityThreshold=${config.clusterSimilarityThreshold}`,
  );

  const worker = new Worker<FeedbackAnalysisJobData>(
    FEEDBACK_QUEUE_NAME,
    async (job) => {
      const result = await processFeedbackJob(pool, ai, config, job.data);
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

  worker.on('failed', (job, err) => {
    console.error(`[pulsebox-worker] Job ${job?.id} failed:`, err.message);
  });

  const shutdown = async () => {
    await worker.close();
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
