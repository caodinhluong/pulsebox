import type pg from 'pg';
import {
  computeImpactScore,
  formatPgVector,
  parsePgVector,
  updateRunningCentroid,
  type AIAnalysisResult,
  type UrgencyLevel,
} from '@pulsebox/shared';

export interface ClusterAssignmentResult {
  clusterId: string;
  clusterTitle: string;
  createdNew: boolean;
  similarity: number;
  impactScore: number;
}

/**
 * Assigns an analyzed feedback to the closest semantic cluster using pgvector `<=>`
 * cosine distance inside a transaction with row-level locking (`FOR UPDATE`) so
 * concurrent workers safely update the running centroid and impact score.
 */
export async function assignToSemanticCluster(
  pool: pg.Pool,
  params: {
    feedbackId: string;
    projectId: string;
    analysis: AIAnalysisResult;
    embedding: number[];
    aiProviderName: string;
    similarityThreshold: number;
  },
): Promise<ClusterAssignmentResult> {
  const vecLiteral = formatPgVector(params.embedding);
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // Find nearest non-ignored cluster in the same project & category
    const nearestRes = await client.query<{
      id: string;
      title: string;
      centroid: string;
      feedback_count: number;
      tags: string[];
      similarity: number;
    }>(
      `SELECT id, title, centroid::text AS centroid, feedback_count, tags,
              (1 - (centroid <=> $2::vector))::real AS similarity
       FROM feedback_clusters
       WHERE project_id = $1
         AND category = $3
         AND status NOT IN ('resolved', 'ignored')
       ORDER BY centroid <=> $2::vector ASC
       LIMIT 1
       FOR UPDATE`,
      [params.projectId, vecLiteral, params.analysis.category],
    );

    const candidate = nearestRes.rows[0];
    let clusterId: string;
    let clusterTitle: string;
    let createdNew = false;
    let similarity = 1.0;

    if (candidate && candidate.similarity >= params.similarityThreshold) {
      clusterId = candidate.id;
      clusterTitle = candidate.title;
      similarity = Number(candidate.similarity.toFixed(3));

      const oldCentroid = parsePgVector(candidate.centroid);
      const nextCentroid = updateRunningCentroid(
        oldCentroid,
        candidate.feedback_count,
        params.embedding,
      );

      // Update feedback record first so aggregate query includes it
      await client.query(
        `UPDATE feedbacks
         SET cluster_id = $1,
             category = $2,
             urgency = $3,
             sentiment_score = $4,
             summary = $5,
             tags = $6::jsonb,
             embedding = $7::vector,
             status = 'processed',
             ai_provider = $8,
             processed_at = NOW()
         WHERE id = $9`,
        [
          clusterId,
          params.analysis.category,
          params.analysis.urgency,
          params.analysis.sentimentScore,
          params.analysis.summary,
          JSON.stringify(params.analysis.tags),
          vecLiteral,
          params.aiProviderName,
          params.feedbackId,
        ],
      );

      const statsRes = await client.query<{
        cnt: number;
        avg_sent: number;
        recent_24h: number;
        with_errors: number;
        urgencies: Record<string, number>;
      }>(
        `SELECT COUNT(*)::int AS cnt,
                COALESCE(AVG(sentiment_score), 0)::real AS avg_sent,
                COUNT(*) FILTER (WHERE created_at >= NOW() - INTERVAL '24 hours')::int AS recent_24h,
                COUNT(*) FILTER (WHERE jsonb_array_length(COALESCE(context_json->'consoleErrors', '[]'::jsonb)) > 0)::int AS with_errors,
                jsonb_build_object(
                  'critical', COUNT(*) FILTER (WHERE urgency = 'critical'),
                  'high', COUNT(*) FILTER (WHERE urgency = 'high'),
                  'medium', COUNT(*) FILTER (WHERE urgency = 'medium'),
                  'low', COUNT(*) FILTER (WHERE urgency = 'low')
                ) AS urgencies
         FROM feedbacks
         WHERE cluster_id = $1`,
        [clusterId],
      );

      const st = statsRes.rows[0]!;
      const impactScore = computeImpactScore({
        count: st.cnt,
        avgSentiment: st.avg_sent,
        urgencyCounts: st.urgencies as Partial<Record<UrgencyLevel, number>>,
        recent24hCount: st.recent_24h,
        withConsoleErrorsCount: st.with_errors,
      });

      const mergedTags = Array.from(
        new Set([...(candidate.tags || []), ...params.analysis.tags]),
      ).slice(0, 6);

      await client.query(
        `UPDATE feedback_clusters
         SET centroid = $1::vector,
             feedback_count = $2,
             avg_sentiment = $3,
             impact_score = $4,
             tags = $5::jsonb,
             last_seen_at = NOW(),
             updated_at = NOW()
         WHERE id = $6`,
        [
          formatPgVector(nextCentroid),
          st.cnt,
          Math.round(st.avg_sent * 100) / 100,
          impactScore,
          JSON.stringify(mergedTags),
          clusterId,
        ],
      );

      await client.query('COMMIT');
      return { clusterId, clusterTitle, createdNew, similarity, impactScore };
    }

    // Create a brand-new semantic cluster
    createdNew = true;
    clusterTitle = params.analysis.suggestedTitle;

    const fbCtxRes = await client.query<{ has_err: boolean }>(
      `SELECT jsonb_array_length(COALESCE(context_json->'consoleErrors', '[]'::jsonb)) > 0 AS has_err
       FROM feedbacks WHERE id = $1`,
      [params.feedbackId],
    );
    const hasErr = fbCtxRes.rows[0]?.has_err ? 1 : 0;

    const initialImpact = computeImpactScore({
      count: 1,
      avgSentiment: params.analysis.sentimentScore,
      urgencyCounts: { [params.analysis.urgency]: 1 },
      recent24hCount: 1,
      withConsoleErrorsCount: hasErr,
    });

    const newClusterRes = await client.query<{ id: string }>(
      `INSERT INTO feedback_clusters
        (project_id, title, summary, category, status, centroid, feedback_count, avg_sentiment, impact_score, tags)
       VALUES ($1, $2, $3, $4, 'open', $5::vector, 1, $6, $7, $8::jsonb)
       RETURNING id`,
      [
        params.projectId,
        clusterTitle,
        params.analysis.summary,
        params.analysis.category,
        vecLiteral,
        params.analysis.sentimentScore,
        initialImpact,
        JSON.stringify(params.analysis.tags),
      ],
    );

    clusterId = newClusterRes.rows[0]!.id;

    await client.query(
      `UPDATE feedbacks
       SET cluster_id = $1,
           category = $2,
           urgency = $3,
           sentiment_score = $4,
           summary = $5,
           tags = $6::jsonb,
           embedding = $7::vector,
           status = 'processed',
           ai_provider = $8,
           processed_at = NOW()
       WHERE id = $9`,
      [
        clusterId,
        params.analysis.category,
        params.analysis.urgency,
        params.analysis.sentimentScore,
        params.analysis.summary,
        JSON.stringify(params.analysis.tags),
        vecLiteral,
        params.aiProviderName,
        params.feedbackId,
      ],
    );

    await client.query('COMMIT');
    return {
      clusterId,
      clusterTitle,
      createdNew,
      similarity: 1.0,
      impactScore: initialImpact,
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
