import { Redis } from 'ioredis';
import { Queue } from 'bullmq';
import {
  FEEDBACK_QUEUE_NAME,
  type FeedbackAnalysisJobData,
} from '@pulsebox/shared';

export function createQueueClient(redisUrl: string) {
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

  return { redis, feedbackQueue };
}
