export const EMBEDDING_DIM = 384;
export const RRF_K = 60;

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

export const MEMBER_ROLES = ['viewer', 'member', 'admin', 'owner'] as const;
export type MemberRole = (typeof MEMBER_ROLES)[number];

export const CUSTOMER_PLANS = ['free', 'pro', 'enterprise'] as const;
export type CustomerPlan = (typeof CUSTOMER_PLANS)[number];

export const WEBHOOK_FORMATS = ['generic', 'slack', 'discord'] as const;
export type WebhookFormat = (typeof WEBHOOK_FORMATS)[number];

export const FEEDBACK_QUEUE_NAME = 'pulsebox-feedback-analysis';
export const WEBHOOK_QUEUE_NAME = 'pulsebox-webhook-delivery';
export const RECLUSTER_QUEUE_NAME = 'pulsebox-recluster';

export const PUBSUB_CHANNEL_PREFIX = 'pulsebox:events:';
