import pg from 'pg';
import { EMBEDDING_DIM } from '@pulsebox/shared';
import { loadConfig } from '../config.js';

export async function runMigrations(pool: pg.Pool): Promise<void> {
  await pool.query(`CREATE EXTENSION IF NOT EXISTS vector;`);
  await pool.query(`CREATE EXTENSION IF NOT EXISTS pgcrypto;`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS projects (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      public_key TEXT NOT NULL UNIQUE,
      allowed_origins JSONB NOT NULL DEFAULT '["*"]'::jsonb,
      webhook_url TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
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
      avg_sentiment REAL NOT NULL DEFAULT 0,
      impact_score REAL NOT NULL DEFAULT 0,
      tags JSONB NOT NULL DEFAULT '[]'::jsonb,
      first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS feedbacks (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      cluster_id UUID REFERENCES feedback_clusters(id) ON DELETE SET NULL,
      raw_text TEXT NOT NULL,
      rating INTEGER,
      email TEXT,
      hint_category TEXT,
      category TEXT,
      urgency TEXT,
      sentiment_score REAL,
      summary TEXT,
      tags JSONB NOT NULL DEFAULT '[]'::jsonb,
      embedding vector(${EMBEDDING_DIM}),
      context_json JSONB,
      app_version TEXT,
      idempotency_key TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      ai_provider TEXT,
      error_message TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      processed_at TIMESTAMPTZ
    );

    CREATE TABLE IF NOT EXISTS spike_alerts (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      cluster_id UUID REFERENCES feedback_clusters(id) ON DELETE SET NULL,
      release_id UUID REFERENCES releases(id) ON DELETE SET NULL,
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

    CREATE UNIQUE INDEX IF NOT EXISTS feedbacks_project_idempotency_uq
      ON feedbacks (project_id, idempotency_key)
      WHERE idempotency_key IS NOT NULL;

    CREATE INDEX IF NOT EXISTS feedbacks_project_created_idx
      ON feedbacks (project_id, created_at DESC);

    CREATE INDEX IF NOT EXISTS feedbacks_cluster_idx
      ON feedbacks (cluster_id);

    CREATE INDEX IF NOT EXISTS clusters_project_impact_idx
      ON feedback_clusters (project_id, impact_score DESC);

    CREATE INDEX IF NOT EXISTS clusters_centroid_hnsw_idx
      ON feedback_clusters USING hnsw (centroid vector_cosine_ops);

    CREATE INDEX IF NOT EXISTS feedbacks_embedding_hnsw_idx
      ON feedbacks USING hnsw (embedding vector_cosine_ops);

    CREATE INDEX IF NOT EXISTS spike_alerts_project_idx
      ON spike_alerts (project_id, triggered_at DESC);
  `);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const config = loadConfig();
  const pool = new pg.Pool({ connectionString: config.databaseUrl });
  runMigrations(pool)
    .then(() => {
      console.log('[pulsebox-api] Migrations applied successfully (pgvector enabled).');
    })
    .catch((err) => {
      console.error('[pulsebox-api] Migration failed:', err);
      process.exitCode = 1;
    })
    .finally(() => pool.end());
}
