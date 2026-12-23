import type pg from 'pg';
import type { Redis } from 'ioredis';
import {
  PUBSUB_CHANNEL_PREFIX,
  formatWebhookBody,
  signWebhookPayload,
  type SpikeWebhookPayload,
  type WebhookDeliveryJobData,
} from '@pulsebox/shared';

export interface WebhookExecutionResult {
  deliveryId: string;
  delivered: boolean;
  httpStatus: number | null;
  latencyMs: number;
}

/**
 * Delivers an HMAC-SHA256 signed webhook formatted for Generic JSON, Slack, or Discord.
 * Records every attempt in `webhook_deliveries` and throws on non-2xx so BullMQ retries
 * with exponential backoff.
 */
export async function processWebhookDeliveryJob(
  pool: pg.Pool,
  redis: Redis | null,
  jobData: WebhookDeliveryJobData,
): Promise<WebhookExecutionResult> {
  const formatted = formatWebhookBody(
    jobData.format,
    jobData.payload as unknown as SpikeWebhookPayload,
  );
  const rawBody = JSON.stringify(formatted);
  const signature = signWebhookPayload(jobData.secret, rawBody);

  const startedAt = Date.now();
  let httpStatus: number | null = null;
  let errorMsg: string | null = null;

  try {
    const resp = await fetch(jobData.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'PulseBox-Webhook/2.0',
        'X-PulseBox-Signature': signature,
        'X-PulseBox-Delivery': jobData.deliveryId,
      },
      body: rawBody,
      signal: AbortSignal.timeout(8000),
    });
    httpStatus = resp.status;
    if (!resp.ok) {
      const respText = await resp.text().catch(() => '');
      errorMsg = `HTTP ${resp.status}: ${respText.slice(0, 200)}`;
    }
  } catch (err) {
    errorMsg = err instanceof Error ? err.message : 'Network error';
  }

  const latencyMs = Date.now() - startedAt;
  const delivered = errorMsg === null;

  await pool.query(
    `UPDATE webhook_deliveries
     SET attempts = attempts + 1,
         http_status = $1,
         latency_ms = $2,
         status = $3,
         last_error = $4,
         delivered_at = CASE WHEN $5::boolean THEN NOW() ELSE delivered_at END
     WHERE id = $6`,
    [httpStatus, latencyMs, delivered ? 'delivered' : 'failed', errorMsg, delivered, jobData.deliveryId],
  );

  if (delivered && jobData.alertId) {
    await pool.query(`UPDATE spike_alerts SET webhook_delivered = TRUE WHERE id = $1`, [
      jobData.alertId,
    ]);
  }

  if (redis) {
    await redis
      .publish(
        `${PUBSUB_CHANNEL_PREFIX}${jobData.projectId}`,
        JSON.stringify({
          type: 'webhook.delivered',
          projectId: jobData.projectId,
          timestamp: new Date().toISOString(),
          data: {
            deliveryId: jobData.deliveryId,
            delivered,
            httpStatus,
            latencyMs,
          },
        }),
      )
      .catch(() => {});
  }

  if (!delivered) {
    throw new Error(`Webhook delivery failed (${errorMsg})`);
  }

  return { deliveryId: jobData.deliveryId, delivered, httpStatus, latencyMs };
}
