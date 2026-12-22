import type pg from 'pg';
import type {
  AIAnalysisResult,
  FeedbackAnalysisJobData,
  FeedbackCategory,
  FeedbackContext,
} from '@pulsebox/shared';
import type { AIProvider } from './ai/types.js';
import type { WorkerConfig } from './config.js';
import { assignToSemanticCluster, type ClusterAssignmentResult } from './clustering.js';
import { checkAndRecordSpike, type TriggeredSpikeAlert } from './spike.js';

export type ProcessFeedbackResult =
  | { skipped: true; reason: string }
  | {
      skipped: false;
      feedbackId: string;
      analysis: AIAnalysisResult;
      cluster: ClusterAssignmentResult;
      spikeAlert: TriggeredSpikeAlert | null;
    };

export async function processFeedbackJob(
  pool: pg.Pool,
  ai: AIProvider,
  config: WorkerConfig,
  jobData: FeedbackAnalysisJobData,
): Promise<ProcessFeedbackResult> {
  const fbRes = await pool.query<{
    id: string;
    project_id: string;
    raw_text: string;
    rating: number | null;
    hint_category: FeedbackCategory | null;
    context_json: FeedbackContext | null;
    app_version: string | null;
    status: string;
  }>(
    `SELECT id, project_id, raw_text, rating, hint_category, context_json, app_version, status
     FROM feedbacks
     WHERE id = $1`,
    [jobData.feedbackId],
  );

  const feedback = fbRes.rows[0];
  if (!feedback) {
    return { skipped: true, reason: 'feedback_not_found' };
  }
  if (feedback.status === 'processed') {
    return { skipped: true, reason: 'already_processed' };
  }

  try {
    // 1. Classify + Sentiment + Urgency + Embed
    const [analysis, embedding] = await Promise.all([
      ai.analyzeFeedback({
        text: feedback.raw_text,
        rating: feedback.rating,
        hintCategory: feedback.hint_category,
        context: feedback.context_json,
      }),
      ai.embedText(feedback.raw_text),
    ]);

    // 2. Incremental pgvector semantic clustering with FOR UPDATE centroid locking
    const clusterResult = await assignToSemanticCluster(pool, {
      feedbackId: feedback.id,
      projectId: feedback.project_id,
      analysis,
      embedding,
      aiProviderName: ai.name,
      similarityThreshold: config.clusterSimilarityThreshold,
    });

    // 3. Rolling-window Z-score post-release spike detection
    const spikeAlert = await checkAndRecordSpike(pool, {
      projectId: feedback.project_id,
      clusterId: clusterResult.clusterId,
      clusterTitle: clusterResult.clusterTitle,
      category: analysis.category,
      appVersion: feedback.app_version,
      windowMinutes: config.spikeWindowMinutes,
      minEvents: config.spikeMinEvents,
      zThreshold: config.spikeZThreshold,
    });

    return {
      skipped: false,
      feedbackId: feedback.id,
      analysis,
      cluster: clusterResult,
      spikeAlert,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown worker error';
    await pool.query(
      `UPDATE feedbacks SET status = 'failed', error_message = $1 WHERE id = $2`,
      [message.slice(0, 500), feedback.id],
    );
    throw err;
  }
}
