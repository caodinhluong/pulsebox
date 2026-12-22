# PulseBox Architecture & Engineering Decisions (ADRs)

This document captures the key technical trade-offs behind PulseBox so reviewers can inspect *why* each subsystem is designed the way it is.

---

## ADR-01: Shadow DOM Isolation + Strict `<10KB` Gzip Budget for the Embeddable SDK

**Context:** Embeddable scripts run on untrusted host DOM trees with arbitrary CSS frameworks (Tailwind preflight, Bootstrap, aggressive global selectors) and slow mobile networks.

**Decision:**
- Author `apps/widget` in zero-dependency Vanilla TypeScript compiled with Vite library mode (`iife` + `es`).
- Mount inside `host.attachShadow({ mode: 'open' })` with `:host { all: initial }` so host styles never leak inward and widget styles never leak outward.
- Capture runtime errors via a fixed-capacity ring buffer (`ErrorRingBuffer`, capacity = 5) listening to `error`, `unhandledrejection`, and a safe non-breaking wrapper on `console.error`.
- Enforce a hard `10 KB` gzipped budget in `apps/widget/scripts/check-size.mjs` on every build and CI run.

---

## ADR-02: Atomic Redis Lua Sliding-Window Rate Limiting & Idempotent Public Ingest

**Context:** `/v1/ingest` is exposed publicly on client websites without user login. Fixed-window counters suffer from boundary bursts (2x limit across minute boundaries), and flaky mobile networks retry `POST` requests.

**Decision:**
- Implement a **sliding-window log** using a single atomic Redis Lua script (`ZREMRANGEBYSCORE` + `ZCARD` + `ZADD` + `PEXPIRE`) keyed by `pb:rl:{projectId}:{clientIp}`.
- Enforce per-project `allowedOrigins` checks (exact match or `*.domain.com` subdomain match).
- Pair widget submissions with a client-generated `idempotencyKey` backed by a partial unique index `CREATE UNIQUE INDEX ... ON feedbacks (project_id, idempotency_key) WHERE idempotency_key IS NOT NULL`. Duplicate retries return `200 OK` with `deduplicated: true` without re-enqueuing AI work.

---

## ADR-03: Incremental `pgvector` Clustering with Row-Level Locking

**Context:** Running global K-means / HDBSCAN over all historical feedback on every incoming report is slow and destabilizes cluster IDs referenced by product managers.

**Decision:**
- Store L2-normalized 384-dimensional vectors in PostgreSQL (`pgvector`) indexed via HNSW (`vector_cosine_ops`).
- On each processed feedback, open a DB transaction and run a nearest-neighbor lookup filtered by `(project_id, category)` and active status with `FOR UPDATE` row locking:
  ```sql
  SELECT id, centroid::text, feedback_count, (1 - (centroid <=> $2::vector)) AS similarity
  FROM feedback_clusters
  WHERE project_id = $1 AND category = $3 AND status NOT IN ('resolved', 'ignored')
  ORDER BY centroid <=> $2::vector ASC
  LIMIT 1
  FOR UPDATE;
  ```
- If `similarity >= CLUSTER_SIMILARITY_THRESHOLD`, attach the feedback and update the centroid incrementally:
  $$\mathbf{c}_{\text{next}} = \frac{\mathbf{c}_{\text{old}} \cdot n + \mathbf{v}_{\text{new}}}{\|\mathbf{c}_{\text{old}} \cdot n + \mathbf{v}_{\text{new}}\|_2}$$
- Otherwise, initialize a new cluster. Users can also manually merge two clusters via `POST /v1/clusters/:id/merge`, which computes the weighted centroid atomically inside a transaction.

---

## ADR-04: Transparent Impact Score & Post-Release Spike Detection

**Impact Score (0–100):** Replaces opaque LLM priority guesses with a deterministic formula combining:
- Log-scaled report volume (up to 30 pts)
- Sentiment negativity (up to 25 pts)
- Weighted urgency ratio (up to 25 pts)
- 24-hour velocity (up to 12 pts)
- Attached runtime crash evidence ratio (up to 8 pts)

**Spike Detection:** Compares the current rolling window (`bucket 0`) against the previous 12 windows (`buckets 1..12`):
- Computes baseline mean $\mu$ and standard deviation $\sigma$ with a smoothing floor $\sigma_{\text{eff}} = \max(0.5, \sigma)$ so sparse zero-baselines do not explode to $\infty$.
- Triggers only when **all three** hold: `current >= minEvents`, $Z = (x - \mu) / \sigma_{\text{eff}} \ge 2.0$, and `ratio >= 2.0`, subject to a per-cluster cooldown window.
- Automatically correlates alerts with matching `appVersion` or the most recent release within 72 hours.

---

## ADR-05: Dual-Mode AI Engine (Zero-Key Local Mode + Gemini / OpenAI)

**Context:** GitHub reviewers and CI pipelines should not need paid API keys just to verify semantic clustering and vector search.

**Decision:**
- Define a single `AIProvider` interface (`analyzeFeedback` + `embedText`) returning strict Zod-validated output and 384-dim L2-normalized embeddings.
- Support Gemini (`gemini-2.0-flash` + `text-embedding-004`, `outputDimensionality: 384`) and OpenAI (`gpt-4o-mini` + `text-embedding-3-small`, `dimensions: 384`) when keys exist, with automatic fallback to `LocalSemanticProvider`.
- `LocalSemanticProvider` projects domain concepts (dims `0..191`) plus signed FNV-1a unigram/bigram feature hashes (dims `192..383`) into the same 384-dim space so offline `docker compose up` and CI integration tests demonstrate authentic semantic clustering and search.
