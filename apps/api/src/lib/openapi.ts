export const openApiSpec = {
  openapi: '3.1.0',
  info: {
    title: 'PulseBox Intelligence API',
    version: '2.0.0',
    description:
      'Production-grade embeddable feedback platform: JWT/RBAC multi-tenant auth, key rotation with 24h grace window, server-side PII scrubbing, Redis sliding-window rate limiting & idempotency, Hybrid RRF (pgvector + PostgreSQL FTS) search, BullMQ HMAC webhook delivery, DLQ recovery, real-time SSE, and Public Roadmap portal.',
  },
  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
      },
    },
  },
  paths: {
    '/health': {
      get: {
        summary: 'Health check (Postgres + pgvector + Redis + BullMQ queues)',
        responses: { '200': { description: 'Healthy status snapshot' } },
      },
    },
    '/sdk/pulsebox.js': {
      get: {
        summary: 'Compiled embeddable Shadow DOM widget (<10KB gzipped IIFE)',
        responses: { '200': { description: 'JavaScript SDK bundle' } },
      },
    },
    '/v1/sdk/config/{projectKey}': {
      get: {
        summary: 'Fetch remote widget configuration (theme, accent, position, locale, title)',
        responses: { '200': { description: 'Remote widget config' } },
      },
    },
    '/v1/auth/register': {
      post: { summary: 'Register a new user account', responses: { '201': { description: 'Access & refresh JWT tokens + user' } } },
    },
    '/v1/auth/login': {
      post: { summary: 'Authenticate with email & password', responses: { '200': { description: 'Access & refresh JWT tokens + user' } } },
    },
    '/v1/auth/refresh': {
      post: { summary: 'Refresh access token using a refresh JWT', responses: { '200': { description: 'Fresh token pair' } } },
    },
    '/v1/auth/me': {
      get: {
        security: [{ bearerAuth: [] }],
        summary: 'Get authenticated user profile',
        responses: { '200': { description: 'Current user' } },
      },
    },
    '/v1/ingest': {
      post: {
        summary: 'Ingest single user feedback (public CORS, 24h key rotation grace, PII scrubbing, rate-limited, idempotent)',
        responses: {
          '202': { description: 'Accepted and queued for AI analysis & pgvector clustering' },
          '200': { description: 'Deduplicated replay via idempotencyKey' },
          '403': { description: 'Origin not allowed by project CORS policy' },
          '429': { description: 'Sliding-window rate limit exceeded' },
        },
      },
    },
    '/v1/ingest/batch': {
      post: {
        summary: 'Batch ingest up to 25 feedback items (offline queue flush)',
        responses: { '202': { description: 'Batch accepted with per-item deduplication status' } },
      },
    },
    '/v1/projects': {
      get: { security: [{ bearerAuth: [] }], summary: 'List projects accessible to authenticated user', responses: { '200': { description: 'Project list' } } },
      post: { security: [{ bearerAuth: [] }], summary: 'Create project (assigns caller as owner)', responses: { '201': { description: 'Created project' } } },
    },
    '/v1/projects/{id}': {
      patch: { security: [{ bearerAuth: [] }], summary: 'Update project settings, webhook config, or remote widget config (admin+)', responses: { '200': { description: 'Updated project' } } },
      delete: { security: [{ bearerAuth: [] }], summary: 'Delete project (owner only)', responses: { '200': { description: 'Deleted' } } },
    },
    '/v1/projects/{id}/rotate-key': {
      post: { security: [{ bearerAuth: [] }], summary: 'Rotate public API key with 24h grace window and/or webhook secret (admin+)', responses: { '200': { description: 'Rotated credentials' } } },
    },
    '/v1/projects/{id}/members': {
      get: { security: [{ bearerAuth: [] }], summary: 'List project members and RBAC roles', responses: { '200': { description: 'Members list' } } },
      post: { security: [{ bearerAuth: [] }], summary: 'Invite or update member role (admin+)', responses: { '201': { description: 'Member added/updated' } } },
    },
    '/v1/projects/{id}/audit-logs': {
      get: { security: [{ bearerAuth: [] }], summary: 'List immutable security & triage audit logs', responses: { '200': { description: 'Audit logs' } } },
    },
    '/v1/projects/{id}/stream': {
      get: { security: [{ bearerAuth: [] }], summary: 'Real-time Server-Sent Events (SSE) stream over Redis Pub/Sub', responses: { '200': { description: 'text/event-stream' } } },
    },
    '/v1/projects/{id}/clusters': {
      get: { security: [{ bearerAuth: [] }], summary: 'List AI-clustered feedback groups ordered by Impact Score v2', responses: { '200': { description: 'Cluster list' } } },
    },
    '/v1/projects/{id}/recluster': {
      post: { security: [{ bearerAuth: [] }], summary: 'Queue full pgvector re-clustering job for project (admin+)', responses: { '202': { description: 'Re-cluster job queued' } } },
    },
    '/v1/clusters/{id}': {
      get: { security: [{ bearerAuth: [] }], summary: 'Inspect cluster, attached feedbacks, breadcrumbs, runtime errors & internal comments', responses: { '200': { description: 'Cluster details' } } },
      patch: { security: [{ bearerAuth: [] }], summary: 'Update cluster status, title, assignee, or public roadmap visibility (member+)', responses: { '200': { description: 'Updated cluster' } } },
    },
    '/v1/clusters/{id}/merge': {
      post: { security: [{ bearerAuth: [] }], summary: 'Merge cluster into target cluster with atomic centroid recompute (member+)', responses: { '200': { description: 'Merged cluster' } } },
    },
    '/v1/clusters/{id}/comments': {
      post: { security: [{ bearerAuth: [] }], summary: 'Post internal triage comment on a cluster (member+)', responses: { '201': { description: 'Created comment' } } },
    },
    '/v1/projects/{id}/feedbacks': {
      get: { security: [{ bearerAuth: [] }], summary: 'List filtered feedbacks or execute Hybrid RRF (pgvector + PostgreSQL FTS) search (?q=...)', responses: { '200': { description: 'Matching feedbacks with RRF & cosine scores' } } },
    },
    '/v1/projects/{id}/feedbacks/export': {
      get: { security: [{ bearerAuth: [] }], summary: 'Export project feedbacks as CSV or JSON (?format=csv|json)', responses: { '200': { description: 'Downloadable export' } } },
    },
    '/v1/feedbacks/{id}/reassign': {
      post: { security: [{ bearerAuth: [] }], summary: 'Move feedback to another cluster or split into a brand-new cluster (member+)', responses: { '200': { description: 'Updated target cluster' } } },
    },
    '/v1/feedbacks/{id}/retry': {
      post: { security: [{ bearerAuth: [] }], summary: 'Retry a failed DLQ feedback job (member+)', responses: { '202': { description: 'Re-queued' } } },
    },
    '/v1/projects/{id}/jobs/failed': {
      get: { security: [{ bearerAuth: [] }], summary: 'Inspect failed feedbacks in DLQ and queue telemetry', responses: { '200': { description: 'Failed jobs + queue counts' } } },
    },
    '/v1/projects/{id}/analytics': {
      get: { security: [{ bearerAuth: [] }], summary: 'KPI strip, daily sentiment timeline aligned with releases, and spike alerts', responses: { '200': { description: 'Analytics payload' } } },
    },
    '/v1/projects/{id}/releases': {
      get: { security: [{ bearerAuth: [] }], summary: 'List project releases', responses: { '200': { description: 'Releases' } } },
      post: { security: [{ bearerAuth: [] }], summary: 'Record a release marker for spike & regression analysis (member+)', responses: { '201': { description: 'Created release' } } },
    },
    '/v1/projects/{id}/releases/{releaseId}/diff': {
      get: { security: [{ bearerAuth: [] }], summary: 'Compute before vs after release regression diff (bug rate & sentiment delta)', responses: { '200': { description: 'Regression diff report' } } },
    },
    '/v1/projects/{id}/alert-rules': {
      get: { security: [{ bearerAuth: [] }], summary: 'List configurable anomaly alert rules', responses: { '200': { description: 'Alert rules' } } },
      post: { security: [{ bearerAuth: [] }], summary: 'Create alert rule (admin+)', responses: { '201': { description: 'Created rule' } } },
    },
    '/v1/projects/{id}/webhooks/deliveries': {
      get: { security: [{ bearerAuth: [] }], summary: 'Inspect HMAC-signed webhook delivery logs (status, latency, attempts)', responses: { '200': { description: 'Deliveries list' } } },
    },
    '/v1/projects/{id}/webhooks/test': {
      post: { security: [{ bearerAuth: [] }], summary: 'Dispatch signed test ping webhook via BullMQ worker (admin+)', responses: { '202': { description: 'Queued test delivery' } } },
    },
    '/v1/projects/{id}/webhooks/deliveries/{deliveryId}/retry': {
      post: { security: [{ bearerAuth: [] }], summary: 'Retry a failed webhook delivery (admin+)', responses: { '202': { description: 'Re-queued delivery' } } },
    },
    '/v1/public/{slug}/roadmap': {
      get: { summary: 'Public unauthenticated roadmap board & shipped changelog for project', responses: { '200': { description: 'Public roadmap clusters & releases' } } },
    },
    '/v1/public/{slug}/clusters/{clusterId}/vote': {
      post: { summary: 'Toggle public upvote on a visible roadmap cluster (rate-limited, fingerprint deduplicated)', responses: { '200': { description: 'Vote state & updated count' } } },
    },
  },
};

export const docsHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>PulseBox API v2 Docs</title>
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css" />
</head>
<body>
  <div id="swagger-ui"></div>
  <script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui.js"></script>
  <script>
    window.ui = SwaggerUIBundle({ url: '/openapi.json', dom_id: '#swagger-ui' });
  </script>
</body>
</html>`;
