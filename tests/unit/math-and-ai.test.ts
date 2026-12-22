import { describe, expect, it } from 'vitest';
import {
  EMBEDDING_DIM,
  computeImpactScore,
  cosineSimilarity,
  detectSpike,
  localAnalyzeFeedback,
  localEmbedText,
  updateRunningCentroid,
} from '@pulsebox/shared';

describe('@pulsebox/shared vector math & analytics', () => {
  it('computes normalized running centroid accurately', () => {
    const v1 = localEmbedText('Checkout crashed with 500 error on Stripe payment');
    const v2 = localEmbedText('Credit card payment failed at checkout screen');
    expect(v1).toHaveLength(EMBEDDING_DIM);

    const centroid = updateRunningCentroid(v1, 1, v2);
    expect(centroid).toHaveLength(EMBEDDING_DIM);

    // Centroid should sit closely between both source vectors
    expect(cosineSimilarity(centroid, v1)).toBeGreaterThan(0.85);
    expect(cosineSimilarity(centroid, v2)).toBeGreaterThan(0.85);
  });

  it('clusters semantically similar feedback high and unrelated feedback low', () => {
    const pay1 = localEmbedText('Stripe checkout payment crashed with 500 error');
    const pay2 = localEmbedText('Cannot pay invoice with credit card at checkout');
    const dark = localEmbedText('Please add dark mode theme support for late night use');

    const simSame = cosineSimilarity(pay1, pay2);
    const simDiff = cosineSimilarity(pay1, dark);

    expect(simSame).toBeGreaterThan(0.6);
    expect(simDiff).toBeLessThan(0.25);
  });

  it('classifies crash reports with runtime errors as critical bugs', () => {
    const result = localAnalyzeFeedback({
      text: 'Checkout crashed with 500 error when paying with Stripe',
      rating: 1,
      context: {
        appVersion: 'v2.4.0',
        consoleErrors: [
          {
            type: 'error',
            message: "TypeError: Cannot read properties of undefined (reading 'client_secret')",
          },
        ],
      },
    });

    expect(result.category).toBe('bug');
    expect(result.urgency).toBe('critical');
    expect(result.sentimentScore).toBeLessThan(-0.5);
    expect(result.tags).toContain('checkout');
  });

  it('ranks high-volume critical negative crash clusters above low-urgency feature requests', () => {
    const criticalScore = computeImpactScore({
      count: 6,
      avgSentiment: -0.85,
      urgencyCounts: { critical: 5, high: 1 },
      recent24hCount: 5,
      withConsoleErrorsCount: 4,
    });
    const featureScore = computeImpactScore({
      count: 3,
      avgSentiment: 0.4,
      urgencyCounts: { low: 3 },
      recent24hCount: 0,
      withConsoleErrorsCount: 0,
    });

    expect(criticalScore).toBeGreaterThan(75);
    expect(featureScore).toBeLessThan(35);
    expect(criticalScore).toBeGreaterThan(featureScore + 40);
  });

  it('detects rolling-window Z-score spikes while suppressing low-volume noise', () => {
    const spike = detectSpike({
      currentWindowCount: 5,
      baselineCounts: [0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0],
      minEvents: 3,
      zThreshold: 2.0,
    });
    expect(spike.isSpike).toBe(true);
    expect(spike.zScore).toBeGreaterThan(3.0);

    const noise = detectSpike({
      currentWindowCount: 2,
      baselineCounts: [0, 0, 0, 0, 0, 0],
      minEvents: 3,
      zThreshold: 2.0,
    });
    expect(noise.isSpike).toBe(false);
  });
});
