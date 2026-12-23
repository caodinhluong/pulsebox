import type pg from 'pg';
import type { Queue } from 'bullmq';
import {
  detectSpike,
  type FeedbackCategory,
  type WebhookDeliveryJobData,
  type WebhookFormat,
} from '@pulsebox/shared';

export interface SpikeCheckParams {
  projectId: string;
  clusterId: string;
  clusterTitle: string;
  category: FeedbackCategory;
  appVersion?: string | null;
  windowMinutes: number;
  minEvents: number;
  zThreshold: number;
  webhookQueue?: Queue<WebhookDeliveryJobData>;
}

export interface TriggeredSpikeAlert {
  id: string;
  title: string;
  zScore: number;
  ratio: number;
  currentCount: number;
  baselineMean: number;
  releaseVersion?: string | null;
  webhookDeliveryId?: string | null;
}

/**
 * Evaluates rolling-window feedback velocity against per-project alert_rules (or fallback config),
 * records deduplicated spike alerts, and enqueues reliable HMAC-signed webhook delivery jobs.
 */
export async function checkAndRecordSpike(
  pool: pg.Pool,
  params: SpikeCheckParams,
): Promise<TriggeredSpikeAlert | null> {
  if (params.category === 'praise') {
    return null;
  }

  // Resolve matching enabled project alert rule (if any)
  const ruleRes = await pool.query<{
    id: string;
    categories: string[];
    window_minutes: number;
    min_events: number;
    z_threshold: number;
  }>(
    `SELECT id, categories, window_minutes, min_events, z_threshold
     FROM alert_rules
     WHERE project_id = $1 AND enabled = TRUE
     ORDER BY created_at ASC`,
    [params.projectId],
  );

  const matchingRule = ruleRes.rows.find((r) =>
    Array.isArray(r.categories) ? r.categories.includes(params.category) : true,
  );

  // If project explicitly defines rules and none match this category, skip
  if (ruleRes.rows.length > 0 && !matchingRule) {
    return null;
  }

  const windowMinutes = matchingRule?.window_minutes ?? params.windowMinutes;
  const minEvents = matchingRule?.min_events ?? params.minEvents;
  const zThreshold = matchingRule?.z_threshold ?? params.zThreshold;
  const ruleId = matchingRule?.id ?? null;

  // Cooldown: skip if an alert was already fired for this cluster within the active window
  const recentAlert = await pool.query<{ id: string }>(
    `SELECT id FROM spike_alerts
     WHERE project_id = $1
       AND cluster_id = $2
       AND triggered_at >= NOW() - ($3 * INTERVAL '1 minute')
     LIMIT 1`,
    [params.projectId, params.clusterId, windowMinutes],
  );
  if (recentAlert.rows.length > 0) {
    return null;
  }

  const bucketsRes = await pool.query<{ bucket: number; cnt: number }>(
    `SELECT FLOOR(EXTRACT(EPOCH FROM (NOW() - created_at)) / ($3 * 60))::int AS bucket,
            COUNT(*)::int AS cnt
     FROM feedbacks
     WHERE project_id = $1
       AND cluster_id = $2
       AND created_at >= NOW() - (($3 * 13) * INTERVAL '1 minute')
     GROUP BY bucket`,
    [params.projectId, params.clusterId, windowMinutes],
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
    minEvents,
    zThreshold,
  });

  if (!detection.isSpike) {
    return null;
  }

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

  const insertRes = await pool.query<{ id: string }>(
    `INSERT INTO spike_alerts
      (project_id, cluster_id, release_id, rule_id, title, category, baseline_mean, current_count, z_score, ratio, webhook_delivered)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, FALSE)
     RETURNING id`,
    [
      params.projectId,
      params.clusterId,
      releaseId,
      ruleId,
      title,
      params.category,
      detection.baselineMean,
      currentWindowCount,
      detection.zScore,
      detection.ratio,
    ],
  );
  const alertId = insertRes.rows[0]!.id;

  // Enqueue reliable HMAC-signed webhook delivery onto BullMQ queue
  let webhookDeliveryId: string | null = null;
  const projRes = await pool.query<{
    name: string;
    webhook_url: string | null;
    webhook_secret: string;
    webhook_format: WebhookFormat;
  }>(
    `SELECT name, webhook_url, webhook_secret, webhook_format FROM projects WHERE id = $1`,
    [params.projectId],
  );
  const proj = projRes.rows[0];

  if (proj?.webhook_url) {
    const payload = {
      event: 'pulsebox.spike_detected' as const,
      projectId: params.projectId,
      projectName: proj.name,
      clusterId: params.clusterId,
      releaseVersion,
      title,
      category: params.category,
      metrics: {
        currentCount: currentWindowCount,
        baselineMean: detection.baselineMean,
        zScore: detection.zScore,
        ratio: detection.ratio,
      },
      triggeredAt: new Date().toISOString(),
    };

    const delIns = await pool.query<{ id: string }>(
      `INSERT INTO webhook_deliveries (project_id, alert_id, event_type, target_url, format, payload_json, status)
       VALUES ($1, $2, 'pulsebox.spike_detected', $3, $4, $5::jsonb, 'queued')
       RETURNING id`,
      [params.projectId, alertId, proj.webhook_url, proj.webhook_format, JSON.stringify(payload)],
    );
    webhookDeliveryId = delIns.rows[0]!.id;

    if (params.webhookQueue) {
      await params.webhookQueue.add(
        'deliver-webhook',
        {
          deliveryId: webhookDeliveryId,
          projectId: params.projectId,
          alertId,
          url: proj.webhook_url,
          format: proj.webhook_format,
          secret: proj.webhook_secret,
          payload,
        },
        { jobId: `wh_${webhookDeliveryId}` },
      );
    }
  }

  return {
    id: alertId,
    title,
    zScore: detection.zScore,
    ratio: detection.ratio,
    currentCount: currentWindowCount,
    baselineMean: detection.baselineMean,
    releaseVersion,
    webhookDeliveryId,
  };
}
