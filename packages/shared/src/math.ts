import { RRF_K, type UrgencyLevel } from './constants.js';

export function l2Normalize(vec: number[]): number[] {
  let normSq = 0;
  for (let i = 0; i < vec.length; i++) {
    const v = vec[i] ?? 0;
    normSq += v * v;
  }
  const norm = Math.sqrt(normSq);
  if (norm === 0) {
    return vec.map(() => 0);
  }
  return vec.map((v) => Number((v / norm).toFixed(6)));
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) {
    throw new Error(`Vector dimension mismatch: ${a.length} vs ${b.length}`);
  }
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    const va = a[i] ?? 0;
    const vb = b[i] ?? 0;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom === 0) return 0;
  return Math.max(-1, Math.min(1, dot / denom));
}

/**
 * Computes incremental running centroid and L2-normalizes so pgvector `<=>`
 * cosine distance remains accurate without recomputing all historical vectors.
 */
export function updateRunningCentroid(
  currentCentroid: number[],
  currentCount: number,
  newVector: number[],
): number[] {
  if (currentCentroid.length !== newVector.length) {
    throw new Error(
      `Centroid dimension mismatch: ${currentCentroid.length} vs ${newVector.length}`,
    );
  }
  const safeCount = Math.max(0, currentCount);
  if (safeCount === 0) {
    return l2Normalize(newVector);
  }
  const next = new Array<number>(currentCentroid.length);
  const denom = safeCount + 1;
  for (let i = 0; i < currentCentroid.length; i++) {
    next[i] = ((currentCentroid[i] ?? 0) * safeCount + (newVector[i] ?? 0)) / denom;
  }
  return l2Normalize(next);
}

/**
 * Reciprocal Rank Fusion combining PostgreSQL Full-Text Search rank and pgvector HNSW rank.
 */
export function computeRrfScore(
  ftsRank: number | null | undefined,
  vectorRank: number | null | undefined,
  k = RRF_K,
): number {
  const fPart = typeof ftsRank === 'number' && ftsRank >= 1 ? 1 / (k + ftsRank) : 0;
  const vPart = typeof vectorRank === 'number' && vectorRank >= 1 ? 1 / (k + vectorRank) : 0;
  return Number((fPart + vPart).toFixed(6));
}

export interface ImpactScoreParams {
  count: number;
  avgSentiment: number; // -1 to 1
  urgencyCounts: Partial<Record<UrgencyLevel, number>>;
  recent24hCount: number;
  withConsoleErrorsCount: number;
  /** Optional v2 signals: distinct affected users & B2B customer plan mix */
  uniqueUsersCount?: number;
  enterpriseCount?: number;
  proCount?: number;
}

/**
 * Deterministic 0..100 Impact Score v2 combining:
 * - Effective Volume (weighted toward unique users to prevent single-user spam, max 26 pts)
 * - Negativity (max 22 pts)
 * - Urgency severity ratio (max 22 pts)
 * - Recency / velocity in last 24h (max 12 pts)
 * - Runtime crash evidence attached (max 8 pts)
 * - B2B Customer Plan Impact (Enterprise 2.5x / Pro 1.5x boost, max 10 pts)
 */
export function computeImpactScore(params: ImpactScoreParams): number {
  const count = Math.max(1, params.count);
  const effectiveUsers =
    params.uniqueUsersCount !== undefined && params.uniqueUsersCount > 0
      ? Math.min(count, params.uniqueUsersCount)
      : count;
  // Blend raw count (40%) + unique users (60%) so duplicate spam from 1 account cannot hijack triage
  const blendedVolume = 0.4 * count + 0.6 * effectiveUsers;
  const volumePts = Math.min(26, Math.log2(blendedVolume + 1) * 7.2);

  // avgSentiment -1 => 22 pts, 0 => 9 pts, +1 => 0 pts
  const clampedSentiment = Math.max(-1, Math.min(1, params.avgSentiment));
  const negativityPts =
    clampedSentiment < 0
      ? 9 + Math.abs(clampedSentiment) * 13
      : Math.max(0, 9 - clampedSentiment * 9);

  const critical = params.urgencyCounts.critical ?? 0;
  const high = params.urgencyCounts.high ?? 0;
  const medium = params.urgencyCounts.medium ?? 0;
  const weightedUrgency = (critical * 1.0 + high * 0.7 + medium * 0.35) / count;
  const urgencyPts = Math.min(22, weightedUrgency * 22);

  const velocityPts = Math.min(12, Math.log2(Math.max(0, params.recent24hCount) + 1) * 4.5);
  const crashRatio = Math.min(1, Math.max(0, params.withConsoleErrorsCount) / count);
  const crashPts = crashRatio * 8;

  const ent = Math.max(0, params.enterpriseCount ?? 0);
  const pro = Math.max(0, params.proCount ?? 0);
  const planScore = Math.min(10, ent * 3.5 + pro * 1.5);

  const total = volumePts + negativityPts + urgencyPts + velocityPts + crashPts + planScore;
  return Math.round(Math.max(0, Math.min(100, total)) * 10) / 10;
}

export interface SpikeDetectionParams {
  currentWindowCount: number;
  baselineCounts: number[];
  minEvents?: number;
  zThreshold?: number;
}

export interface SpikeDetectionResult {
  isSpike: boolean;
  zScore: number;
  baselineMean: number;
  baselineStd: number;
  ratio: number;
}

/**
 * Rolling-window Z-score + minimum absolute floor spike detector.
 * Prevents false positives during low-traffic periods while catching real post-release bursts.
 */
export function detectSpike(params: SpikeDetectionParams): SpikeDetectionResult {
  const minEvents = params.minEvents ?? 3;
  const zThreshold = params.zThreshold ?? 2.0;
  const current = Math.max(0, params.currentWindowCount);
  const baseline = params.baselineCounts;

  if (baseline.length === 0) {
    const isSpike = current >= minEvents;
    return {
      isSpike,
      zScore: isSpike ? 3.0 : 0,
      baselineMean: 0,
      baselineStd: 0,
      ratio: current,
    };
  }

  const mean = baseline.reduce((acc, n) => acc + n, 0) / baseline.length;
  const variance =
    baseline.reduce((acc, n) => acc + (n - mean) * (n - mean), 0) / baseline.length;
  const std = Math.sqrt(variance);

  // Use a smooth floor on std (0.5) so constant-zero baselines don't blow up to Infinity
  const effectiveStd = Math.max(0.5, std);
  const zScore = (current - mean) / effectiveStd;
  const ratio = mean > 0 ? current / mean : current;

  const isSpike = current >= minEvents && zScore >= zThreshold && ratio >= 2.0;

  return {
    isSpike,
    zScore: Math.round(zScore * 100) / 100,
    baselineMean: Math.round(mean * 100) / 100,
    baselineStd: Math.round(std * 100) / 100,
    ratio: Math.round(ratio * 100) / 100,
  };
}

export function formatPgVector(vec: number[]): string {
  return `[${vec.map((n) => (Number.isFinite(n) ? n : 0)).join(',')}]`;
}

export function parsePgVector(raw: string | number[]): number[] {
  if (Array.isArray(raw)) {
    return raw.map(Number);
  }
  const trimmed = raw.trim().replace(/^\[/, '').replace(/\]$/, '');
  if (!trimmed) return [];
  return trimmed.split(',').map((s) => Number(s.trim()));
}
