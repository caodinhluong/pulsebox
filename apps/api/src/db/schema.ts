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
  primaryKey,
} from 'drizzle-orm/pg-core';
import {
  EMBEDDING_DIM,
  type BreadcrumbEntry,
  type FeedbackContext,
  type WidgetRemoteConfig,
} from '@pulsebox/shared';

export const users = pgTable('users', {
  id: uuid('id').defaultRandom().primaryKey(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  name: text('name').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const projects = pgTable('projects', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  publicKey: text('public_key').notNull().unique(),
  previousPublicKey: text('previous_public_key'),
  keyRotatedAt: timestamp('key_rotated_at', { withTimezone: true }),
  allowedOrigins: jsonb('allowed_origins').$type<string[]>().notNull().default(['*']),
  webhookUrl: text('webhook_url'),
  webhookSecret: text('webhook_secret').notNull(),
  webhookFormat: text('webhook_format').notNull().default('generic'),
  publicRoadmapEnabled: boolean('public_roadmap_enabled').notNull().default(true),
  widgetConfigJson: jsonb('widget_config_json').$type<WidgetRemoteConfig>().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const projectMembers = pgTable(
  'project_members',
  {
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.userId] })],
);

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
  uniqueUsersCount: integer('unique_users_count').notNull().default(1),
  enterpriseCount: integer('enterprise_count').notNull().default(0),
  avgSentiment: real('avg_sentiment').notNull().default(0),
  impactScore: real('impact_score').notNull().default(0),
  tags: jsonb('tags').$type<string[]>().notNull().default([]),
  assigneeId: uuid('assignee_id').references(() => users.id, { onDelete: 'set null' }),
  publicVisible: boolean('public_visible').notNull().default(false),
  upvoteCount: integer('upvote_count').notNull().default(0),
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
  endUserId: text('end_user_id'),
  endUserPlan: text('end_user_plan').notNull().default('free'),
  piiRedacted: boolean('pii_redacted').notNull().default(false),
  hintCategory: text('hint_category'),
  category: text('category'),
  urgency: text('urgency'),
  sentimentScore: real('sentiment_score'),
  summary: text('summary'),
  tags: jsonb('tags').$type<string[]>().notNull().default([]),
  embedding: vector('embedding', { dimensions: EMBEDDING_DIM }),
  contextJson: jsonb('context_json').$type<FeedbackContext>(),
  breadcrumbsJson: jsonb('breadcrumbs_json').$type<BreadcrumbEntry[]>().notNull().default([]),
  appVersion: text('app_version'),
  idempotencyKey: text('idempotency_key'),
  status: text('status').notNull().default('pending'),
  aiProvider: text('ai_provider'),
  errorMessage: text('error_message'),
  retryCount: integer('retry_count').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  processedAt: timestamp('processed_at', { withTimezone: true }),
});

export const clusterComments = pgTable('cluster_comments', {
  id: uuid('id').defaultRandom().primaryKey(),
  clusterId: uuid('cluster_id')
    .notNull()
    .references(() => feedbackClusters.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
  authorName: text('author_name').notNull(),
  body: text('body').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const alertRules = pgTable('alert_rules', {
  id: uuid('id').defaultRandom().primaryKey(),
  projectId: uuid('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  enabled: boolean('enabled').notNull().default(true),
  categories: jsonb('categories').$type<string[]>().notNull(),
  windowMinutes: integer('window_minutes').notNull().default(180),
  minEvents: integer('min_events').notNull().default(3),
  zThreshold: real('z_threshold').notNull().default(2.0),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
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
  ruleId: uuid('rule_id').references(() => alertRules.id, {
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

export const webhookDeliveries = pgTable('webhook_deliveries', {
  id: uuid('id').defaultRandom().primaryKey(),
  projectId: uuid('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' }),
  alertId: uuid('alert_id').references(() => spikeAlerts.id, { onDelete: 'set null' }),
  eventType: text('event_type').notNull(),
  targetUrl: text('target_url').notNull(),
  format: text('format').notNull().default('generic'),
  payloadJson: jsonb('payload_json').$type<Record<string, unknown>>().notNull(),
  status: text('status').notNull().default('queued'),
  httpStatus: integer('http_status'),
  attempts: integer('attempts').notNull().default(0),
  latencyMs: integer('latency_ms'),
  lastError: text('last_error'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  deliveredAt: timestamp('delivered_at', { withTimezone: true }),
});

export const roadmapVotes = pgTable(
  'roadmap_votes',
  {
    clusterId: uuid('cluster_id')
      .notNull()
      .references(() => feedbackClusters.id, { onDelete: 'cascade' }),
    voterHash: text('voter_hash').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [primaryKey({ columns: [t.clusterId, t.voterHash] })],
);

export const auditLogs = pgTable('audit_logs', {
  id: uuid('id').defaultRandom().primaryKey(),
  projectId: uuid('project_id').references(() => projects.id, { onDelete: 'cascade' }),
  userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
  actorEmail: text('actor_email').notNull(),
  action: text('action').notNull(),
  targetType: text('target_type').notNull(),
  targetId: text('target_id'),
  metadataJson: jsonb('metadata_json').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});
