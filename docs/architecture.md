# PulseBox v2.0 Architecture & Engineering Decisions (ADRs)

This document captures the key technical trade-offs behind PulseBox v2.0 so engineers and reviewers can inspect *why* each subsystem is designed the way it is.

---

## ADR-01: Shadow DOM Isolation + Strict `<10KB` Gzip Budget for Widget SDK v2

**Context:** Embeddable scripts execute inside untrusted host DOM trees with arbitrary CSS frameworks (Tailwind preflight, Bootstrap, `!important` overrides) and flaky mobile networks.

**Decision:**
- Author `apps/widget` in zero-dependency Vanilla TypeScript compiled via Vite library mode (`iife` + `es`).
- Mount inside `host.attachShadow({ mode: 'open' })` with `:host { all: initial }` and CSS custom property theme tokens (`light` / `dark` / `auto`) so hostile host CSS never leaks inward.
- Include `ErrorRingBuffer` (capacity 5), `BreadcrumbBuffer` (capacity 10 capturing failed `fetch >= 400`, interactive clicks, and SPA `pushState`/`popstate` navigation without logging auth headers), client-side Luhn/JWT/API-key `scrubClientPii()`, and an `OfflineQueue` backed by `localStorage` that auto-flushes to `/v1/ingest/batch` on `window.online`.
- Enforce a strict `10.00 KB` gzipped budget in `apps/widget/scripts/check-size.mjs` (v2.0 ships at `8.48 KB` gzipped).

---

## ADR-02: Zero-Downtime Key Rotation, Atomic Rate Limiting & Defense-in-Depth PII Shield

**Context:** `/v1/ingest` is exposed publicly on client websites. Rotating leaked keys normally breaks cached browser tabs immediately, fixed-window rate limits suffer boundary bursts, retry storms cause duplicate rows, and users frequently paste credit cards or Bearer tokens into bug reports.

**Decision:**
- **24-Hour Key Rotation Grace Window:** `POST /v1/projects/:id/rotate-key` atomically moves `public_key -> previous_public_key`, generates a new key, and timestamps `key_rotated_at = NOW()`. Ingest accepts `previous_public_key` while `NOW() - key_rotated_at <= 24h`, then hard-rejects it (`401`).
- **Atomic Redis Lua Sliding-Window Rate Limiter:** Single atomic Lua script (`ZREMRANGEBYSCORE` + `ZCARD` + `ZADD` + `PEXPIRE`) keyed by `pb:rl:{projectId}:{clientIp}` — verified under 25 concurrent requests against limit 10 (strictly 10×`202`, 15×`429`).
- **Concurrency-Safe Idempotency:** Partial unique index `(project_id, idempotency_key) WHERE idempotency_key IS NOT NULL` paired with `INSERT ... ON CONFLICT DO UPDATE ... RETURNING id, (xmax = 0) AS inserted` guarantees strictly 1 DB row under 30 concurrent retries.
- **Double-Layer PII Redaction:** Both the Widget SDK and API `scrubPii()` redact Luhn-validated payment cards, Bearer/JWT tokens, API keys, phone numbers, and inline emails before database storage or external LLM calls.

---

## ADR-03: Concurrency-Safe Incremental `pgvector` Clustering with Advisory Locking

**Context:** Standard `SELECT ... FOR UPDATE` locks existing cluster rows, but on a cold start (0 clusters yet) 20 concurrent workers see zero matching rows simultaneously and would create 20 duplicate clusters for the exact same incident.

**Decision:**
- Acquire a transaction-scoped PostgreSQL advisory lock keyed by `(projectId, category)`:
  ```sql
  SELECT pg_advisory_xact_lock(hashtext($1 || ':' || $2));
  ```
- Within that serialized transaction scope, run nearest-neighbor `pgvector` HNSW cosine lookup (`<=>`), attach if `similarity >= threshold`, update running L2-normalized centroid atomically:
  $$\mathbf{c}_{\text{next}} = \frac{\mathbf{c}_{\text{old}} \cdot n + \mathbf{v}_{\text{new}}}{\|\mathbf{c}_{\text{old}} \cdot n + \mathbf{v}_{\text{new}}\|_2}$$
- Verified by Layer 4 Stress Test: 20 parallel cold-start worker jobs produce strictly **1 cluster**, `feedback_count = 20`, unit-norm centroid, and **0 deadlocks**.
- Supports manual **Merge** (ordered `FOR UPDATE` locking to avoid deadlocks), **Split / Reassign** individual feedbacks, and full **Re-cluster** jobs via BullMQ.

---

## ADR-04: Hybrid Retrieval with Reciprocal Rank Fusion (RRF, $k=60$)

**Context:** Pure vector search excels at paraphrased meaning ("card checkout broken") but misses exact technical identifiers (`ERR_STRIPE_500`, `v2.4.0`), whereas pure keyword search misses synonyms.

**Decision:**
- Maintain a generated PostgreSQL `tsvector` column (`search_tsv`, GIN-indexed) alongside the 384-dim `pgvector` HNSW index.
- On `GET /v1/projects/:id/feedbacks?q=...`, compute both `ftsRank` (`ts_rank_cd`) and `vectorRank` (`embedding <=> queryVec`) inside a single SQL CTE and fuse them via Reciprocal Rank Fusion:
  $$\text{RRF}(d) = \frac{1}{60 + \text{rank}_{\text{FTS}}(d)} + \frac{1}{60 + \text{rank}_{\text{vec}}(d)}$$

---

## ADR-05: Impact Score v2, Alert Rules, HMAC Webhooks & Real-Time SSE

- **Impact Score v2 (0–100):** Combines anti-spam blended volume (40% raw count + 60% distinct `unique_users_count`), sentiment negativity, urgency severity ratio, 24h velocity, attached crash ratio, and B2B Customer Plan weights (`Enterprise` 2.5x / `Pro` 1.5x).
- **Reliable Webhook Delivery:** Spike detection evaluates configurable `alert_rules` and enqueues jobs onto BullMQ `webhookQueue` (exponential backoff). Each request is formatted for Generic JSON, Slack Block Kit, or Discord Embed and signed with `X-PulseBox-Signature: t=<unix>,v1=<hmac_sha256>` verifiable via constant-time `verifyWebhookSignature()` with a 5-minute replay tolerance.
- **Live SSE over Redis Pub/Sub:** API and Worker publish typed `LiveProjectEvent` messages to `pb:events:{projectId}`; `/v1/projects/:id/stream` bridges Redis subscriptions to browser `EventSource` clients with 15s keepalive pings.
- **Multi-Tenant RBAC:** Zero-dependency `crypto.scrypt` password hashing + HS256 JWTs + 4-tier hierarchy (`viewer < member < admin < owner`) + `audit_logs` trail on every security and triage mutation.
