import { Redis } from 'ioredis';
import { Queue } from 'bullmq';
import {
  FEEDBACK_QUEUE_NAME,
  PUBSUB_CHANNEL_PREFIX,
  RECLUSTER_QUEUE_NAME,
  WEBHOOK_QUEUE_NAME,
  type FeedbackAnalysisJobData,
  type LiveProjectEvent,
  type ReclusterJobData,
  type WebhookDeliveryJobData,
} from '@pulsebox/shared';

export interface QueueClients {
  redis: Redis;
  feedbackQueue: Queue<FeedbackAnalysisJobData>;
  webhookQueue: Queue<WebhookDeliveryJobData>;
  reclusterQueue: Queue<ReclusterJobData>;
}

export function createQueueClient(redisUrl: string): QueueClients {
  const redis = new Redis(redisUrl, {
    maxRetriesPerRequest: null,
  });

  const feedbackQueue = new Queue<FeedbackAnalysisJobData>(FEEDBACK_QUEUE_NAME, {
    connection: { url: redisUrl },
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 1500 },
      removeOnComplete: { count: 500 },
      removeOnFail: { count: 200 },
    },
  });

  const webhookQueue = new Queue<WebhookDeliveryJobData>(WEBHOOK_QUEUE_NAME, {
    connection: { url: redisUrl },
    defaultJobOptions: {
      attempts: 5,
      backoff: { type: 'exponential', delay: 1000 },
      removeOnComplete: { count: 500 },
      removeOnFail: { count: 200 },
    },
  });

  const reclusterQueue = new Queue<ReclusterJobData>(RECLUSTER_QUEUE_NAME, {
    connection: { url: redisUrl },
    defaultJobOptions: {
      attempts: 2,
      backoff: { type: 'exponential', delay: 2000 },
      removeOnComplete: { count: 100 },
      removeOnFail: { count: 100 },
    },
  });

  return { redis, feedbackQueue, webhookQueue, reclusterQueue };
}

export async function publishProjectEvent(
  redis: Redis | null | undefined,
  event: LiveProjectEvent,
): Promise<void> {
  if (!redis) return;
  try {
    await redis.publish(
      `${PUBSUB_CHANNEL_PREFIX}${event.projectId}`,
      JSON.stringify(event),
    );
  } catch {
    // Non-fatal: SSE broadcast should never fail primary write/worker execution
  }
}
