import pg from 'pg';
import { EMBEDDING_DIM } from '@pulsebox/shared';
import { loadConfig } from '../config.js';

export async function runMigrations(pool: pg.Pool): Promise<void> {
  await pool.query(`CREATE EXTENSION IF NOT EXISTS vector;`);
  await pool.query(`CREATE EXTENSION IF NOT EXISTS pgcrypto;`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      name TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS projects (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      public_key TEXT NOT NULL UNIQUE,
      previous_public_key TEXT,
      key_rotated_at TIMESTAMPTZ,
      allowed_origins JSONB NOT NULL DEFAULT '["*"]'::jsonb,
      webhook_url TEXT,
      webhook_secret TEXT NOT NULL DEFAULT ('whsec_' || encode(gen_random_bytes(16), 'hex')),
      webhook_format TEXT NOT NULL DEFAULT 'generic',
      public_roadmap_enabled BOOLEAN NOT NULL DEFAULT TRUE,
      widget_config_json JSONB NOT NULL DEFAULT '{"theme":"dark","accentColor":"#10b981","position":"bottom-right","locale":"en","title":"Send Feedback","captureBreadcrumbs":true}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    -- Idempotent v1 -> v2 column upgrades on projects
    ALTER TABLE projects ADD COLUMN IF NOT EXISTS previous_public_key TEXT;
    ALTER TABLE projects ADD COLUMN IF NOT EXISTS key_rotated_at TIMESTAMPTZ;
    ALTER TABLE projects ADD COLUMN IF NOT EXISTS webhook_secret TEXT NOT NULL DEFAULT ('whsec_' || encode(gen_random_bytes(16), 'hex'));
    ALTER TABLE projects ADD COLUMN IF NOT EXISTS webhook_format TEXT NOT NULL DEFAULT 'generic';
    ALTER TABLE projects ADD COLUMN IF NOT EXISTS public_roadmap_enabled BOOLEAN NOT NULL DEFAULT TRUE;
    ALTER TABLE projects ADD COLUMN IF NOT EXISTS widget_config_json JSONB NOT NULL DEFAULT '{"theme":"dark","accentColor":"#10b981","position":"bottom-right","locale":"en","title":"Send Feedback","captureBreadcrumbs":true}'::jsonb;

    CREATE TABLE IF NOT EXISTS project_members (
      project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK (role IN ('viewer', 'member', 'admin', 'owner')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (project_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS releases (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      version TEXT NOT NULL,
      notes TEXT,
      released_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (project_id, version)
    );

    CREATE TABLE IF NOT EXISTS feedback_clusters (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      summary TEXT NOT NULL,
      category TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open',
      centroid vector(${EMBEDDING_DIM}) NOT NULL,
      feedback_count INTEGER NOT NULL DEFAULT 1,
      unique_users_count INTEGER NOT NULL DEFAULT 1,
      enterprise_count INTEGER NOT NULL DEFAULT 0,
      avg_sentiment REAL NOT NULL DEFAULT 0,
      impact_score REAL NOT NULL DEFAULT 0,
      tags JSONB NOT NULL DEFAULT '[]'::jsonb,
      assignee_id UUID REFERENCES users(id) ON DELETE SET NULL,
      public_visible BOOLEAN NOT NULL DEFAULT FALSE,
      upvote_count INTEGER NOT NULL DEFAULT 0,
      first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    ALTER TABLE feedback_clusters ADD COLUMN IF NOT EXISTS unique_users_count INTEGER NOT NULL DEFAULT 1;
    ALTER TABLE feedback_clusters ADD COLUMN IF NOT EXISTS enterprise_count INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE feedback_clusters ADD COLUMN IF NOT EXISTS assignee_id UUID REFERENCES users(id) ON DELETE SET NULL;
    ALTER TABLE feedback_clusters ADD COLUMN IF NOT EXISTS public_visible BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE feedback_clusters ADD COLUMN IF NOT EXISTS upvote_count INTEGER NOT NULL DEFAULT 0;

    CREATE TABLE IF NOT EXISTS feedbacks (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      cluster_id UUID REFERENCES feedback_clusters(id) ON DELETE SET NULL,
      raw_text TEXT NOT NULL,
      rating INTEGER,
      email TEXT,
      end_user_id TEXT,
      end_user_plan TEXT NOT NULL DEFAULT 'free',
      pii_redacted BOOLEAN NOT NULL DEFAULT FALSE,
      hint_category TEXT,
      category TEXT,
      urgency TEXT,
      sentiment_score REAL,
      summary TEXT,
      tags JSONB NOT NULL DEFAULT '[]'::jsonb,
      embedding vector(${EMBEDDING_DIM}),
      context_json JSONB,
      breadcrumbs_json JSONB NOT NULL DEFAULT '[]'::jsonb,
      app_version TEXT,
      idempotency_key TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      ai_provider TEXT,
      error_message TEXT,
      retry_count INTEGER NOT NULL DEFAULT 0,
      search_tsv tsvector GENERATED ALWAYS AS (
        to_tsvector('english', coalesce(raw_text, '') || ' ' || coalesce(summary, '') || ' ' || coalesce(app_version, ''))
      ) STORED,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      processed_at TIMESTAMPTZ
    );

    ALTER TABLE feedbacks ADD COLUMN IF NOT EXISTS end_user_id TEXT;
    ALTER TABLE feedbacks ADD COLUMN IF NOT EXISTS end_user_plan TEXT NOT NULL DEFAULT 'free';
    ALTER TABLE feedbacks ADD COLUMN IF NOT EXISTS pii_redacted BOOLEAN NOT NULL DEFAULT FALSE;
    ALTER TABLE feedbacks ADD COLUMN IF NOT EXISTS breadcrumbs_json JSONB NOT NULL DEFAULT '[]'::jsonb;
    ALTER TABLE feedbacks ADD COLUMN IF NOT EXISTS retry_count INTEGER NOT NULL DEFAULT 0;

    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'feedbacks' AND column_name = 'search_tsv'
      ) THEN
        ALTER TABLE feedbacks ADD COLUMN search_tsv tsvector GENERATED ALWAYS AS (
          to_tsvector('english', coalesce(raw_text, '') || ' ' || coalesce(summary, '') || ' ' || coalesce(app_version, ''))
        ) STORED;
      END IF;
    END
    $$;

    CREATE TABLE IF NOT EXISTS cluster_comments (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      cluster_id UUID NOT NULL REFERENCES feedback_clusters(id) ON DELETE CASCADE,
      user_id UUID REFERENCES users(id) ON DELETE SET NULL,
      author_name TEXT NOT NULL,
      body TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS alert_rules (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      enabled BOOLEAN NOT NULL DEFAULT TRUE,
      categories JSONB NOT NULL DEFAULT '["bug","performance"]'::jsonb,
      window_minutes INTEGER NOT NULL DEFAULT 180,
      min_events INTEGER NOT NULL DEFAULT 3,
      z_threshold REAL NOT NULL DEFAULT 2.0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS spike_alerts (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      cluster_id UUID REFERENCES feedback_clusters(id) ON DELETE SET NULL,
      release_id UUID REFERENCES releases(id) ON DELETE SET NULL,
      rule_id UUID REFERENCES alert_rules(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      category TEXT NOT NULL,
      baseline_mean REAL NOT NULL,
      current_count INTEGER NOT NULL,
      z_score REAL NOT NULL,
      ratio REAL NOT NULL,
      acknowledged BOOLEAN NOT NULL DEFAULT FALSE,
      webhook_delivered BOOLEAN NOT NULL DEFAULT FALSE,
      triggered_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    ALTER TABLE spike_alerts ADD COLUMN IF NOT EXISTS rule_id UUID REFERENCES alert_rules(id) ON DELETE SET NULL;

    CREATE TABLE IF NOT EXISTS webhook_deliveries (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      alert_id UUID REFERENCES spike_alerts(id) ON DELETE SET NULL,
      event_type TEXT NOT NULL,
      target_url TEXT NOT NULL,
      format TEXT NOT NULL DEFAULT 'generic',
      payload_json JSONB NOT NULL,
      status TEXT NOT NULL DEFAULT 'queued',
      http_status INTEGER,
      attempts INTEGER NOT NULL DEFAULT 0,
      latency_ms INTEGER,
      last_error TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      delivered_at TIMESTAMPTZ
    );

    CREATE TABLE IF NOT EXISTS roadmap_votes (
      cluster_id UUID NOT NULL REFERENCES feedback_clusters(id) ON DELETE CASCADE,
      voter_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (cluster_id, voter_hash)
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      project_id UUID REFERENCES projects(id) ON DELETE CASCADE,
      user_id UUID REFERENCES users(id) ON DELETE SET NULL,
      actor_email TEXT NOT NULL,
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT,
      metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE UNIQUE INDEX IF NOT EXISTS feedbacks_project_idempotency_uq
      ON feedbacks (project_id, idempotency_key)
      WHERE idempotency_key IS NOT NULL;

    CREATE INDEX IF NOT EXISTS feedbacks_project_created_idx
      ON feedbacks (project_id, created_at DESC);

    CREATE INDEX IF NOT EXISTS feedbacks_cluster_idx
      ON feedbacks (cluster_id);

    CREATE INDEX IF NOT EXISTS feedbacks_search_tsv_gin_idx
      ON feedbacks USING GIN (search_tsv);

    CREATE INDEX IF NOT EXISTS clusters_project_impact_idx
      ON feedback_clusters (project_id, impact_score DESC);

    CREATE INDEX IF NOT EXISTS clusters_centroid_hnsw_idx
      ON feedback_clusters USING hnsw (centroid vector_cosine_ops);

    CREATE INDEX IF NOT EXISTS feedbacks_embedding_hnsw_idx
      ON feedbacks USING hnsw (embedding vector_cosine_ops);

    CREATE INDEX IF NOT EXISTS spike_alerts_project_idx
      ON spike_alerts (project_id, triggered_at DESC);

    CREATE INDEX IF NOT EXISTS webhook_deliveries_project_idx
      ON webhook_deliveries (project_id, created_at DESC);

    CREATE INDEX IF NOT EXISTS audit_logs_project_idx
      ON audit_logs (project_id, created_at DESC);
  `);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const config = loadConfig();
  const pool = new pg.Pool({ connectionString: config.databaseUrl });
  runMigrations(pool)
    .then(() => {
      console.log('[pulsebox-api] v2 migrations applied successfully (pgvector + FTS + RBAC + Webhooks).');
    })
    .catch((err) => {
      console.error('[pulsebox-api] Migration failed:', err);
      process.exitCode = 1;
    })
    .finally(() => pool.end());
}
