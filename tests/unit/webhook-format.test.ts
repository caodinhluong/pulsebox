import { describe, expect, it } from 'vitest';
import {
  formatWebhookBody,
  signWebhookPayload,
  verifyWebhookSignature,
  type SpikeWebhookPayload,
} from '@pulsebox/shared';

const SAMPLE_PAYLOAD: SpikeWebhookPayload = {
  event: 'pulsebox.spike_detected',
  projectId: 'proj-1',
  projectName: 'ShopFlow Web',
  clusterId: 'clus-1',
  releaseVersion: 'v2.4.0',
  title: 'Spike in Checkout Payment Failure',
  category: 'bug',
  metrics: { currentCount: 6, baselineMean: 0.4, zScore: 4.5, ratio: 15 },
  triggeredAt: '2026-12-23T00:00:00.000Z',
};

describe('@pulsebox/shared Webhook HMAC signing & formatters', () => {
  it('signs and verifies payloads with constant-time HMAC-SHA256 & replay tolerance', () => {
    const secret = 'whsec_test_1234567890';
    const raw = JSON.stringify(SAMPLE_PAYLOAD);
    const now = 1_700_000_000;
    const header = signWebhookPayload(secret, raw, now);

    expect(header.startsWith(`t=${now},v1=`)).toBe(true);
    expect(verifyWebhookSignature(secret, header, raw, { nowSec: now + 60 })).toEqual({
      valid: true,
    });

    // Replay outside 5-minute tolerance
    expect(verifyWebhookSignature(secret, header, raw, { nowSec: now + 301 })).toEqual({
      valid: false,
      reason: 'timestamp_out_of_window',
    });

    // Tampered body
    expect(verifyWebhookSignature(secret, header, raw + ' ', { nowSec: now + 10 })).toEqual({
      valid: false,
      reason: 'signature_mismatch',
    });

    // Malformed header
    expect(verifyWebhookSignature(secret, 'invalid', raw, { nowSec: now })).toEqual({
      valid: false,
      reason: 'malformed_header',
    });
  });

  it('formats Generic JSON, Slack Block Kit, and Discord Embed payloads cleanly', () => {
    const generic = formatWebhookBody('generic', SAMPLE_PAYLOAD);
    expect(generic.event).toBe('pulsebox.spike_detected');

    const slack = formatWebhookBody('slack', SAMPLE_PAYLOAD) as {
      text: string;
      blocks: Array<{ type: string }>;
    };
    expect(slack.text).toContain('Spike in Checkout Payment Failure');
    expect(slack.blocks.length).toBeGreaterThanOrEqual(2);
    expect(slack.blocks[0]?.type).toBe('header');

    const discord = formatWebhookBody('discord', SAMPLE_PAYLOAD) as {
      username: string;
      embeds: Array<{ title: string; color: number }>;
    };
    expect(discord.username).toBe('PulseBox Intelligence');
    expect(discord.embeds[0]?.title).toBe(SAMPLE_PAYLOAD.title);
    expect(discord.embeds[0]?.color).toBe(0xf43f5e);
  });
});
