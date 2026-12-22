import pg from 'pg';
import {
  computeImpactScore,
  formatPgVector,
  localAnalyzeFeedback,
  localEmbedText,
  updateRunningCentroid,
  type FeedbackCategory,
  type FeedbackContext,
  type UrgencyLevel,
} from '@pulsebox/shared';
import { loadConfig } from '../config.js';
import { runMigrations } from './migrate.js';

interface SeedFeedbackSpec {
  clusterKey: string;
  clusterTitle: string;
  text: string;
  rating: number;
  hoursAgo: number;
  appVersion: string;
  pathname: string;
  hintCategory?: FeedbackCategory;
  consoleErrors?: FeedbackContext['consoleErrors'];
}

const SHOPFLOW_SEEDS: SeedFeedbackSpec[] = [
  // Cluster 1: Checkout Stripe 500 regression on v2.4.0 (SPIKE!)
  {
    clusterKey: 'checkout',
    clusterTitle: 'Checkout payment failures & 500 crash on Stripe submit',
    text: 'Checkout crashed with a 500 error right after clicking Pay with Stripe card. Order never confirmed.',
    rating: 1,
    hoursAgo: 0.4,
    appVersion: 'v2.4.0',
    pathname: '/checkout/payment',
    hintCategory: 'bug',
    consoleErrors: [
      {
        type: 'error',
        message: "TypeError: Cannot read properties of undefined (reading 'client_secret')",
        source: 'https://app.shopflow.dev/assets/checkout-C8f2.js',
        line: 412,
        column: 19,
        timestamp: new Date(Date.now() - 25 * 60_000).toISOString(),
      },
    ],
  },
  {
    clusterKey: 'checkout',
    clusterTitle: 'Checkout payment failures & 500 crash on Stripe submit',
    text: 'Payment fails on checkout screen since the new release, button spins then throws 500 server error.',
    rating: 1,
    hoursAgo: 0.9,
    appVersion: 'v2.4.0',
    pathname: '/checkout/payment',
    hintCategory: 'bug',
    consoleErrors: [
      {
        type: 'unhandledrejection',
        message: 'HttpError: POST /api/payments/intent failed with status 500',
        timestamp: new Date(Date.now() - 55 * 60_000).toISOString(),
      },
    ],
  },
  {
    clusterKey: 'checkout',
    clusterTitle: 'Checkout payment failures & 500 crash on Stripe submit',
    text: 'Cannot complete credit card payment at checkout. Tried two Visa cards and both crashed with error.',
    rating: 1,
    hoursAgo: 1.5,
    appVersion: 'v2.4.0',
    pathname: '/checkout',
    hintCategory: 'bug',
    consoleErrors: [
      {
        type: 'error',
        message: "TypeError: Cannot read properties of undefined (reading 'client_secret')",
        source: 'https://app.shopflow.dev/assets/checkout-C8f2.js',
        line: 412,
        column: 19,
        timestamp: new Date(Date.now() - 90 * 60_000).toISOString(),
      },
    ],
  },
  {
    clusterKey: 'checkout',
    clusterTitle: 'Checkout payment failures & 500 crash on Stripe submit',
    text: 'Stripe billing checkout is broken after v2.4.0 update, keep getting payment failed popup.',
    rating: 1,
    hoursAgo: 2.1,
    appVersion: 'v2.4.0',
    pathname: '/checkout/payment',
    hintCategory: 'bug',
    consoleErrors: [
      {
        type: 'console.error',
        message: '[StripeElements] PaymentIntent confirmation aborted: 500 Internal Server Error',
        timestamp: new Date(Date.now() - 125 * 60_000).toISOString(),
      },
    ],
  },
  {
    clusterKey: 'checkout',
    clusterTitle: 'Checkout payment failures & 500 crash on Stripe submit',
    text: 'Khong thanh toan duoc bang the tin dung o buoc checkout, bam thanh toan la bao loi 500.',
    rating: 1,
    hoursAgo: 2.6,
    appVersion: 'v2.4.0',
    pathname: '/checkout/payment',
    hintCategory: 'bug',
  },
  {
    clusterKey: 'checkout',
    clusterTitle: 'Checkout payment failures & 500 crash on Stripe submit',
    text: 'Checkout pay button freezes and card payment throws error on Safari desktop.',
    rating: 2,
    hoursAgo: 74,
    appVersion: 'v2.3.0',
    pathname: '/checkout',
    hintCategory: 'bug',
  },

  // Cluster 2: Slow Analytics Dashboard Loading
  {
    clusterKey: 'latency',
    clusterTitle: 'Slow loading & latency on monthly revenue dashboard',
    text: 'The analytics dashboard takes over 9 seconds to finish loading when switching to 90-day range.',
    rating: 2,
    hoursAgo: 18,
    appVersion: 'v2.3.0',
    pathname: '/analytics/revenue',
    hintCategory: 'performance',
  },
  {
    clusterKey: 'latency',
    clusterTitle: 'Slow loading & latency on monthly revenue dashboard',
    text: 'Charts are super laggy and spinner hangs whenever we open quarterly reports.',
    rating: 2,
    hoursAgo: 42,
    appVersion: 'v2.3.0',
    pathname: '/analytics',
    hintCategory: 'performance',
  },
  {
    clusterKey: 'latency',
    clusterTitle: 'Slow loading & latency on monthly revenue dashboard',
    text: 'Dashboard loading is very slow in the morning, almost hitting request timeout.',
    rating: 2,
    hoursAgo: 96,
    appVersion: 'v2.2.0',
    pathname: '/analytics/revenue',
    hintCategory: 'performance',
  },
  {
    clusterKey: 'latency',
    clusterTitle: 'Slow loading & latency on monthly revenue dashboard',
    text: 'Trang thong ke tai rat cham va bi giat khi loc du lieu theo thang.',
    rating: 2,
    hoursAgo: 145,
    appVersion: 'v2.2.0',
    pathname: '/analytics',
    hintCategory: 'performance',
  },

  // Cluster 3: Dark Mode & Custom Theme Support
  {
    clusterKey: 'darkmode',
    clusterTitle: 'Dark mode & custom workspace theme support',
    text: 'Please add a dark mode toggle! Using the white dashboard late at night hurts my eyes.',
    rating: 4,
    hoursAgo: 12,
    appVersion: 'v2.4.0',
    pathname: '/settings/appearance',
    hintCategory: 'feature',
  },
  {
    clusterKey: 'darkmode',
    clusterTitle: 'Dark mode & custom workspace theme support',
    text: 'Would love dark theme support and system preference sync across tabs.',
    rating: 4,
    hoursAgo: 58,
    appVersion: 'v2.3.0',
    pathname: '/settings',
    hintCategory: 'feature',
  },
  {
    clusterKey: 'darkmode',
    clusterTitle: 'Dark mode & custom workspace theme support',
    text: 'Can you add dark mode and custom brand accent color for client portals?',
    rating: 4,
    hoursAgo: 120,
    appVersion: 'v2.2.0',
    pathname: '/settings/branding',
    hintCategory: 'feature',
  },
  {
    clusterKey: 'darkmode',
    clusterTitle: 'Dark mode & custom workspace theme support',
    text: 'Nho team bo sung che do toi (dark mode) cho trang quan tri nhe.',
    rating: 4,
    hoursAgo: 210,
    appVersion: 'v2.1.0',
    pathname: '/dashboard',
    hintCategory: 'feature',
  },

  // Cluster 4: CSV / PDF Export Reporting
  {
    clusterKey: 'export',
    clusterTitle: 'Scheduled CSV & PDF executive report exports',
    text: 'We need scheduled PDF and CSV report exports emailed to finance every Monday morning.',
    rating: 3,
    hoursAgo: 26,
    appVersion: 'v2.3.0',
    pathname: '/reports',
    hintCategory: 'feature',
  },
  {
    clusterKey: 'export',
    clusterTitle: 'Scheduled CSV & PDF executive report exports',
    text: 'Please add Excel xlsx export for filtered orders table with UTF-8 Vietnamese support.',
    rating: 4,
    hoursAgo: 88,
    appVersion: 'v2.3.0',
    pathname: '/orders',
    hintCategory: 'feature',
  },
  {
    clusterKey: 'export',
    clusterTitle: 'Scheduled CSV & PDF executive report exports',
    text: 'Exporting monthly summary report to PDF would save our ops team 2 hours a week.',
    rating: 4,
    hoursAgo: 175,
    appVersion: 'v2.2.0',
    pathname: '/reports',
    hintCategory: 'feature',
  },

  // Cluster 5: Mobile Responsive Sidebar Overflow
  {
    clusterKey: 'mobile',
    clusterTitle: 'Mobile Safari sidebar overflow & horizontal scroll UX',
    text: 'On iPhone Safari the navigation sidebar overlaps the table and causes horizontal overflow.',
    rating: 2,
    hoursAgo: 31,
    appVersion: 'v2.3.0',
    pathname: '/orders',
    hintCategory: 'ux',
  },
  {
    clusterKey: 'mobile',
    clusterTitle: 'Mobile Safari sidebar overflow & horizontal scroll UX',
    text: 'Mobile responsive layout is awkward on small screens, filter buttons get clipped.',
    rating: 3,
    hoursAgo: 112,
    appVersion: 'v2.2.0',
    pathname: '/customers',
    hintCategory: 'ux',
  },
  {
    clusterKey: 'mobile',
    clusterTitle: 'Mobile Safari sidebar overflow & horizontal scroll UX',
    text: 'Mo tren dien thoai bi tran man hinh ngang o bang don hang, kho bam nut loc.',
    rating: 2,
    hoursAgo: 240,
    appVersion: 'v2.1.0',
    pathname: '/orders',
    hintCategory: 'ux',
  },

  // Cluster 6: Slack / Linear Webhook Integrations
  {
    clusterKey: 'integrations',
    clusterTitle: 'Slack, Telegram & Linear alert webhook integrations',
    text: 'Would love native Slack and Linear webhook integration when high urgency tickets arrive.',
    rating: 4,
    hoursAgo: 64,
    appVersion: 'v2.3.0',
    pathname: '/settings/webhooks',
    hintCategory: 'feature',
  },
  {
    clusterKey: 'integrations',
    clusterTitle: 'Slack, Telegram & Linear alert webhook integrations',
    text: 'Can we connect Telegram bot notifications for realtime order alerts via webhook API?',
    rating: 4,
    hoursAgo: 192,
    appVersion: 'v2.2.0',
    pathname: '/settings/integrations',
    hintCategory: 'feature',
  },

  // Cluster 7: Positive Praise on v2.3 Search & UX
  {
    clusterKey: 'praise',
    clusterTitle: 'Positive praise for fast Cmd+K search & clean workflow',
    text: 'Love the new v2.3 keyboard search shortcut! Super smooth, fast, and intuitive UI.',
    rating: 5,
    hoursAgo: 48,
    appVersion: 'v2.3.0',
    pathname: '/dashboard',
    hintCategory: 'praise',
  },
  {
    clusterKey: 'praise',
    clusterTitle: 'Positive praise for fast Cmd+K search & clean workflow',
    text: 'Awesome update! Order triage is much cleaner and faster than before, thanks team.',
    rating: 5,
    hoursAgo: 80,
    appVersion: 'v2.3.0',
    pathname: '/orders',
    hintCategory: 'praise',
  },
  {
    clusterKey: 'praise',
    clusterTitle: 'Positive praise for fast Cmd+K search & clean workflow',
    text: 'Giao dien moi rat muot va dep, tim kiem nhanh hon truoc rat nhieu!',
    rating: 5,
    hoursAgo: 160,
    appVersion: 'v2.2.0',
    pathname: '/dashboard',
    hintCategory: 'praise',
  },
];

export async function runSeed(pool: pg.Pool, force = false): Promise<void> {
  await runMigrations(pool);

  const existing = await pool.query<{ id: string }>(
    `SELECT id FROM projects WHERE public_key = $1`,
    ['pb_live_shopflow_demo'],
  );

  if (existing.rows.length > 0 && !force) {
    console.log('[pulsebox-seed] Demo data already seeded. Skipping (pass --force to reset).');
    return;
  }

  if (force) {
    await pool.query(`DELETE FROM projects WHERE slug IN ('shopflow-web', 'devboard-cloud')`);
  }

  const now = Date.now();
  const hoursBefore = (h: number) => new Date(now - h * 3600_000).toISOString();

  // 1. Insert Demo Projects
  const proj1Res = await pool.query<{ id: string }>(
    `INSERT INTO projects (name, slug, public_key, allowed_origins, webhook_url)
     VALUES ($1, $2, $3, $4::jsonb, $5)
     RETURNING id`,
    [
      'ShopFlow Web',
      'shopflow-web',
      'pb_live_shopflow_demo',
      JSON.stringify(['*']),
      null,
    ],
  );
  const projectId = proj1Res.rows[0]!.id;

  const proj2Res = await pool.query<{ id: string }>(
    `INSERT INTO projects (name, slug, public_key, allowed_origins, webhook_url)
     VALUES ($1, $2, $3, $4::jsonb, $5)
     RETURNING id`,
    [
      'DevBoard Cloud',
      'devboard-cloud',
      'pb_live_devboard_demo',
      JSON.stringify(['*']),
      null,
    ],
  );
  const proj2Id = proj2Res.rows[0]!.id;

  // 2. Insert Releases
  const releaseDefs = [
    { version: 'v2.1.0', notes: 'Initial order management redesign', hoursAgo: 312 },
    { version: 'v2.2.0', notes: 'Added quarterly analytics & filters', hoursAgo: 196 },
    { version: 'v2.3.0', notes: 'Introduced Cmd+K global search & speed boost', hoursAgo: 92 },
    { version: 'v2.4.0', notes: 'Stripe Elements v3 migration & checkout overhaul', hoursAgo: 3.5 },
  ];

  const releaseIds = new Map<string, string>();
  for (const rel of releaseDefs) {
    const r = await pool.query<{ id: string }>(
      `INSERT INTO releases (project_id, version, notes, released_at)
       VALUES ($1, $2, $3, $4)
       RETURNING id`,
      [projectId, rel.version, rel.notes, hoursBefore(rel.hoursAgo)],
    );
    releaseIds.set(rel.version, r.rows[0]!.id);
  }

  await pool.query(
    `INSERT INTO releases (project_id, version, notes, released_at)
     VALUES ($1, 'v1.0.0', 'Public beta launch', $2), ($1, 'v1.1.0', 'SSO & webhook triggers', $3)`,
    [proj2Id, hoursBefore(168), hoursBefore(24)],
  );

  // 3. Seed Clusters & Feedbacks with authentic pgvector embeddings & running centroids
  const clusterMap = new Map<
    string,
    {
      id: string;
      centroid: number[];
      count: number;
      sentiments: number[];
      urgencies: Partial<Record<UrgencyLevel, number>>;
      recent24h: number;
      withErrors: number;
      firstSeen: Date;
      lastSeen: Date;
      tags: Set<string>;
      category: FeedbackCategory;
    }
  >();

  for (const item of SHOPFLOW_SEEDS) {
    const context: FeedbackContext = {
      url: `https://app.shopflow.dev${item.pathname}`,
      pathname: item.pathname,
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0.0.0',
      viewport: item.clusterKey === 'mobile' ? '390x844' : '1440x900',
      locale: 'en-US',
      appVersion: item.appVersion,
      consoleErrors: item.consoleErrors ?? [],
    };
    const analysis = localAnalyzeFeedback({
      text: item.text,
      rating: item.rating,
      hintCategory: item.hintCategory,
      context,
    });
    const embedding = localEmbedText(item.text);
    const createdDate = new Date(now - item.hoursAgo * 3600_000);

    let cluster = clusterMap.get(item.clusterKey);
    if (!cluster) {
      const cRes = await pool.query<{ id: string }>(
        `INSERT INTO feedback_clusters
          (project_id, title, summary, category, status, centroid, feedback_count, avg_sentiment, impact_score, tags, first_seen_at, last_seen_at)
         VALUES ($1, $2, $3, $4, $5, $6::vector, 1, $7, 50, $8::jsonb, $9, $9)
         RETURNING id`,
        [
          projectId,
          item.clusterTitle,
          analysis.summary,
          analysis.category,
          item.clusterKey === 'checkout' ? 'investigating' : item.clusterKey === 'darkmode' ? 'planned' : 'open',
          formatPgVector(embedding),
          analysis.sentimentScore,
          JSON.stringify(analysis.tags),
          createdDate.toISOString(),
        ],
      );
      cluster = {
        id: cRes.rows[0]!.id,
        centroid: embedding,
        count: 1,
        sentiments: [analysis.sentimentScore],
        urgencies: { [analysis.urgency]: 1 },
        recent24h: item.hoursAgo <= 24 ? 1 : 0,
        withErrors: (item.consoleErrors?.length ?? 0) > 0 ? 1 : 0,
        firstSeen: createdDate,
        lastSeen: createdDate,
        tags: new Set(analysis.tags),
        category: analysis.category,
      };
      clusterMap.set(item.clusterKey, cluster);
    } else {
      cluster.centroid = updateRunningCentroid(cluster.centroid, cluster.count, embedding);
      cluster.count += 1;
      cluster.sentiments.push(analysis.sentimentScore);
      cluster.urgencies[analysis.urgency] = (cluster.urgencies[analysis.urgency] ?? 0) + 1;
      if (item.hoursAgo <= 24) cluster.recent24h += 1;
      if ((item.consoleErrors?.length ?? 0) > 0) cluster.withErrors += 1;
      if (createdDate < cluster.firstSeen) cluster.firstSeen = createdDate;
      if (createdDate > cluster.lastSeen) cluster.lastSeen = createdDate;
      for (const t of analysis.tags) cluster.tags.add(t);
    }

    await pool.query(
      `INSERT INTO feedbacks
        (project_id, cluster_id, raw_text, rating, hint_category, category, urgency, sentiment_score, summary, tags, embedding, context_json, app_version, status, ai_provider, created_at, processed_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11::vector, $12::jsonb, $13, 'processed', 'local', $14, $14)`,
      [
        projectId,
        cluster.id,
        item.text,
        item.rating,
        item.hintCategory ?? null,
        analysis.category,
        analysis.urgency,
        analysis.sentimentScore,
        analysis.summary,
        JSON.stringify(analysis.tags),
        formatPgVector(embedding),
        JSON.stringify(context),
        item.appVersion,
        createdDate.toISOString(),
      ],
    );
  }

  // Update each cluster with final running centroid, avg sentiment, and computed impact score
  for (const [, cluster] of clusterMap.entries()) {
    const avgSentiment =
      Math.round(
        (cluster.sentiments.reduce((a, b) => a + b, 0) / cluster.sentiments.length) * 100,
      ) / 100;
    const impactScore = computeImpactScore({
      count: cluster.count,
      avgSentiment,
      urgencyCounts: cluster.urgencies,
      recent24hCount: cluster.recent24h,
      withConsoleErrorsCount: cluster.withErrors,
    });
    await pool.query(
      `UPDATE feedback_clusters
       SET centroid = $1::vector,
           feedback_count = $2,
           avg_sentiment = $3,
           impact_score = $4,
           tags = $5::jsonb,
           first_seen_at = $6,
           last_seen_at = $7,
           updated_at = NOW()
       WHERE id = $8`,
      [
        formatPgVector(cluster.centroid),
        cluster.count,
        avgSentiment,
        impactScore,
        JSON.stringify(Array.from(cluster.tags).slice(0, 6)),
        cluster.firstSeen.toISOString(),
        cluster.lastSeen.toISOString(),
        cluster.id,
      ],
    );
  }

  // 4. Seed realistic Post-Release Spike Alert for v2.4.0 checkout regression
  const checkoutCluster = clusterMap.get('checkout');
  const v24ReleaseId = releaseIds.get('v2.4.0');
  if (checkoutCluster && v24ReleaseId) {
    await pool.query(
      `INSERT INTO spike_alerts
        (project_id, cluster_id, release_id, title, category, baseline_mean, current_count, z_score, ratio, triggered_at)
       VALUES ($1, $2, $3, $4, 'bug', 0.4, 5, 4.6, 12.5, $5)`,
      [
        projectId,
        checkoutCluster.id,
        v24ReleaseId,
        'Bug spike detected after v2.4.0: Checkout payment failures & 500 crash',
        hoursBefore(0.3),
      ],
    );
  }

  // Seed 2 quick items for DevBoard Cloud so project switcher feels alive
  const devboardEmbed = localEmbedText('OAuth SSO login keeps redirecting back to sign in screen');
  const devboardCluster = await pool.query<{ id: string }>(
    `INSERT INTO feedback_clusters
      (project_id, title, summary, category, status, centroid, feedback_count, avg_sentiment, impact_score, tags)
     VALUES ($1, 'OAuth SSO redirect loop on login', 'Users report SSO login looping back to /login after v1.1.0.', 'bug', 'open', $2::vector, 1, -0.75, 62.4, '["auth","v1.1.0"]'::jsonb)
     RETURNING id`,
    [proj2Id, formatPgVector(devboardEmbed)],
  );
  await pool.query(
    `INSERT INTO feedbacks
      (project_id, cluster_id, raw_text, rating, category, urgency, sentiment_score, summary, tags, embedding, app_version, status, ai_provider, processed_at)
     VALUES ($1, $2, 'OAuth SSO login keeps redirecting back to sign in screen after v1.1.0 deploy.', 1, 'bug', 'high', -0.75, 'SSO redirect loop after v1.1.0.', '["auth","v1.1.0"]'::jsonb, $3::vector, 'v1.1.0', 'processed', 'local', NOW())`,
    [proj2Id, devboardCluster.rows[0]!.id, formatPgVector(devboardEmbed)],
  );

  console.log(
    `[pulsebox-seed] Seeded 2 projects, 6 releases, ${SHOPFLOW_SEEDS.length + 1} feedbacks, ${clusterMap.size + 1} pgvector clusters, and 1 post-release spike alert.`,
  );
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const config = loadConfig();
  const force = process.argv.includes('--force');
  const pool = new pg.Pool({ connectionString: config.databaseUrl });
  runSeed(pool, force)
    .catch((err) => {
      console.error('[pulsebox-seed] Failed:', err);
      process.exitCode = 1;
    })
    .finally(() => pool.end());
}
