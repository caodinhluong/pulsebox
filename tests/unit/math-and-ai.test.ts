import { describe, expect, it } from 'vitest';
import {
  EMBEDDING_DIM,
  RRF_K,
  computeImpactScore,
  computeRrfScore,
  cosineSimilarity,
  detectSpike,
  formatPgVector,
  localAnalyzeFeedback,
  localEmbedText,
  parsePgVector,
  updateRunningCentroid,
} from '@pulsebox/shared';
import { createAIProvider } from '../../apps/worker/src/ai/factory.js';
import { loadWorkerConfig } from '../../apps/worker/src/config.js';

describe('@pulsebox/shared vector math, RRF & analytics', () => {
  it('computes normalized running centroid accurately', () => {
    const v1 = localEmbedText('Checkout crashed with 500 error on Stripe payment');
    const v2 = localEmbedText('Credit card payment failed at checkout screen');
    expect(v1).toHaveLength(EMBEDDING_DIM);

    const centroid = updateRunningCentroid(v1, 1, v2);
    expect(centroid).toHaveLength(EMBEDDING_DIM);
    expect(cosineSimilarity(centroid, v1)).toBeGreaterThan(0.85);
    expect(cosineSimilarity(centroid, v2)).toBeGreaterThan(0.85);

    const serialized = formatPgVector(centroid);
    const parsed = parsePgVector(serialized);
    expect(parsed).toHaveLength(EMBEDDING_DIM);
    expect(cosineSimilarity(centroid, parsed)).toBeGreaterThan(0.999);
  });

  it('clusters semantically similar feedback high and unrelated feedback low', () => {
    const pay1 = localEmbedText('Stripe checkout payment crashed with 500 error');
    const pay2 = localEmbedText('Cannot pay invoice with credit card at checkout');
    const dark = localEmbedText('Please add dark mode theme support for late night use');

    expect(cosineSimilarity(pay1, pay2)).toBeGreaterThan(0.6);
    expect(cosineSimilarity(pay1, dark)).toBeLessThan(0.25);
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

  it('computes Impact Score v2 with anti-spam unique user damping and Enterprise boost', () => {
    const singleUserSpam = computeImpactScore({
      count: 10,
      uniqueUsersCount: 1,
      enterpriseCount: 0,
      avgSentiment: -0.6,
      urgencyCounts: { medium: 10 },
      recent24hCount: 2,
      withConsoleErrorsCount: 0,
    });
    const tenUniqueUsers = computeImpactScore({
      count: 10,
      uniqueUsersCount: 10,
      enterpriseCount: 0,
      avgSentiment: -0.6,
      urgencyCounts: { medium: 10 },
      recent24hCount: 2,
      withConsoleErrorsCount: 0,
    });
    const withEnterprise = computeImpactScore({
      count: 10,
      uniqueUsersCount: 10,
      enterpriseCount: 3,
      avgSentiment: -0.6,
      urgencyCounts: { medium: 10 },
      recent24hCount: 2,
      withConsoleErrorsCount: 0,
    });

    expect(tenUniqueUsers).toBeGreaterThan(singleUserSpam);
    expect(withEnterprise).toBeGreaterThan(tenUniqueUsers);
  });

  it('ranks critical crash clusters far above low-urgency feature requests', () => {
    const criticalScore = computeImpactScore({
      count: 6,
      uniqueUsersCount: 6,
      enterpriseCount: 2,
      avgSentiment: -0.85,
      urgencyCounts: { critical: 5, high: 1 },
      recent24hCount: 5,
      withConsoleErrorsCount: 4,
    });
    const featureScore = computeImpactScore({
      count: 3,
      uniqueUsersCount: 3,
      avgSentiment: 0.4,
      urgencyCounts: { low: 3 },
      recent24hCount: 0,
      withConsoleErrorsCount: 0,
    });

    expect(criticalScore).toBeGreaterThan(80);
    expect(featureScore).toBeLessThan(35);
    expect(criticalScore).toBeGreaterThan(featureScore + 45);
  });

  it('computes Reciprocal Rank Fusion (RRF) accurately', () => {
    const topBoth = computeRrfScore(1, 1);
    const ftsOnly = computeRrfScore(1, null);
    const rank10Both = computeRrfScore(10, 10);

    expect(topBoth).toBeCloseTo(2 / (RRF_K + 1), 6);
    expect(ftsOnly).toBeCloseTo(1 / (RRF_K + 1), 6);
    expect(topBoth).toBeGreaterThan(rank10Both);
    expect(topBoth).toBeGreaterThan(ftsOnly);
    expect(computeRrfScore(null, null)).toBe(0);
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

  it('selects appropriate AI provider from worker configuration', () => {
    const base = loadWorkerConfig();
    expect(createAIProvider({ ...base, aiProvider: 'local' }).name).toBe('local');
    expect(createAIProvider({ ...base, aiProvider: 'auto', geminiApiKey: undefined, openaiApiKey: undefined }).name).toBe('local');
    expect(createAIProvider({ ...base, aiProvider: 'gemini', geminiApiKey: 'test-key' }).name).toBe('gemini');
    expect(createAIProvider({ ...base, aiProvider: 'openai', openaiApiKey: 'test-key' }).name).toBe('openai');
  });
});
