# PulseBox v2.0

**Production-grade embeddable feedback intelligence platform: `<10KB` Shadow DOM Widget SDK, Hybrid RRF (`pgvector` + PostgreSQL FTS) Search, Multi-Tenant RBAC, PII Redaction Shield, HMAC Webhooks, Live SSE, and Public Roadmap.**

PulseBox converts raw customer feedback into prioritized engineering action. Drop a single `<script>` tag into any web app to capture reports alongside session breadcrumbs, runtime stack traces, and customer plan metadata (`identify()`), scrub secrets & credit cards on both client and server, cluster semantically equivalent issues atomically in PostgreSQL (`pgvector`), trigger signed Slack/Discord/Generic webhooks on post-release spikes, and publish customer-facing roadmaps with duplicate-safe upvoting.

---

## Key Engineering Highlights (v2.0)

- **Zero-Dependency Shadow DOM Widget SDK v2 (`8.48 KB` gzip — strictly `<10 KB` CI budget):**
  - Isolated via `attachShadow({ mode: 'open' })` + `:host { all: initial }` with verified immunity to hostile host CSS resets.
  - Captures runtime errors (`ErrorRingBuffer`, last 5 errors/rejections/`console.error`) + session **Breadcrumbs** (failed `fetch >= 400` with status & latency, interactive clicks, SPA `pushState`/`popstate` navigation).
  - Built-in **Client-Side PII Scrubber** (Luhn payment cards, Bearer/JWT tokens, API keys), **Offline `localStorage` Queue** with auto-flush via `/v1/ingest/batch` on reconnect, `identify()` B2B plan metadata, Light/Dark/Auto theme tokens, `EN`/`VI` i18n, Remote SDK Config, and WCAG keyboard (`Esc`) + ARIA modal support.
- **Enterprise Auth, 4-Tier RBAC & Zero-Downtime Key Rotation:**
  - `crypto.scrypt` password hashing + HS256 Access/Refresh JWTs + `viewer < member < admin < owner` project RBAC guards + immutable `audit_logs`.
  - Zero-downtime `POST /v1/projects/:id/rotate-key` keeping `previous_public_key` valid for a configurable **24-hour grace window** while rotating active keys and HMAC webhook secrets.
- **Defense-in-Depth Ingest Security:**
  - Per-project CORS `allowedOrigins` enforcement, atomic **Redis Lua sliding-window rate limiter** per `(projectId, clientIP)`, atomic PostgreSQL `ON CONFLICT` `idempotencyKey` deduplication (safe under 30+ concurrent retry storms), and **Server-Side PII Redaction** before DB write or LLM dispatch.
- **Concurrency-Safe `pgvector` Clustering & Impact Score v2:**
  - `pg_advisory_xact_lock(hashtext(projectId || ':' || category))` eliminates cold-start duplicate cluster creation under 20+ parallel BullMQ workers.
  - Supports **Merge** clusters, **Split / Reassign** individual feedback items with atomic centroid recomputation, and full **Re-cluster** jobs.
  - **Impact Score v2** blends unique affected users (anti-spam damping) + B2B Customer Plan weights (`Enterprise` 2.5x / `Pro` 1.5x) + negativity + urgency + 24h velocity + crash evidence.
- **Hybrid Retrieval (Reciprocal Rank Fusion `k=60`) & Release Regression Diff:**
  - Fuses PostgreSQL Full-Text Search (`tsvector` + GIN + `ts_rank_cd`) with `pgvector` HNSW cosine distance (`<=>`) in a single SQL CTE so both exact error codes (`ERR_STRIPE_500`) and semantic intent queries rank #1.
  - **Release Regression Diff** compares 72h before vs after any release (bug rate delta, sentiment delta, crash logs, top clusters) + CSV & JSON exports.
- **Reliable HMAC-SHA256 Webhooks, DLQ Recovery & Real-Time SSE:**
  - Configurable **Alert Rules**, BullMQ exponential-backoff webhook delivery worker supporting **Slack Block Kit**, **Discord Rich Embeds**, and **Generic Signed JSON** with Stripe-style `X-PulseBox-Signature: t=...,v1=...` headers and delivery audit logs.
  - **Dead Letter Queue (DLQ)** inspector + 1-click job retry, and live **Server-Sent Events (`EventSource`)** backed by Redis Pub/Sub.
- **Public Roadmap & Upvote Portal (`/p/:slug`):**
  - Unauthenticated customer board grouped by Planned / Investigating / Under Review / Shipped + Changelog sidebar + SHA-256 fingerprint-deduplicated toggle upvoting.

---

## Architecture

```mermaid
flowchart LR
    Host["Any Host Web App"] -->|"<script src='/sdk/pulsebox.js'>"| Widget["Shadow DOM Widget v2<br/>(8.48KB gzip · Breadcrumbs · PII Shield · Offline Queue)"]
    Widget -->|"POST /v1/ingest & /batch<br/>(24h Key Grace · Lua Rate Limit · PII Scrub)"| API["Hono API v2<br/>(JWT/RBAC · Hybrid RRF · SSE)"]
    API -->|"Persist + FTS GIN + Audit"| PG[("PostgreSQL 16<br/>+ pgvector HNSW")]
    API -->|"Enqueue Jobs + Pub/Sub"| Redis[("Redis 7<br/>+ BullMQ (3 Queues)")]
    Redis --> Worker["BullMQ Multi-Queue Worker<br/>(Feedback · Webhook · Recluster)"]
    Worker -->|"Advisory Lock + Running Centroid<br/>+ Z-Score Alert Rules"| PG
    Worker -->|"HMAC-SHA256 Signed<br/>Slack / Discord / JSON"| Hooks["External Webhooks"]
    Redis -.->|"SSE Live Stream"| Dashboard["React 19 Dashboard<br/>(7 Views + Playground)"]
    Dashboard --> API
    Customers["End Users (No Auth)"] --> Public["Public Roadmap /p/:slug<br/>(Fingerprint-Dedup Upvotes)"]
    Public --> API
```

Deep-dive design decisions & trade-offs are documented in [docs/architecture.md](docs/architecture.md).

---

## Quickstart

### Option A: Full Stack via Docker Compose

```bash
cp .env.example .env
docker compose up --build
```

- **Team Dashboard (Auth + Live SSE + 7 Views):** http://localhost:5173
- **Public Roadmap Portal (No Login):** http://localhost:5173/p/shopflow-web
- **API & Swagger OpenAPI 3.1 Docs:** http://localhost:4000/docs
- **Health Diagnostics (`pgvector` + Redis + Queues):** http://localhost:4000/health
- **Compiled Widget SDK (`<10KB` gzip):** http://localhost:4000/sdk/pulsebox.js

Seeded 1-Click RBAC Demo Accounts (password: `pulsebox123`):
- **Owner:** `admin@pulsebox.dev` (full admin, key rotation, member management)
- **Engineer:** `member@pulsebox.dev` (triage, merge/split, internal comments)
- **Viewer:** `viewer@pulsebox.dev` (read-only RBAC guard verification)

### Option B: Local Development

```bash
npm install
npm run infra:up        # Starts pgvector (port 5433) & Redis (port 6380)
npm run build:widget    # Compiles <10KB IIFE widget bundle + verifies size budget
npm run db:migrate      # Applies idempotent v2 schema (pgvector + FTS + RBAC + Webhooks)
npm run db:seed         # Seeds 3 RBAC users, 2 projects, 6 releases, 26 feedbacks, 8 clusters

# Run in separate terminals:
npm run dev:api
npm run dev:worker
npm run dev:web
```

---

## 5-Layer Testing Pyramid & Verification

PulseBox v2.0 ships with a complete **5-layer automated test suite** (verified in CI on every push):

| Layer | Directory | What It Proves |
|---|---|---|
| **1. Unit Tests** | `tests/unit/` | Vector math, running centroid, Impact Score v2 anti-spam/Enterprise weights, RRF fusion, Z-score spikes, Luhn/JWT/API-key PII scrubbing, `scrypt` + HS256 JWT + 4×4 RBAC matrix, HMAC-SHA256 webhook verification & Slack/Discord formatters, Origin wildcard matching |
| **2. Widget DOM & React 19 Component Tests** | `tests/dom/` | `happy-dom` Shadow DOM rendering, `EN/VI` i18n, Dark theme, `Esc` ARIA accessibility, failed `fetch` breadcrumb capture, client PII scrubbing, offline `localStorage` queue & auto-flush; `@testing-library/react` tests for `AuthPage`, `PublicRoadmap`, `SemanticSearch`, `ClusterDrawer` |
| **3. Real Postgres/pgvector + Redis Integration** | `tests/integration/` | Full Auth & RBAC `401`/`403` enforcement, 24h key rotation grace window & expiry, server-side PII redaction in DB, batch ingest, Hybrid RRF search, cluster merge + split/reassign, release regression diff, CSV/JSON export, real local HTTP HMAC webhook retry (500 → 200), DLQ failure & recovery, real Redis Pub/Sub SSE streaming, Public Roadmap upvote toggle |
| **4. Concurrency & Stress Tests** | `tests/stress/` | **20 parallel** cold-start worker clustering jobs → strictly **1 cluster**, unit-norm centroid, `0` deadlocks; **30 concurrent** identical `idempotencyKey` requests → strictly **1 DB row**; **25 concurrent** requests vs rate limit `10` → strictly `10` HTTP `202` + `15` HTTP `429` |
| **5. Playwright Real Chromium E2E** | `tests/e2e/` | Real headless Chromium verifying (1) Hostile 40px CSS host page mounting `/sdk/pulsebox.js` with Shadow DOM immunity & PII redaction, (2) Dashboard login + green `LIVE SSE` badge + cluster comment + Hybrid RRF search, (3) Incognito `/p/shopflow-web` upvote persisting across reload |

```bash
# Layer 1 — Unit tests
npm run test:unit

# Layer 2 — Widget Shadow DOM & React 19 component tests
npm run test:dom

# Layer 3 & 4 — Real Postgres (pgvector) + Redis Integration & Concurrency Stress
npm run test:integration
npm run test:stress

# Full Layers 1–4 with V8 Coverage Report (84.36% statements / 93.69% functions)
npm run test:coverage

# Layer 5 — Playwright Real Chromium Browser E2E (with stack running)
npm run test:e2e

# Strict TypeScript check + full 5-workspace build + <10KB widget check
npm run typecheck && npm run build
```

---

## Tech Stack

| Layer | Technology |
|---|---|
| Embeddable SDK | Vanilla TypeScript, Shadow DOM, Vite Library Mode (`iife` + `es`, `8.48 KB` gzip) |
| Dashboard & Portal | React 19, Vite, Tailwind CSS v4, Recharts, Lucide Icons, native `EventSource` SSE |
| API Server | Node.js 22, Hono, `pg` + Drizzle schema, Zod, native `crypto` (scrypt/HS256/HMAC), OpenAPI 3.1 |
| Async & Real-Time | BullMQ (3 queues: `feedback`, `webhook`, `recluster`), Redis 7 (Lua rate limiter + Pub/Sub) |
| Database & Search | PostgreSQL 16 + `pgvector` HNSW (384-dim) + PostgreSQL `tsvector` GIN Hybrid RRF |
| Quality & CI | Vitest, `@vitest/coverage-v8`, `happy-dom`, Testing Library, Playwright Chromium, GitHub Actions |
