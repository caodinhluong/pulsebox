# PulseBox

**Lightweight embeddable feedback widget (`<10KB` Shadow DOM) with `pgvector` semantic clustering and post-release spike detection.**

PulseBox turns raw user feedback into prioritized engineering signal. Drop one `<script>` tag into any web app to capture user reports alongside recent browser runtime errors, asynchronously classify & cluster semantically equivalent issues in PostgreSQL (`pgvector`), and detect post-release bug spikes via rolling-window Z-score analysis.

---

## Key Engineering Highlights

- **Zero-Dependency Shadow DOM Widget (`<10KB` gzipped):** Isolated via `attachShadow({ mode: 'open' })` with `:host { all: initial }` so host CSS resets cannot break layout. Includes a client-side `ErrorRingBuffer` capturing the last 5 uncaught runtime errors, unhandled promise rejections, and `console.error` calls. Enforced by an automated CI bundle-budget check.
- **Hardened Public Ingest Endpoint:** Per-project CORS `allowedOrigins` enforcement (exact & wildcard subdomain), atomic **Redis Lua sliding-window rate limiter** per `(projectId, clientIP)`, and `idempotencyKey` deduplication backed by a partial unique PostgreSQL index.
- **Incremental `pgvector` Semantic Clustering:** BullMQ workers embed incoming feedback into 384-dim L2-normalized vectors, query nearest active clusters via `pgvector` HNSW cosine distance (`<=>`) under a `FOR UPDATE` transaction lock, update running centroids atomically, and recalculate a transparent 0–100 **Impact Score**.
- **Post-Release Spike Detection:** Evaluates 13 rolling time windows per cluster using a smoothed Z-score + minimum absolute floor (`minEvents`) to suppress low-traffic noise, correlates anomalies against recent `releases`, enforces alert cooldowns, and dispatches JSON webhooks.
- **Dual-Mode AI (Zero-Key Local Mode + Gemini/OpenAI):** Works 100% offline out-of-the-box using a deterministic 384-dim ontology + signed feature-hashing embedder, or seamlessly switches to Gemini / OpenAI structured JSON & embeddings when API keys are configured.
- **Built-in Live Widget Playground:** Includes a hostile-CSS sandbox inside the dashboard mounting the real compiled `/sdk/pulsebox.js` bundle, with buttons to inject simulated JS crashes and dispatch a 3-report burst to watch live clustering & spike alerts end-to-end.

---

## Architecture

```mermaid
flowchart LR
    Host["Any Host Web App"] -->|"<script src='/sdk/pulsebox.js'>"| Widget["Shadow DOM Widget<br/>(<10KB gzip + ErrorRingBuffer)"]
    Widget -->|"POST /v1/ingest<br/>(Origin + Lua Rate Limit + Idempotency)"| API["Hono API<br/>(Node.js + Drizzle)"]
    API -->|"Persist raw feedback"| PG[("PostgreSQL 16<br/>+ pgvector HNSW")]
    API -->|"Enqueue job"| Redis[("Redis 7<br/>+ BullMQ")]
    Redis --> Worker["AI & Clustering Worker"]
    Worker -->|"Classify + 384d Embed"| AI["Gemini / OpenAI<br/>or Local Semantic Engine"]
    Worker -->|"Nearest <=> + FOR UPDATE<br/>Running Centroid + Spike Z-Score"| PG
    Dashboard["React 19 Dashboard<br/>+ Semantic Search + Playground"] --> API
```

Deep-dive design decisions & trade-offs are documented in [docs/architecture.md](docs/architecture.md).

---

## Quickstart (1 Command)

### Option A: Full Stack via Docker Compose

```bash
cp .env.example .env
docker compose up --build
```

- **Dashboard & Live Playground:** http://localhost:5173
- **API & Swagger Docs:** http://localhost:4000/docs
- **Health Diagnostics (`pgvector` + Redis + Queue):** http://localhost:4000/health
- **Compiled Widget SDK:** http://localhost:4000/sdk/pulsebox.js

Demo seed data (`ShopFlow Web` with 4 releases, 7 semantic clusters, runtime stack traces, and an active `v2.4.0` checkout spike alert) loads automatically on first startup.

### Option B: Local Development

```bash
npm install
npm run infra:up        # Starts pgvector (port 5433) & Redis (port 6380)
npm run build:widget    # Compiles <10KB IIFE widget bundle + verifies budget
npm run db:migrate      # Enables pgvector extension + tables + HNSW indexes
npm run db:seed         # Loads realistic demo dataset

# Run in separate terminals:
npm run dev:api
npm run dev:worker
npm run dev:web
```

---

## Testing & Verification

```bash
# Unit tests (vector math, running centroid, Z-score spike detector, local NLP, ErrorRingBuffer, origin matcher)
npm test

# Full integration suite against live Postgres (pgvector) + Redis
RUN_INTEGRATION=true npm test

# Strict TypeScript check + full workspace build + widget <10KB gzip check
npm run typecheck && npm run build
```

---

## API Overview

| Method & Path | Purpose |
|---|---|
| `GET /health` | Infrastructure health (`pgvector` version, Redis ping, BullMQ job counts) |
| `GET /sdk/pulsebox.js` | Serves compiled `<10KB` Shadow DOM widget IIFE bundle |
| `POST /v1/ingest` | Public ingest (CORS allowlist, Redis sliding-window rate limit, idempotency dedup) |
| `GET/POST /v1/projects` | List / create tracked projects & issue `pb_live_*` public keys |
| `GET /v1/projects/:id/clusters` | Impact-ranked semantic clusters (`?status=&category=&sort=`) |
| `GET/PATCH /v1/clusters/:id` | Inspect cluster feedbacks + captured runtime errors; update workflow status |
| `POST /v1/clusters/:id/merge` | Atomically merge two clusters and recompute weighted `pgvector` centroid |
| `GET /v1/projects/:id/feedbacks?q=...` | Live `pgvector` cosine semantic similarity search |
| `GET /v1/projects/:id/analytics` | KPI summary, 14-day sentiment timeline, release markers, spike alerts |
| `POST /v1/alerts/:id/acknowledge` | Acknowledge an active post-release spike alert |

Interactive OpenAPI 3.1 docs are available at `/docs` and `/openapi.json`.

---

## Tech Stack

| Layer | Technology |
|---|---|
| Embeddable SDK | Vanilla TypeScript, Shadow DOM, Vite Library Mode (`iife` + `es`) |
| Dashboard Frontend | React 19, Vite, Tailwind CSS v4, Recharts, Lucide Icons |
| API Server | Node.js 22, Hono, Drizzle ORM, Zod, OpenAPI 3.1 |
| Async Pipeline | BullMQ, Redis 7 (Lua sliding-window rate limiter + job queue) |
| Database & Vector | PostgreSQL 16 + `pgvector` (384-dim HNSW cosine indexes) |
| Testing & CI | Vitest, GitHub Actions (`pgvector` + Redis service containers) |
