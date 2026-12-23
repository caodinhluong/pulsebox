import { z } from 'zod';
import {
  CLUSTER_STATUSES,
  CUSTOMER_PLANS,
  FEEDBACK_CATEGORIES,
  MEMBER_ROLES,
  URGENCY_LEVELS,
  WEBHOOK_FORMATS,
} from './constants.js';

export const ConsoleErrorEntrySchema = z.object({
  message: z.string().max(1000),
  source: z.string().max(500).optional(),
  line: z.number().int().optional(),
  column: z.number().int().optional(),
  timestamp: z.string().max(64).optional(),
  type: z.enum(['error', 'unhandledrejection', 'console.error']).optional(),
});
export type ConsoleErrorEntry = z.infer<typeof ConsoleErrorEntrySchema>;

export const BreadcrumbEntrySchema = z.object({
  type: z.enum(['click', 'navigation', 'fetch', 'custom']),
  message: z.string().max(300),
  status: z.number().int().optional(),
  durationMs: z.number().int().min(0).max(300_000).optional(),
  timestamp: z.string().max(64),
});
export type BreadcrumbEntry = z.infer<typeof BreadcrumbEntrySchema>;

export const EndUserIdentitySchema = z.object({
  id: z.string().trim().min(1).max(128),
  email: z.string().email().max(255).optional().or(z.literal('')),
  plan: z.enum(CUSTOMER_PLANS).default('free'),
  traits: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
});
export type EndUserIdentity = z.infer<typeof EndUserIdentitySchema>;

export const FeedbackContextSchema = z.object({
  url: z.string().max(2000).optional(),
  pathname: z.string().max(500).optional(),
  userAgent: z.string().max(500).optional(),
  viewport: z.string().max(64).optional(),
  locale: z.string().max(32).optional(),
  appVersion: z.string().max(64).optional(),
  consoleErrors: z.array(ConsoleErrorEntrySchema).max(10).optional(),
  breadcrumbs: z.array(BreadcrumbEntrySchema).max(15).optional(),
  customMeta: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
});
export type FeedbackContext = z.infer<typeof FeedbackContextSchema>;

export const IngestFeedbackSchema = z.object({
  projectKey: z.string().min(6).max(128),
  text: z.string().trim().min(3, 'Feedback text must be at least 3 characters').max(4000),
  rating: z.number().int().min(1).max(5).optional(),
  email: z.string().email().max(255).optional().or(z.literal('')),
  hintCategory: z.enum(FEEDBACK_CATEGORIES).optional(),
  idempotencyKey: z.string().min(8).max(128).optional(),
  endUser: EndUserIdentitySchema.optional(),
  context: FeedbackContextSchema.optional(),
});
export type IngestFeedbackInput = z.infer<typeof IngestFeedbackSchema>;

export const BatchIngestSchema = z.object({
  projectKey: z.string().min(6).max(128),
  items: z.array(IngestFeedbackSchema.omit({ projectKey: true })).min(1).max(25),
});
export type BatchIngestInput = z.infer<typeof BatchIngestSchema>;

export const WidgetRemoteConfigSchema = z.object({
  theme: z.enum(['dark', 'light', 'auto']).default('dark'),
  accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#10b981'),
  position: z.enum(['bottom-right', 'bottom-left']).default('bottom-right'),
  locale: z.enum(['en', 'vi']).default('en'),
  title: z.string().trim().min(2).max(60).default('Send Feedback'),
  captureBreadcrumbs: z.boolean().default(true),
});
export type WidgetRemoteConfig = z.infer<typeof WidgetRemoteConfigSchema>;

export const RegisterSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
  name: z.string().trim().min(2).max(100),
});

export const LoginSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(1).max(128),
});

export const CreateProjectSchema = z.object({
  name: z.string().trim().min(2).max(120),
  allowedOrigins: z.array(z.string().trim().min(1).max(255)).default(['*']),
  webhookUrl: z.string().url().max(500).optional().or(z.literal('')),
  webhookFormat: z.enum(WEBHOOK_FORMATS).default('generic'),
  publicRoadmapEnabled: z.boolean().default(true),
});
export type CreateProjectInput = z.infer<typeof CreateProjectSchema>;

export const UpdateProjectSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  allowedOrigins: z.array(z.string().trim().min(1).max(255)).min(1).optional(),
  webhookUrl: z.string().url().max(500).nullable().optional().or(z.literal('')),
  webhookFormat: z.enum(WEBHOOK_FORMATS).optional(),
  publicRoadmapEnabled: z.boolean().optional(),
  widgetConfig: WidgetRemoteConfigSchema.partial().optional(),
});
export type UpdateProjectInput = z.infer<typeof UpdateProjectSchema>;

export const AddMemberSchema = z.object({
  email: z.string().trim().email().max(255),
  role: z.enum(MEMBER_ROLES),
});

export const CreateReleaseSchema = z.object({
  version: z.string().trim().min(1).max(64),
  notes: z.string().trim().max(1000).optional(),
  releasedAt: z.string().datetime().optional(),
});
export type CreateReleaseInput = z.infer<typeof CreateReleaseSchema>;

export const UpdateClusterStatusSchema = z.object({
  status: z.enum(CLUSTER_STATUSES).optional(),
  title: z.string().trim().min(3).max(200).optional(),
  assigneeId: z.string().uuid().nullable().optional(),
  publicVisible: z.boolean().optional(),
});
export type UpdateClusterStatusInput = z.infer<typeof UpdateClusterStatusSchema>;

export const MergeClustersSchema = z.object({
  targetClusterId: z.string().uuid(),
});
export type MergeClustersInput = z.infer<typeof MergeClustersSchema>;

export const ReassignFeedbackSchema = z.object({
  targetClusterId: z.string().uuid().nullable().optional(),
  newClusterTitle: z.string().trim().min(3).max(180).optional(),
});
export type ReassignFeedbackInput = z.infer<typeof ReassignFeedbackSchema>;

export const CreateCommentSchema = z.object({
  body: z.string().trim().min(1).max(2000),
});

export const CreateAlertRuleSchema = z.object({
  name: z.string().trim().min(2).max(120),
  enabled: z.boolean().default(true),
  categories: z.array(z.enum(FEEDBACK_CATEGORIES)).min(1).default(['bug', 'performance']),
  windowMinutes: z.number().int().min(5).max(1440).default(180),
  minEvents: z.number().int().min(2).max(500).default(3),
  zThreshold: z.number().min(1.0).max(10.0).default(2.0),
});

export const UpdateAlertRuleSchema = CreateAlertRuleSchema.partial();

export const PublicVoteSchema = z.object({
  voterId: z.string().trim().min(4).max(128).optional(),
});

export const AIAnalysisResultSchema = z.object({
  category: z.enum(FEEDBACK_CATEGORIES),
  urgency: z.enum(URGENCY_LEVELS),
  sentimentScore: z.number().min(-1).max(1),
  summary: z.string().min(3).max(300),
  suggestedTitle: z.string().min(3).max(140),
  tags: z.array(z.string().max(40)).max(6).default([]),
});
export type AIAnalysisResult = z.infer<typeof AIAnalysisResultSchema>;

export interface FeedbackAnalysisJobData {
  feedbackId: string;
  projectId: string;
}

export interface WebhookDeliveryJobData {
  deliveryId: string;
  projectId: string;
  alertId?: string | null;
  url: string;
  format: (typeof WEBHOOK_FORMATS)[number];
  secret: string;
  payload: Record<string, unknown>;
}

export interface ReclusterJobData {
  projectId: string;
  similarityThreshold?: number;
}

export interface LiveProjectEvent {
  type:
    | 'feedback.queued'
    | 'feedback.processed'
    | 'cluster.updated'
    | 'spike.triggered'
    | 'webhook.delivered'
    | 'recluster.completed';
  projectId: string;
  timestamp: string;
  data: Record<string, unknown>;
}
