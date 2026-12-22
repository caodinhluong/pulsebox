import type pg from 'pg';
import { detectSpike, type FeedbackCategory } from '@pulsebox/shared';

export interface SpikeCheckParams {
  projectId: string;
  clusterId: string;
  clusterTitle: string;
  category: FeedbackCategory;
  appVersion?: string | null;
  windowMinutes: number;
  minEvents: number;
  zThreshold: number;
}

export interface TriggeredSpikeAlert {
  id: string;
  title: string;
  zScore: number;
  ratio: number;
  currentCount: number;
  baselineMean: number;
  releaseVersion?: string | null;
}

/**
 * Evaluates rolling-window feedback velocity for the affected cluster and fires a
 * post-release spike alert (with cooldown deduplication & optional webhook delivery).
 */
export async function checkAndRecordSpike(
  pool: pg.Pool,
  params: SpikeCheckParams,
): Promise<TriggeredSpikeAlert | null> {
  if (params.category === 'praise') {
    return null;
  }

  // Cooldown: skip if an unacknowledged alert was already fired for this cluster within the current window
  const recentAlert = await pool.query<{ id: string }>(
    `SELECT id FROM spike_alerts
     WHERE project_id = $1
       AND cluster_id = $2
       AND triggered_at >= NOW() - ($3 * INTERVAL '1 minute')
     LIMIT 1`,
    [params.projectId, params.clusterId, params.windowMinutes],
  );
  if (recentAlert.rows.length > 0) {
    return null;
  }

  // Bucket counts across the last 13 rolling windows (bucket 0 = current window, buckets 1..12 = baseline)
  const bucketsRes = await pool.query<{ bucket: number; cnt: number }>(
    `SELECT FLOOR(EXTRACT(EPOCH FROM (NOW() - created_at)) / ($3 * 60))::int AS bucket,
            COUNT(*)::int AS cnt
     FROM feedbacks
     WHERE project_id = $1
       AND cluster_id = $2
       AND created_at >= NOW() - (($3 * 13) * INTERVAL '1 minute')
     GROUP BY bucket`,
    [params.projectId, params.clusterId, params.windowMinutes],
  );

  const countByBucket = new Map<number, number>();
  for (const row of bucketsRes.rows) {
    countByBucket.set(row.bucket, row.cnt);
  }

  const currentWindowCount = countByBucket.get(0) ?? 0;
  const baselineCounts: number[] = [];
  for (let b = 1; b <= 12; b++) {
    baselineCounts.push(countByBucket.get(b) ?? 0);
  }

  const detection = detectSpike({
    currentWindowCount,
    baselineCounts,
    minEvents: params.minEvents,
    zThreshold: params.zThreshold,
  });

  if (!detection.isSpike) {
    return null;
  }

  // Correlate with matching appVersion or most recent release within 72h
  let releaseId: string | null = null;
  let releaseVersion: string | null = null;

  if (params.appVersion) {
    const relRes = await pool.query<{ id: string; version: string }>(
      `SELECT id, version FROM releases WHERE project_id = $1 AND version = $2 LIMIT 1`,
      [params.projectId, params.appVersion],
    );
    if (relRes.rows[0]) {
      releaseId = relRes.rows[0].id;
      releaseVersion = relRes.rows[0].version;
    }
  }
  if (!releaseId) {
    const latestRel = await pool.query<{ id: string; version: string }>(
      `SELECT id, version FROM releases
       WHERE project_id = $1 AND released_at >= NOW() - INTERVAL '72 hours'
       ORDER BY released_at DESC
       LIMIT 1`,
      [params.projectId],
    );
    if (latestRel.rows[0]) {
      releaseId = latestRel.rows[0].id;
      releaseVersion = latestRel.rows[0].version;
    }
  }

  const title = releaseVersion
    ? `${params.category.toUpperCase()} spike after ${releaseVersion}: ${params.clusterTitle}`
    : `${params.category.toUpperCase()} velocity spike: ${params.clusterTitle}`;

  // Optional webhook dispatch
  let webhookDelivered = false;
  const projRes = await pool.query<{ webhook_url: string | null; name: string }>(
    `SELECT webhook_url, name FROM projects WHERE id = $1`,
    [params.projectId],
  );
  const webhookUrl = projRes.rows[0]?.webhook_url;

  if (webhookUrl) {
    try {
      const resp = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          event: 'pulsebox.spike_detected',
          project: projRes.rows[0]?.name,
          clusterId: params.clusterId,
          releaseVersion,
          title,
          metrics: {
            currentCount: currentWindowCount,
            baselineMean: detection.baselineMean,
            zScore: detection.zScore,
            ratio: detection.ratio,
          },
          triggeredAt: new Date().toISOString(),
        }),
        signal: AbortSignal.timeout(5000),
      });
      webhookDelivered = resp.ok;
    } catch {
      webhookDelivered = false;
    }
  }

  const insertRes = await pool.query<{ id: string }>(
    `INSERT INTO spike_alerts
      (project_id, cluster_id, release_id, title, category, baseline_mean, current_count, z_score, ratio, webhook_delivered)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     RETURNING id`,
    [
      params.projectId,
      params.clusterId,
      releaseId,
      title,
      params.category,
      detection.baselineMean,
      currentWindowCount,
      detection.zScore,
      detection.ratio,
      webhookDelivered,
    ],
  );

  return {
    id: insertRes.rows[0]!.id,
    title,
    zScore: detection.zScore,
    ratio: detection.ratio,
    currentCount: currentWindowCount,
    baselineMean: detection.baselineMean,
    releaseVersion,
  };
}
