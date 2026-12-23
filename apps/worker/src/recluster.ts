import type pg from 'pg';
import type { Redis } from 'ioredis';
import {
  PUBSUB_CHANNEL_PREFIX,
  parsePgVector,
  type FeedbackCategory,
  type ReclusterJobData,
  type UrgencyLevel,
} from '@pulsebox/shared';
import { assignToSemanticCluster } from './clustering.js';

export async function processReclusterJob(
  pool: pg.Pool,
  redis: Redis | null,
  defaultThreshold: number,
  jobData: ReclusterJobData,
): Promise<{ projectId: string; processedCount: number; clustersCount: number }> {
  const threshold = jobData.similarityThreshold ?? defaultThreshold;

  const fbRes = await pool.query<{
    id: string;
    category: FeedbackCategory;
    urgency: UrgencyLevel;
    sentiment_score: number;
    summary: string;
    tags: string[];
    embedding: string;
    ai_provider: string | null;
    raw_text: string;
  }>(
    `SELECT id, COALESCE(category, 'bug') AS category, COALESCE(urgency, 'medium') AS urgency,
            COALESCE(sentiment_score, 0) AS sentiment_score, COALESCE(summary, raw_text) AS summary,
            tags, embedding::text AS embedding, ai_provider, raw_text
     FROM feedbacks
     WHERE project_id = $1 AND status = 'processed' AND embedding IS NOT NULL
     ORDER BY created_at ASC`,
    [jobData.projectId],
  );

  // Detach feedbacks and remove empty non-public clusters before re-running clustering
  await pool.query(`UPDATE feedbacks SET cluster_id = NULL WHERE project_id = $1`, [
    jobData.projectId,
  ]);
  await pool.query(`DELETE FROM feedback_clusters WHERE project_id = $1`, [jobData.projectId]);

  const clusters = new Set<string>();
  for (const fb of fbRes.rows) {
    const res = await assignToSemanticCluster(pool, {
      feedbackId: fb.id,
      projectId: jobData.projectId,
      analysis: {
        category: fb.category,
        urgency: fb.urgency,
        sentimentScore: fb.sentiment_score,
        summary: fb.summary,
        suggestedTitle: fb.summary.slice(0, 120),
        tags: Array.isArray(fb.tags) ? fb.tags : [],
      },
      embedding: parsePgVector(fb.embedding),
      aiProviderName: fb.ai_provider || 'local',
      similarityThreshold: threshold,
    });
    clusters.add(res.clusterId);
  }

  if (redis) {
    await redis
      .publish(
        `${PUBSUB_CHANNEL_PREFIX}${jobData.projectId}`,
        JSON.stringify({
          type: 'recluster.completed',
          projectId: jobData.projectId,
          timestamp: new Date().toISOString(),
          data: { processedCount: fbRes.rows.length, clustersCount: clusters.size },
        }),
      )
      .catch(() => {});
  }

  return {
    projectId: jobData.projectId,
    processedCount: fbRes.rows.length,
    clustersCount: clusters.size,
  };
}
