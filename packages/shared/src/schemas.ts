import { z } from 'zod';
import {
  CLUSTER_STATUSES,
  FEEDBACK_CATEGORIES,
  URGENCY_LEVELS,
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

export const FeedbackContextSchema = z.object({
  url: z.string().max(2000).optional(),
  pathname: z.string().max(500).optional(),
  userAgent: z.string().max(500).optional(),
  viewport: z.string().max(64).optional(),
  locale: z.string().max(32).optional(),
  appVersion: z.string().max(64).optional(),
  consoleErrors: z.array(ConsoleErrorEntrySchema).max(10).optional(),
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
  context: FeedbackContextSchema.optional(),
});
export type IngestFeedbackInput = z.infer<typeof IngestFeedbackSchema>;

export const CreateProjectSchema = z.object({
  name: z.string().trim().min(2).max(120),
  allowedOrigins: z.array(z.string().trim().min(1).max(255)).default(['*']),
  webhookUrl: z.string().url().max(500).optional().or(z.literal('')),
});
export type CreateProjectInput = z.infer<typeof CreateProjectSchema>;

export const CreateReleaseSchema = z.object({
  version: z.string().trim().min(1).max(64),
  notes: z.string().trim().max(1000).optional(),
  releasedAt: z.string().datetime().optional(),
});
export type CreateReleaseInput = z.infer<typeof CreateReleaseSchema>;

export const UpdateClusterStatusSchema = z.object({
  status: z.enum(CLUSTER_STATUSES),
  title: z.string().trim().min(3).max(200).optional(),
});
export type UpdateClusterStatusInput = z.infer<typeof UpdateClusterStatusSchema>;

export const MergeClustersSchema = z.object({
  targetClusterId: z.string().uuid(),
});
export type MergeClustersInput = z.infer<typeof MergeClustersSchema>;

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
