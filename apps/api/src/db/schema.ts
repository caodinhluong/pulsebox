import {
  pgTable,
  uuid,
  text,
  timestamp,
  integer,
  real,
  jsonb,
  boolean,
  vector,
} from 'drizzle-orm/pg-core';
import { EMBEDDING_DIM, type FeedbackContext } from '@pulsebox/shared';

export const projects = pgTable('projects', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  publicKey: text('public_key').notNull().unique(),
  allowedOrigins: jsonb('allowed_origins').$type<string[]>().notNull().default(['*']),
  webhookUrl: text('webhook_url'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const releases = pgTable('releases', {
  id: uuid('id').defaultRandom().primaryKey(),
  projectId: uuid('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  version: text('version').notNull(),
  notes: text('notes'),
  releasedAt: timestamp('released_at', { withTimezone: true }).defaultNow().notNull(),
});

export const feedbackClusters = pgTable('feedback_clusters', {
  id: uuid('id').defaultRandom().primaryKey(),
  projectId: uuid('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  summary: text('summary').notNull(),
  category: text('category').notNull(),
  status: text('status').notNull().default('open'),
  centroid: vector('centroid', { dimensions: EMBEDDING_DIM }).notNull(),
  feedbackCount: integer('feedback_count').notNull().default(1),
  avgSentiment: real('avg_sentiment').notNull().default(0),
  impactScore: real('impact_score').notNull().default(0),
  tags: jsonb('tags').$type<string[]>().notNull().default([]),
  firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).defaultNow().notNull(),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const feedbacks = pgTable('feedbacks', {
  id: uuid('id').defaultRandom().primaryKey(),
  projectId: uuid('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  clusterId: uuid('cluster_id').references(() => feedbackClusters.id, {
    onDelete: 'set null',
  }),
  rawText: text('raw_text').notNull(),
  rating: integer('rating'),
  email: text('email'),
  hintCategory: text('hint_category'),
  category: text('category'),
  urgency: text('urgency'),
  sentimentScore: real('sentiment_score'),
  summary: text('summary'),
  tags: jsonb('tags').$type<string[]>().notNull().default([]),
  embedding: vector('embedding', { dimensions: EMBEDDING_DIM }),
  contextJson: jsonb('context_json').$type<FeedbackContext>(),
  appVersion: text('app_version'),
  idempotencyKey: text('idempotency_key'),
  status: text('status').notNull().default('pending'),
  aiProvider: text('ai_provider'),
  errorMessage: text('error_message'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  processedAt: timestamp('processed_at', { withTimezone: true }),
});

export const spikeAlerts = pgTable('spike_alerts', {
  id: uuid('id').defaultRandom().primaryKey(),
  projectId: uuid('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  clusterId: uuid('cluster_id').references(() => feedbackClusters.id, {
    onDelete: 'set null',
  }),
  releaseId: uuid('release_id').references(() => releases.id, {
    onDelete: 'set null',
  }),
  title: text('title').notNull(),
  category: text('category').notNull(),
  baselineMean: real('baseline_mean').notNull(),
  currentCount: integer('current_count').notNull(),
  zScore: real('z_score').notNull(),
  ratio: real('ratio').notNull(),
  acknowledged: boolean('acknowledged').notNull().default(false),
  webhookDelivered: boolean('webhook_delivered').notNull().default(false),
  triggeredAt: timestamp('triggered_at', { withTimezone: true }).defaultNow().notNull(),
});
