import { EMBEDDING_DIM, type FeedbackCategory, type UrgencyLevel } from './constants.js';
import { l2Normalize } from './math.js';
import type { AIAnalysisResult, FeedbackContext } from './schemas.js';

interface SemanticConcept {
  id: string;
  label: string;
  defaultCategory: FeedbackCategory;
  keywords: string[];
  tag: string;
}

/**
 * Curated product-feedback ontology covering common SaaS & web app themes (EN + VI).
 * Maps semantically equivalent phrasing onto overlapping vector subspaces so offline
 * clustering behaves like a real semantic embedder without requiring paid API keys.
 */
const SEMANTIC_CONCEPTS: SemanticConcept[] = [
  {
    id: 'checkout-payment',
    label: 'Checkout & payment failures',
    defaultCategory: 'bug',
    tag: 'checkout',
    keywords: [
      'checkout', 'payment', 'stripe', 'pay', 'card', 'billing', 'credit', 'vietqr',
      'thanh toan', 'the tin dung', 'loi thanh toan', 'khong thanh toan', 'invoice', 'charge', 'declined',
    ],
  },
  {
    id: 'auth-login',
    label: 'Authentication & SSO login issues',
    defaultCategory: 'bug',
    tag: 'auth',
    keywords: [
      'login', 'signin', 'sign in', 'logout', 'oauth', 'sso', 'password', 'session',
      'token', '2fa', 'otp', 'dang nhap', 'mat khau', 'unauthorized', '401', '403',
    ],
  },
  {
    id: 'crash-error',
    label: 'Runtime crash & 500 server errors',
    defaultCategory: 'bug',
    tag: 'crash',
    keywords: [
      'crash', 'crashed', 'freeze', 'frozen', 'blank', 'white screen', 'typeerror',
      'undefined', '500', 'exception', 'broken', 'error', 'bug', 'loi', 'bi treo', 'sap',
    ],
  },
  {
    id: 'export-reporting',
    label: 'CSV / PDF export & reporting',
    defaultCategory: 'feature',
    tag: 'export',
    keywords: [
      'export', 'csv', 'excel', 'xlsx', 'pdf', 'report', 'download', 'xuat file',
      'bao cao', 'tai xuong', 'print', 'summary',
    ],
  },
  {
    id: 'dark-mode-theme',
    label: 'Dark mode & theme customization',
    defaultCategory: 'feature',
    tag: 'theme',
    keywords: [
      'dark mode', 'dark theme', 'theme', 'light mode', 'contrast', 'night mode',
      'che do toi', 'giao dien toi', 'custom color', 'branding',
    ],
  },
  {
    id: 'performance-latency',
    label: 'Slow loading & dashboard latency',
    defaultCategory: 'performance',
    tag: 'latency',
    keywords: [
      'slow', 'lag', 'laggy', 'latency', 'timeout', 'loading', 'spinner', 'seconds',
      'cham', 'giat', 'doi lau', 'memory', 'cpu', 'freeze', 'sluggish',
    ],
  },
  {
    id: 'mobile-responsive',
    label: 'Mobile layout & responsive UX',
    defaultCategory: 'ux',
    tag: 'mobile',
    keywords: [
      'mobile', 'iphone', 'android', 'safari', 'small screen', 'responsive', 'overflow',
      'scroll', 'tap', 'dien thoai', 'vo giao dien', 'tràn man hinh', 'sidebar',
    ],
  },
  {
    id: 'search-filter',
    label: 'Search, filtering & keyboard navigation',
    defaultCategory: 'ux',
    tag: 'search',
    keywords: [
      'search', 'filter', 'sort', 'shortcut', 'keyboard', 'cmd+k', 'tim kiem',
      'bo loc', 'pagination', 'table', 'query',
    ],
  },
  {
    id: 'notifications-webhooks',
    label: 'Slack, Telegram & webhook integrations',
    defaultCategory: 'feature',
    tag: 'integrations',
    keywords: [
      'slack', 'telegram', 'webhook', 'discord', 'jira', 'linear', 'email',
      'notification', 'alert', 'thong bao', 'tich hop', 'zapier', 'api',
    ],
  },
  {
    id: 'pricing-plans',
    label: 'Pricing tiers & seat billing clarity',
    defaultCategory: 'pricing',
    tag: 'pricing',
    keywords: [
      'price', 'pricing', 'expensive', 'plan', 'tier', 'subscription', 'seat',
      'cost', 'trial', 'free plan', 'gia', 'dat qua', 'goi cuoc', 'upgrade',
    ],
  },
  {
    id: 'upload-media',
    label: 'File upload & attachment limits',
    defaultCategory: 'bug',
    tag: 'upload',
    keywords: [
      'upload', 'file', 'image', 'screenshot', 'attachment', 'avatar', 'size limit',
      'tai len', 'dinh kem', 'drag drop', 'png', 'jpg',
    ],
  },
  {
    id: 'onboarding-docs',
    label: 'Onboarding flow & API documentation',
    defaultCategory: 'ux',
    tag: 'onboarding',
    keywords: [
      'onboarding', 'docs', 'documentation', 'tutorial', 'confusing', 'hard to find',
      'setup', 'install', 'huong dan', 'kho hieu', 'guide',
    ],
  },
  {
    id: 'praise-delight',
    label: 'Positive feedback & product praise',
    defaultCategory: 'praise',
    tag: 'praise',
    keywords: [
      'love', 'awesome', 'great', 'amazing', 'smooth', 'clean', 'fast', 'helpful',
      'thank', 'thanks', 'tuyet voi', 'rat tot', 'muot', 'dep', 'huu ich', 'kudos',
    ],
  },
];

const POSITIVE_WORDS = [
  'love', 'great', 'awesome', 'amazing', 'clean', 'fast', 'smooth', 'helpful',
  'intuitive', 'nice', 'excellent', 'perfect', 'thanks', 'thank', 'good', 'best',
  'tuyet', 'tot', 'muot', 'nhanh', 'dep', 'thich', 'ok',
];

const NEGATIVE_WORDS = [
  'bug', 'crash', 'crashed', 'broken', 'error', 'fail', 'failed', 'failing', 'freeze',
  'frozen', 'slow', 'lag', 'terrible', 'horrible', 'worst', 'annoying', 'frustrating',
  'confusing', 'stuck', 'impossible', 'unusable', 'expensive', 'missing', 'cannot',
  'cant', 'wont', 'blocked', '500', '404', 'timeout', 'loi', 'hong', 'cham', 'treo',
  'khong duoc', 'te', 'kho chiu', 'dat',
];

const CRITICAL_SIGNALS = [
  'crash', 'crashed', '500', 'checkout', 'payment', 'cannot login', 'data loss',
  'blocked', 'production', 'down', 'typeerror', 'unhandled', 'blank screen', 'white screen',
  'khong thanh toan', 'sap', 'mat du lieu',
];

const HIGH_SIGNALS = [
  'broken', 'fail', 'failed', 'error', 'timeout', 'freeze', 'stuck', 'unable',
  'loi', 'khong duoc', 'bi treo',
];

function normalizeText(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s+/.-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function fnv1a(str: string): number {
  let hash = 2166136261;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/**
 * Produces a deterministic 384-dimensional L2-normalized embedding:
 * - Dims [0..191]: Ontology concept projections (dense semantic overlap across synonyms)
 * - Dims [192..383]: Signed FNV-1a unigram & bigram feature hashing (captures lexical specificity)
 */
export function localEmbedText(text: string): number[] {
  const vec = new Array<number>(EMBEDDING_DIM).fill(0);
  const norm = normalizeText(text);
  const tokens = norm.split(' ').filter((t) => t.length >= 2);

  // 1. Concept subspace projections (13 concepts x ~14 dims each within 0..191)
  const stride = 14;
  for (let cIdx = 0; cIdx < SEMANTIC_CONCEPTS.length; cIdx++) {
    const concept = SEMANTIC_CONCEPTS[cIdx];
    if (!concept) continue;
    let hits = 0;
    for (const kw of concept.keywords) {
      if (norm.includes(kw)) {
        hits += kw.includes(' ') ? 1.6 : 1.0;
      }
    }
    if (hits > 0) {
      const weight = Math.min(3.5, 1.4 + Math.log2(hits + 1) * 1.1);
      const base = (cIdx * stride) % 192;
      for (let k = 0; k < 8; k++) {
        const idx = (base + k) % 192;
        const sign = (fnv1a(`${concept.id}:${k}`) & 1) === 0 ? 1 : -1;
        vec[idx] = (vec[idx] ?? 0) + sign * weight;
      }
    }
  }

  // 2. Signed feature hashing for unigrams & bigrams in [192..383]
  const hashBase = 192;
  const hashSpace = EMBEDDING_DIM - hashBase;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (!token) continue;
    const h1 = fnv1a(`u:${token}`);
    const idx1 = hashBase + (h1 % hashSpace);
    const sign1 = (h1 & 1) === 0 ? 1 : -1;
    vec[idx1] = (vec[idx1] ?? 0) + sign1 * 0.45;

    const nextToken = tokens[i + 1];
    if (nextToken) {
      const h2 = fnv1a(`b:${token}_${nextToken}`);
      const idx2 = hashBase + (h2 % hashSpace);
      const sign2 = (h2 & 1) === 0 ? 1 : -1;
      vec[idx2] = (vec[idx2] ?? 0) + sign2 * 0.6;
    }
  }

  return l2Normalize(vec);
}

export function localAnalyzeFeedback(params: {
  text: string;
  rating?: number;
  hintCategory?: FeedbackCategory;
  context?: FeedbackContext;
}): AIAnalysisResult {
  const norm = normalizeText(params.text);
  const errorCount = params.context?.consoleErrors?.length ?? 0;

  // Find strongest matching semantic concepts
  const conceptScores = SEMANTIC_CONCEPTS.map((c) => {
    let score = 0;
    for (const kw of c.keywords) {
      if (norm.includes(kw)) {
        score += kw.includes(' ') ? 1.8 : 1.0;
      }
    }
    return { concept: c, score };
  })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score);

  const topConcept = conceptScores[0]?.concept;

  // Category decision
  let category: FeedbackCategory = params.hintCategory ?? 'ux';
  if (!params.hintCategory) {
    if (errorCount > 0 && (norm.includes('error') || norm.includes('crash') || norm.includes('fail') || norm.includes('loi') || norm.includes('broken'))) {
      category = 'bug';
    } else if (norm.includes('please add') || norm.includes('would love') || norm.includes('feature request') || norm.includes('can you add') || norm.includes('them tinh nang') || norm.includes('should support')) {
      category = 'feature';
    } else if (topConcept) {
      category = topConcept.defaultCategory;
    } else if (params.rating && params.rating >= 4) {
      category = 'praise';
    }
  }

  // Sentiment calculation (-1..1)
  let posHits = 0;
  let negHits = 0;
  for (const w of POSITIVE_WORDS) {
    if (norm.includes(w)) posHits++;
  }
  for (const w of NEGATIVE_WORDS) {
    if (norm.includes(w)) negHits++;
  }

  let sentimentScore = 0;
  if (posHits + negHits > 0) {
    sentimentScore = (posHits - negHits * 1.25) / (posHits + negHits + 1);
  }
  if (typeof params.rating === 'number') {
    const ratingSentiment = (params.rating - 3) / 2; // 1 => -1, 3 => 0, 5 => +1
    sentimentScore = sentimentScore * 0.55 + ratingSentiment * 0.45;
  }
  if (category === 'bug' && sentimentScore > -0.2) {
    sentimentScore = Math.min(sentimentScore, -0.35);
  }
  if (errorCount > 0) {
    sentimentScore = Math.max(-1, sentimentScore - 0.2);
  }
  sentimentScore = Math.round(Math.max(-1, Math.min(1, sentimentScore)) * 100) / 100;

  // Urgency calculation
  let urgency: UrgencyLevel = 'low';
  const hasCritical = CRITICAL_SIGNALS.some((s) => norm.includes(s));
  const hasHigh = HIGH_SIGNALS.some((s) => norm.includes(s));

  if ((hasCritical && (category === 'bug' || errorCount > 0)) || (errorCount >= 2 && sentimentScore <= -0.5)) {
    urgency = 'critical';
  } else if (hasHigh || errorCount > 0 || (category === 'performance' && sentimentScore <= -0.4)) {
    urgency = 'high';
  } else if (category === 'bug' || category === 'pricing' || sentimentScore <= -0.25) {
    urgency = 'medium';
  } else {
    urgency = 'low';
  }

  const tags = conceptScores.slice(0, 3).map((s) => s.concept.tag);
  if (params.context?.appVersion) {
    tags.push(params.context.appVersion);
  }

  const cleanExcerpt = params.text.trim().replace(/\s+/g, ' ');
  const summary =
    cleanExcerpt.length <= 160 ? cleanExcerpt : `${cleanExcerpt.slice(0, 157)}...`;

  const suggestedTitle = topConcept
    ? topConcept.label
    : cleanExcerpt.length <= 64
      ? cleanExcerpt
      : `${cleanExcerpt.slice(0, 61)}...`;

  return {
    category,
    urgency,
    sentimentScore,
    summary,
    suggestedTitle,
    tags: Array.from(new Set(tags)).slice(0, 5),
  };
}
