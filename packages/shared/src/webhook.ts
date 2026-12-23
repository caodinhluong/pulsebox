import crypto from 'node:crypto';
import type { WebhookFormat } from './constants.js';

export interface SpikeWebhookPayload {
  event: 'pulsebox.spike_detected' | 'pulsebox.webhook_test';
  projectId: string;
  projectName: string;
  clusterId?: string | null;
  releaseVersion?: string | null;
  title: string;
  category?: string;
  metrics?: {
    currentCount: number;
    baselineMean: number;
    zScore: number;
    ratio: number;
  };
  triggeredAt: string;
}

/**
 * Generates an HMAC-SHA256 webhook signature header compatible with Stripe-style verification:
 *   X-PulseBox-Signature: t=<unix_sec>,v1=<hex_hmac_sha256>
 */
export function signWebhookPayload(
  secret: string,
  rawBody: string,
  timestampSec = Math.floor(Date.now() / 1000),
): string {
  const signedContent = `${timestampSec}.${rawBody}`;
  const digest = crypto.createHmac('sha256', secret).update(signedContent).digest('hex');
  return `t=${timestampSec},v1=${digest}`;
}

/**
 * Constant-time verification of X-PulseBox-Signature with replay-window protection.
 */
export function verifyWebhookSignature(
  secret: string,
  signatureHeader: string,
  rawBody: string,
  options?: { toleranceSec?: number; nowSec?: number },
): { valid: boolean; reason?: string } {
  const parts = Object.fromEntries(
    signatureHeader
      .split(',')
      .map((kv) => kv.trim().split('='))
      .filter((pair): pair is [string, string] => pair.length === 2),
  );
  const ts = Number(parts.t);
  const providedSig = parts.v1;

  if (!Number.isFinite(ts) || !providedSig) {
    return { valid: false, reason: 'malformed_header' };
  }

  const nowSec = options?.nowSec ?? Math.floor(Date.now() / 1000);
  const toleranceSec = options?.toleranceSec ?? 300;
  if (Math.abs(nowSec - ts) > toleranceSec) {
    return { valid: false, reason: 'timestamp_out_of_window' };
  }

  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${ts}.${rawBody}`)
    .digest('hex');

  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(providedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { valid: false, reason: 'signature_mismatch' };
  }
  return { valid: true };
}

/**
 * Formats outgoing webhook body for Generic JSON, Slack Block Kit, or Discord Embed.
 */
export function formatWebhookBody(
  format: WebhookFormat,
  payload: SpikeWebhookPayload,
): Record<string, unknown> {
  const isTest = payload.event === 'pulsebox.webhook_test';
  const metricLine = payload.metrics
    ? `${payload.metrics.currentCount} reports vs ${payload.metrics.baselineMean} baseline (${payload.metrics.ratio}x, Z=${payload.metrics.zScore})`
    : 'Connectivity & HMAC verification ping';

  if (format === 'slack') {
    return {
      text: `[PulseBox] ${payload.title}`,
      blocks: [
        {
          type: 'header',
          text: {
            type: 'plain_text',
            text: `${isTest ? 'Test Ping' : 'Spike Alert'}: ${payload.projectName}`,
          },
        },
        {
          type: 'section',
          text: {
            type: 'mrkdwn',
            text: `*${payload.title}*\n${metricLine}${payload.releaseVersion ? `\nRelease: \`${payload.releaseVersion}\`` : ''}`,
          },
        },
      ],
    };
  }

  if (format === 'discord') {
    return {
      username: 'PulseBox Intelligence',
      embeds: [
        {
          title: payload.title,
          color: isTest ? 0x10b981 : 0xf43f5e,
          description: metricLine,
          fields: [
            { name: 'Project', value: payload.projectName, inline: true },
            {
              name: 'Release',
              value: payload.releaseVersion || 'untagged',
              inline: true,
            },
          ],
          timestamp: payload.triggeredAt,
        },
      ],
    };
  }

  return payload as unknown as Record<string, unknown>;
}
