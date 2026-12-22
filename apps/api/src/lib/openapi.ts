export const openApiSpec = {
  openapi: '3.1.0',
  info: {
    title: 'PulseBox Intelligence API',
    version: '1.0.0',
    description:
      'Public ingest API with Redis sliding-window rate limiting & idempotency, plus pgvector semantic clustering, search, and post-release spike analytics.',
  },
  paths: {
    '/health': {
      get: {
        summary: 'Health check (Postgres + pgvector + Redis + BullMQ)',
        responses: { '200': { description: 'Healthy status snapshot' } },
      },
    },
    '/sdk/pulsebox.js': {
      get: {
        summary: 'Compiled embeddable Shadow DOM widget (<10KB gzipped IIFE)',
        responses: { '200': { description: 'JavaScript SDK bundle' } },
      },
    },
    '/v1/ingest': {
      post: {
        summary: 'Ingest user feedback (public CORS, rate-limited, idempotent)',
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['projectKey', 'text'],
                properties: {
                  projectKey: { type: 'string', example: 'pb_live_shopflow_demo' },
                  text: { type: 'string', example: 'Checkout crashed with 500 on Stripe pay' },
                  rating: { type: 'integer', minimum: 1, maximum: 5 },
                  hintCategory: { type: 'string', enum: ['bug', 'feature', 'ux', 'performance', 'pricing', 'praise'] },
                  idempotencyKey: { type: 'string', example: 'pb_m4k2_98ab12' },
                },
              },
            },
          },
        },
        responses: {
          '202': { description: 'Accepted and queued for AI analysis & pgvector clustering' },
          '200': { description: 'Deduplicated replay via idempotencyKey' },
          '403': { description: 'Origin not allowed by project CORS policy' },
          '429': { description: 'Sliding-window rate limit exceeded' },
        },
      },
    },
    '/v1/projects': {
      get: { summary: 'List projects', responses: { '200': { description: 'Project list' } } },
      post: { summary: 'Create project', responses: { '201': { description: 'Created project' } } },
    },
    '/v1/projects/{id}/clusters': {
      get: {
        summary: 'List AI-clustered feedback groups ordered by Impact Score',
        responses: { '200': { description: 'Cluster list' } },
      },
    },
    '/v1/clusters/{id}': {
      get: { summary: 'Inspect cluster and all attached feedback & runtime errors', responses: { '200': { description: 'Cluster details' } } },
      patch: { summary: 'Update cluster workflow status or title', responses: { '200': { description: 'Updated cluster' } } },
    },
    '/v1/clusters/{id}/merge': {
      post: { summary: 'Merge cluster into target cluster and recompute pgvector centroid', responses: { '200': { description: 'Merged cluster' } } },
    },
    '/v1/projects/{id}/feedbacks': {
      get: {
        summary: 'List feedbacks or run pgvector semantic similarity search (?q=...)',
        responses: { '200': { description: 'Matching feedbacks with cosine similarity score' } },
      },
    },
    '/v1/projects/{id}/analytics': {
      get: {
        summary: 'KPI strip, daily sentiment timeline aligned with releases, and spike alerts',
        responses: { '200': { description: 'Analytics payload' } },
      },
    },
    '/v1/projects/{id}/releases': {
      get: { summary: 'List project releases', responses: { '200': { description: 'Releases' } } },
      post: { summary: 'Record a release marker for spike correlation', responses: { '201': { description: 'Created release' } } },
    },
  },
};

export const docsHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>PulseBox API Docs</title>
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
