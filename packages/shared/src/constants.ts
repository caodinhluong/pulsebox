export const EMBEDDING_DIM = 384;

export const FEEDBACK_CATEGORIES = [
  'bug',
  'feature',
  'ux',
  'performance',
  'pricing',
  'praise',
] as const;
export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number];

export const URGENCY_LEVELS = ['low', 'medium', 'high', 'critical'] as const;
export type UrgencyLevel = (typeof URGENCY_LEVELS)[number];

export const CLUSTER_STATUSES = [
  'open',
  'investigating',
  'planned',
  'resolved',
  'ignored',
] as const;
export type ClusterStatus = (typeof CLUSTER_STATUSES)[number];

export const FEEDBACK_STATUSES = ['pending', 'processed', 'failed'] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];

export const FEEDBACK_QUEUE_NAME = 'pulsebox-feedback-analysis';
