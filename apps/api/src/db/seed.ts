import pg from 'pg';
import {
  computeImpactScore,
  formatPgVector,
  localAnalyzeFeedback,
  localEmbedText,
  updateRunningCentroid,
  type BreadcrumbEntry,
  type CustomerPlan,
  type FeedbackCategory,
  type FeedbackContext,
  type UrgencyLevel,
} from '@pulsebox/shared';
import { loadConfig } from '../config.js';
import { hashPassword } from '../lib/auth.js';
import { runMigrations } from './migrate.js';

interface SeedFeedbackSpec {
  clusterKey: string;
  clusterTitle: string;
  text: string;
  rating: number;
  hoursAgo: number;
  appVersion: string;
  pathname: string;
  endUserId: string;
  endUserPlan: CustomerPlan;
  hintCategory?: FeedbackCategory;
  consoleErrors?: FeedbackContext['consoleErrors'];
  breadcrumbs?: BreadcrumbEntry[];
}

const SHOPFLOW_SEEDS: SeedFeedbackSpec[] = [
  // Cluster 1: Checkout Stripe 500 regression on v2.4.0 (SPIKE! Heavy enterprise impact!)
  {
    clusterKey: 'checkout',
    clusterTitle: 'Checkout payment failures & 500 crash on Stripe submit',
    text: 'Checkout crashed with a 500 error right after clicking Pay with Stripe card. Order never confirmed.',
    rating: 1,
    hoursAgo: 0.4,
    appVersion: 'v2.4.0',
    pathname: '/checkout/payment',
    endUserId: 'usr_ent_01',
    endUserPlan: 'enterprise',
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
    breadcrumbs: [
      { type: 'navigation', message: 'Navigated to /checkout/payment', timestamp: new Date(Date.now() - 26 * 60_000).toISOString() },
      { type: 'click', message: 'Clicked "Pay $249.00"', timestamp: new Date(Date.now() - 25.5 * 60_000).toISOString() },
      { type: 'fetch', message: 'POST /api/payments/intent -> 500', status: 500, durationMs: 412, timestamp: new Date(Date.now() - 25 * 60_000).toISOString() },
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
    endUserId: 'usr_ent_02',
    endUserPlan: 'enterprise',
    hintCategory: 'bug',
    consoleErrors: [
      {
        type: 'unhandledrejection',
        message: 'HttpError: POST /api/payments/intent failed with status 500',
        timestamp: new Date(Date.now() - 55 * 60_000).toISOString(),
      },
    ],
    breadcrumbs: [
      { type: 'fetch', message: 'POST /api/payments/intent -> 500', status: 500, durationMs: 380, timestamp: new Date(Date.now() - 55 * 60_000).toISOString() },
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
    endUserId: 'usr_pro_11',
    endUserPlan: 'pro',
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
    endUserId: 'usr_ent_03',
    endUserPlan: 'enterprise',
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
    endUserId: 'usr_pro_12',
    endUserPlan: 'pro',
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
    endUserId: 'usr_free_21',
    endUserPlan: 'free',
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
    endUserId: 'usr_ent_04',
    endUserPlan: 'enterprise',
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
    endUserId: 'usr_pro_13',
    endUserPlan: 'pro',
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
    endUserId: 'usr_free_22',
    endUserPlan: 'free',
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
    endUserId: 'usr_pro_14',
    endUserPlan: 'pro',
    hintCategory: 'performance',
  },

  // Cluster 3: Dark Mode & Custom Theme Support (Public Roadmap Planned!)
  {
    clusterKey: 'darkmode',
    clusterTitle: 'Dark mode & custom workspace theme support',
    text: 'Please add a dark mode toggle! Using the white dashboard late at night hurts my eyes.',
    rating: 4,
    hoursAgo: 12,
    appVersion: 'v2.4.0',
    pathname: '/settings/appearance',
    endUserId: 'usr_pro_15',
    endUserPlan: 'pro',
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
    endUserId: 'usr_free_23',
    endUserPlan: 'free',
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
    endUserId: 'usr_ent_05',
    endUserPlan: 'enterprise',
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
    endUserId: 'usr_free_24',
    endUserPlan: 'free',
    hintCategory: 'feature',
  },

  // Cluster 4: CSV / PDF Export Reporting (Public Roadmap!)
  {
    clusterKey: 'export',
    clusterTitle: 'Scheduled CSV & PDF executive report exports',
    text: 'We need scheduled PDF and CSV report exports emailed to finance every Monday morning.',
    rating: 3,
    hoursAgo: 26,
    appVersion: 'v2.3.0',
    pathname: '/reports',
    endUserId: 'usr_ent_06',
    endUserPlan: 'enterprise',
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
    endUserId: 'usr_pro_16',
    endUserPlan: 'pro',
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
    endUserId: 'usr_pro_17',
    endUserPlan: 'pro',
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
    endUserId: 'usr_free_25',
    endUserPlan: 'free',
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
    endUserId: 'usr_free_26',
    endUserPlan: 'free',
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
    endUserId: 'usr_free_27',
    endUserPlan: 'free',
    hintCategory: 'ux',
  },

  // Cluster 6: Slack / Linear Webhook Integrations (Public Roadmap!)
  {
    clusterKey: 'integrations',
    clusterTitle: 'Slack, Discord & Linear alert webhook integrations',
    text: 'Would love native Slack and Linear webhook integration when high urgency tickets arrive.',
    rating: 4,
    hoursAgo: 64,
    appVersion: 'v2.3.0',
    pathname: '/settings/webhooks',
    endUserId: 'usr_ent_07',
    endUserPlan: 'enterprise',
    hintCategory: 'feature',
  },
  {
    clusterKey: 'integrations',
    clusterTitle: 'Slack, Discord & Linear alert webhook integrations',
    text: 'Can we connect Discord bot notifications for realtime order alerts via webhook API?',
    rating: 4,
    hoursAgo: 192,
    appVersion: 'v2.2.0',
    pathname: '/settings/integrations',
    endUserId: 'usr_pro_18',
    endUserPlan: 'pro',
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
    endUserId: 'usr_pro_19',
    endUserPlan: 'pro',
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
    endUserId: 'usr_free_28',
    endUserPlan: 'free',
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
    endUserId: 'usr_free_29',
    endUserPlan: 'free',
    hintCategory: 'praise',
  },
];

export async function seedDemoUsers(pool: pg.Pool): Promise<{
  ownerId: string;
  memberId: string;
  viewerId: string;
}> {
  const demoPass = await hashPassword('pulsebox123');
  const upsertUser = async (email: string, name: string): Promise<string> => {
    const res = await pool.query<{ id: string }>(
      `INSERT INTO users (email, password_hash, name)
       VALUES ($1, $2, $3)
       ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name
       RETURNING id`,
      [email, demoPass, name],
    );
    return res.rows[0]!.id;
  };

  const ownerId = await upsertUser('admin@pulsebox.dev', 'Cao Dinh Luong (Owner)');
  const memberId = await upsertUser('member@pulsebox.dev', 'Minh Tri (Engineer)');
  const viewerId = await upsertUser('viewer@pulsebox.dev', 'Thu Ha (PM Viewer)');
  return { ownerId, memberId, viewerId };
}

export async function runSeed(pool: pg.Pool, force = false): Promise<void> {
  await runMigrations(pool);
  const { ownerId, memberId, viewerId } = await seedDemoUsers(pool);

  const existing = await pool.query<{ id: string }>(
    `SELECT id FROM projects WHERE public_key = $1`,
    ['pb_live_shopflow_demo'],
  );

  if (existing.rows.length > 0 && !force) {
    // Ensure demo users have membership on existing projects when upgrading v1 -> v2
    const allProj = await pool.query<{ id: string }>(`SELECT id FROM projects`);
    for (const p of allProj.rows) {
      await pool.query(
        `INSERT INTO project_members (project_id, user_id, role)
         VALUES ($1, $2, 'owner'), ($1, $3, 'member'), ($1, $4, 'viewer')
         ON CONFLICT (project_id, user_id) DO NOTHING`,
        [p.id, ownerId, memberId, viewerId],
      );
    }
    console.log('[pulsebox-seed] Demo data already seeded (RBAC memberships synced).');
    return;
  }

  if (force) {
    await pool.query(`DELETE FROM projects WHERE slug IN ('shopflow-web', 'devboard-cloud')`);
  }

  const now = Date.now();
  const hoursBefore = (h: number) => new Date(now - h * 3600_000).toISOString();

  // 1. Insert Demo Projects
  const proj1Res = await pool.query<{ id: string }>(
    `INSERT INTO projects (name, slug, public_key, allowed_origins, webhook_url, webhook_secret, webhook_format, public_roadmap_enabled)
     VALUES ($1, $2, $3, $4::jsonb, $5, $6, 'generic', TRUE)
     RETURNING id`,
    [
      'ShopFlow Web',
      'shopflow-web',
      'pb_live_shopflow_demo',
      JSON.stringify(['*']),
      null,
      'whsec_shopflow_demo_secret_2026',
    ],
  );
  const projectId = proj1Res.rows[0]!.id;

  const proj2Res = await pool.query<{ id: string }>(
    `INSERT INTO projects (name, slug, public_key, allowed_origins, webhook_url, webhook_secret, webhook_format, public_roadmap_enabled)
     VALUES ($1, $2, $3, $4::jsonb, $5, $6, 'slack', TRUE)
     RETURNING id`,
    [
      'DevBoard Cloud',
      'devboard-cloud',
      'pb_live_devboard_demo',
      JSON.stringify(['*']),
      null,
      'whsec_devboard_demo_secret_2026',
    ],
  );
  const proj2Id = proj2Res.rows[0]!.id;

  for (const pid of [projectId, proj2Id]) {
    await pool.query(
      `INSERT INTO project_members (project_id, user_id, role)
       VALUES ($1, $2, 'owner'), ($1, $3, 'member'), ($1, $4, 'viewer')
       ON CONFLICT (project_id, user_id) DO NOTHING`,
      [pid, ownerId, memberId, viewerId],
    );
  }

  // Default Alert Rule for ShopFlow Web
  await pool.query(
    `INSERT INTO alert_rules (project_id, name, enabled, categories, window_minutes, min_events, z_threshold)
     VALUES ($1, 'Production Bug & Latency Spike Guard', TRUE, '["bug","performance"]'::jsonb, 180, 3, 2.0)`,
    [projectId],
  );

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

  // 3. Seed Clusters & Feedbacks
  const clusterMap = new Map<
    string,
    {
      id: string;
      centroid: number[];
      count: number;
      uniqueUsers: Set<string>;
      enterpriseCount: number;
      proCount: number;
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
      breadcrumbs: item.breadcrumbs ?? [],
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
      const isPublic = ['darkmode', 'export', 'integrations'].includes(item.clusterKey);
      const initialUpvotes =
        item.clusterKey === 'darkmode' ? 42 : item.clusterKey === 'export' ? 27 : item.clusterKey === 'integrations' ? 19 : 0;
      const status =
        item.clusterKey === 'checkout'
          ? 'investigating'
          : item.clusterKey === 'darkmode'
            ? 'planned'
            : item.clusterKey === 'integrations'
              ? 'resolved'
              : 'open';

      const cRes = await pool.query<{ id: string }>(
        `INSERT INTO feedback_clusters
          (project_id, title, summary, category, status, centroid, feedback_count, unique_users_count, enterprise_count, avg_sentiment, impact_score, tags, assignee_id, public_visible, upvote_count, first_seen_at, last_seen_at)
         VALUES ($1, $2, $3, $4, $5, $6::vector, 1, 1, $7, $8, 50, $9::jsonb, $10, $11, $12, $13, $13)
         RETURNING id`,
        [
          projectId,
          item.clusterTitle,
          analysis.summary,
          analysis.category,
          status,
          formatPgVector(embedding),
          item.endUserPlan === 'enterprise' ? 1 : 0,
          analysis.sentimentScore,
          JSON.stringify(analysis.tags),
          item.clusterKey === 'checkout' ? memberId : null,
          isPublic,
          initialUpvotes,
          createdDate.toISOString(),
        ],
      );
      cluster = {
        id: cRes.rows[0]!.id,
        centroid: embedding,
        count: 1,
        uniqueUsers: new Set([item.endUserId]),
        enterpriseCount: item.endUserPlan === 'enterprise' ? 1 : 0,
        proCount: item.endUserPlan === 'pro' ? 1 : 0,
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
      cluster.uniqueUsers.add(item.endUserId);
      if (item.endUserPlan === 'enterprise') cluster.enterpriseCount += 1;
      if (item.endUserPlan === 'pro') cluster.proCount += 1;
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
        (project_id, cluster_id, raw_text, rating, end_user_id, end_user_plan, hint_category, category, urgency, sentiment_score, summary, tags, embedding, context_json, breadcrumbs_json, app_version, status, ai_provider, created_at, processed_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13::vector, $14::jsonb, $15::jsonb, $16, 'processed', 'local', $17, $17)`,
      [
        projectId,
        cluster.id,
        item.text,
        item.rating,
        item.endUserId,
        item.endUserPlan,
        item.hintCategory ?? null,
        analysis.category,
        analysis.urgency,
        analysis.sentimentScore,
        analysis.summary,
        JSON.stringify(analysis.tags),
        formatPgVector(embedding),
        JSON.stringify(context),
        JSON.stringify(item.breadcrumbs ?? []),
        item.appVersion,
        createdDate.toISOString(),
      ],
    );
  }

  for (const [, cluster] of clusterMap.entries()) {
    const avgSentiment =
      Math.round(
        (cluster.sentiments.reduce((a, b) => a + b, 0) / cluster.sentiments.length) * 100,
      ) / 100;
    const impactScore = computeImpactScore({
      count: cluster.count,
      uniqueUsersCount: cluster.uniqueUsers.size,
      enterpriseCount: cluster.enterpriseCount,
      proCount: cluster.proCount,
      avgSentiment,
      urgencyCounts: cluster.urgencies,
      recent24hCount: cluster.recent24h,
      withConsoleErrorsCount: cluster.withErrors,
    });
    await pool.query(
      `UPDATE feedback_clusters
       SET centroid = $1::vector,
           feedback_count = $2,
           unique_users_count = $3,
           enterprise_count = $4,
           avg_sentiment = $5,
           impact_score = $6,
           tags = $7::jsonb,
           first_seen_at = $8,
           last_seen_at = $9,
           updated_at = NOW()
       WHERE id = $10`,
      [
        formatPgVector(cluster.centroid),
        cluster.count,
        cluster.uniqueUsers.size,
        cluster.enterpriseCount,
        avgSentiment,
        impactScore,
        JSON.stringify(Array.from(cluster.tags).slice(0, 6)),
        cluster.firstSeen.toISOString(),
        cluster.lastSeen.toISOString(),
        cluster.id,
      ],
    );
  }

  // 4. Seed Post-Release Spike Alert + Internal Triage Comment + Audit Log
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
        'BUG spike after v2.4.0: Checkout payment failures & 500 crash on Stripe submit',
        hoursBefore(0.3),
      ],
    );
    await pool.query(
      `INSERT INTO cluster_comments (cluster_id, user_id, author_name, body)
       VALUES ($1, $2, 'Minh Tri (Engineer)', 'Confirmed root cause: Stripe Elements v3 paymentIntent returns null client_secret on 3DS fallback. Hotfix PR #418 in review.')`,
      [checkoutCluster.id, memberId],
    );
  }

  await pool.query(
    `INSERT INTO audit_logs (project_id, user_id, actor_email, action, target_type, target_id, metadata_json)
     VALUES ($1, $2, 'admin@pulsebox.dev', 'project.seeded', 'project', $3, '{"demoUsers":3}'::jsonb)`,
    [projectId, ownerId, projectId],
  );

  // Seed DevBoard Cloud item
  const devboardEmbed = localEmbedText('OAuth SSO login keeps redirecting back to sign in screen');
  const devboardCluster = await pool.query<{ id: string }>(
    `INSERT INTO feedback_clusters
      (project_id, title, summary, category, status, centroid, feedback_count, unique_users_count, enterprise_count, avg_sentiment, impact_score, tags, public_visible, upvote_count)
     VALUES ($1, 'OAuth SSO redirect loop on login', 'Users report SSO login looping back to /login after v1.1.0.', 'bug', 'open', $2::vector, 1, 1, 1, -0.75, 68.4, '["auth","v1.1.0"]'::jsonb, TRUE, 9)
     RETURNING id`,
    [proj2Id, formatPgVector(devboardEmbed)],
  );
  await pool.query(
    `INSERT INTO feedbacks
      (project_id, cluster_id, raw_text, rating, end_user_id, end_user_plan, category, urgency, sentiment_score, summary, tags, embedding, app_version, status, ai_provider, processed_at)
     VALUES ($1, $2, 'OAuth SSO login keeps redirecting back to sign in screen after v1.1.0 deploy.', 1, 'usr_ent_99', 'enterprise', 'bug', 'high', -0.75, 'SSO redirect loop after v1.1.0.', '["auth","v1.1.0"]'::jsonb, $3::vector, 'v1.1.0', 'processed', 'local', NOW())`,
    [proj2Id, devboardCluster.rows[0]!.id, formatPgVector(devboardEmbed)],
  );

  console.log(
    `[pulsebox-seed] Seeded 3 demo RBAC users, 2 projects, 6 releases, ${SHOPFLOW_SEEDS.length + 1} feedbacks, ${clusterMap.size + 1} pgvector clusters, and alert rules.`,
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
