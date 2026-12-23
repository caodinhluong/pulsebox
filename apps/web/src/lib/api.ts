export const API_BASE =
  (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') || '';

const ACCESS_TOKEN_KEY = 'pulsebox_access_token';
const REFRESH_TOKEN_KEY = 'pulsebox_refresh_token';

export type MemberRole = 'viewer' | 'member' | 'admin' | 'owner';
export type CustomerPlan = 'free' | 'pro' | 'enterprise';
export type WebhookFormat = 'generic' | 'slack' | 'discord';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  createdAt?: string;
}

export interface WidgetRemoteConfig {
  theme: 'dark' | 'light' | 'auto';
  accentColor: string;
  position: 'bottom-right' | 'bottom-left';
  locale: 'en' | 'vi';
  title: string;
  captureBreadcrumbs: boolean;
}

export interface ProjectItem {
  id: string;
  name: string;
  slug: string;
  publicKey: string;
  previousPublicKey?: string | null;
  keyRotatedAt?: string | null;
  allowedOrigins: string[];
  webhookUrl: string | null;
  webhookFormat?: WebhookFormat;
  webhookSecret?: string | null;
  publicRoadmapEnabled?: boolean;
  widgetConfig?: WidgetRemoteConfig;
  myRole?: MemberRole;
  feedbackCount: number;
  clusterCount: number;
  activeAlertCount: number;
}

export interface ProjectMember {
  id: string;
  email: string;
  name: string;
  role: MemberRole;
  joinedAt?: string;
}

export interface ClusterComment {
  id: string;
  userId: string | null;
  authorName: string;
  body: string;
  createdAt: string;
}

export interface ClusterItem {
  id: string;
  projectId: string;
  title: string;
  summary: string;
  category: string;
  status: string;
  feedbackCount: number;
  uniqueUsersCount?: number;
  enterpriseCount?: number;
  avgSentiment: number;
  impactScore: number;
  tags: string[];
  assigneeId?: string | null;
  assigneeName?: string | null;
  publicVisible?: boolean;
  upvoteCount?: number;
  firstSeenAt: string;
  lastSeenAt: string;
  recent24hCount?: number;
  withErrorsCount?: number;
  activeSpikeCount?: number;
  commentsCount?: number;
}

export interface ConsoleErrorItem {
  message: string;
  source?: string;
  line?: number;
  column?: number;
  timestamp?: string;
  type?: string;
}

export interface BreadcrumbItem {
  type: 'click' | 'navigation' | 'fetch' | 'custom';
  message: string;
  status?: number;
  durationMs?: number;
  timestamp: string;
}

export interface FeedbackItem {
  id: string;
  clusterId: string | null;
  clusterTitle?: string | null;
  rawText: string;
  rating: number | null;
  email?: string | null;
  endUserId?: string | null;
  endUserPlan?: CustomerPlan;
  piiRedacted?: boolean;
  category: string | null;
  urgency: string | null;
  sentimentScore: number | null;
  summary: string | null;
  tags: string[];
  context?: {
    url?: string;
    pathname?: string;
    viewport?: string;
    userAgent?: string;
    appVersion?: string;
    consoleErrors?: ConsoleErrorItem[];
    breadcrumbs?: BreadcrumbItem[];
  } | null;
  breadcrumbs?: BreadcrumbItem[];
  appVersion: string | null;
  status: string;
  aiProvider?: string | null;
  createdAt: string;
  similarity?: number;
  ftsScore?: number;
  ftsRank?: number;
  vectorRank?: number;
  rrfScore?: number;
}

export interface SpikeAlertItem {
  id: string;
  clusterId: string | null;
  releaseId: string | null;
  releaseVersion: string | null;
  title: string;
  category: string;
  baselineMean: number;
  currentCount: number;
  zScore: number;
  ratio: number;
  acknowledged: boolean;
  triggeredAt: string;
}

export interface ReleaseItem {
  id: string;
  projectId?: string;
  version: string;
  notes: string | null;
  date?: string;
  releasedAt: string;
  feedbackCount?: number;
  bugCount?: number;
  spikeCount?: number;
}

export interface ReleaseDiffResponse {
  release: ReleaseItem;
  before: { total: number; bugs: number; avgSentiment: number; withErrors: number; bugRatePct: number };
  after: { total: number; bugs: number; avgSentiment: number; withErrors: number; bugRatePct: number };
  deltas: { bugCountDelta: number; bugRatePctDelta: number; sentimentDelta: number };
  topClusters: Array<{
    id: string;
    title: string;
    category: string;
    impactScore: number;
    reportsInRelease: number;
  }>;
}

export interface AlertRuleItem {
  id: string;
  name: string;
  enabled: boolean;
  categories: string[];
  windowMinutes: number;
  minEvents: number;
  zThreshold: number;
  createdAt?: string;
}

export interface WebhookDeliveryItem {
  id: string;
  alertId: string | null;
  eventType: string;
  targetUrl: string;
  format: WebhookFormat;
  status: string;
  httpStatus: number | null;
  attempts: number;
  latencyMs: number | null;
  lastError: string | null;
  createdAt: string;
  deliveredAt: string | null;
}

export interface FailedFeedbackItem {
  id: string;
  rawText: string;
  status: string;
  errorMessage: string | null;
  retryCount: number;
  appVersion: string | null;
  createdAt: string;
}

export interface AuditLogItem {
  id: string;
  actorEmail: string;
  action: string;
  targetType: string | null;
  targetId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface AnalyticsResponse {
  kpi: {
    totalFeedbacks: number;
    pendingCount: number;
    failedCount?: number;
    piiRedactedCount?: number;
    last24hCount: number;
    openClusters: number;
    avgSentiment: number;
    activeSpikes: number;
    withRuntimeErrors: number;
    webhookDelivered?: number;
  };
  timeline: Array<{
    date: string;
    count: number;
    bugCount: number;
    avgSentiment: number;
  }>;
  categories: Array<{
    category: string;
    count: number;
    avgSentiment: number;
  }>;
  alerts: SpikeAlertItem[];
  releases: ReleaseItem[];
}

export interface HealthResponse {
  status: string;
  version?: string;
  pgvector: string;
  redis: string;
  queue: Record<string, number>;
  webhookQueue?: Record<string, number>;
}

export interface PublicRoadmapItem {
  id: string;
  title: string;
  summary: string;
  category: string;
  status: string;
  feedbackCount: number;
  upvoteCount: number;
  tags: string[];
  updatedAt: string;
}

export interface PublicRoadmapResponse {
  project: { id: string; name: string; slug: string };
  items: PublicRoadmapItem[];
  changelog: ReleaseItem[];
}

export const tokenStore = {
  getAccess(): string | null {
    try {
      return localStorage.getItem(ACCESS_TOKEN_KEY);
    } catch {
      return null;
    }
  },
  getRefresh(): string | null {
    try {
      return localStorage.getItem(REFRESH_TOKEN_KEY);
    } catch {
      return null;
    }
  },
  set(access: string, refresh: string): void {
    try {
      localStorage.setItem(ACCESS_TOKEN_KEY, access);
      localStorage.setItem(REFRESH_TOKEN_KEY, refresh);
    } catch {
      // ignore
    }
  },
  clear(): void {
    try {
      localStorage.removeItem(ACCESS_TOKEN_KEY);
      localStorage.removeItem(REFRESH_TOKEN_KEY);
    } catch {
      // ignore
    }
  },
};

let refreshPromise: Promise<boolean> | null = null;

async function tryRefreshTokens(): Promise<boolean> {
  if (refreshPromise) return refreshPromise;
  const rt = tokenStore.getRefresh();
  if (!rt) return false;
  refreshPromise = (async () => {
    try {
      const res = await fetch(`${API_BASE}/v1/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: rt }),
      });
      if (!res.ok) {
        tokenStore.clear();
        return false;
      }
      const data = (await res.json()) as { accessToken?: string; refreshToken?: string };
      if (data.accessToken && data.refreshToken) {
        tokenStore.set(data.accessToken, data.refreshToken);
        return true;
      }
      return false;
    } catch {
      return false;
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

async function req<T>(path: string, init?: RequestInit & { skipAuth?: boolean }): Promise<T> {
  const buildHeaders = () => {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...((init?.headers as Record<string, string>) || {}),
    };
    const token = tokenStore.getAccess();
    if (!init?.skipAuth && token) {
      headers.Authorization = `Bearer ${token}`;
    }
    return headers;
  };

  let res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: buildHeaders(),
  });

  if (res.status === 401 && !init?.skipAuth && tokenStore.getRefresh()) {
    const ok = await tryRefreshTokens();
    if (ok) {
      res = await fetch(`${API_BASE}${path}`, {
        ...init,
        headers: buildHeaders(),
      });
    }
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const ROLE_ORDER: Record<MemberRole, number> = {
  viewer: 1,
  member: 2,
  admin: 3,
  owner: 4,
};

export function canRole(role: MemberRole | undefined, min: MemberRole): boolean {
  if (!role) return false;
  return ROLE_ORDER[role] >= ROLE_ORDER[min];
}

export const api = {
  health: () => req<HealthResponse>('/health', { skipAuth: true }),

  // Auth
  register: (payload: { email: string; password: string; name: string }) =>
    req<{ user: AuthUser; accessToken: string; refreshToken: string }>('/v1/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
      skipAuth: true,
    }),
  login: (payload: { email: string; password: string }) =>
    req<{ user: AuthUser; accessToken: string; refreshToken: string }>('/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
      skipAuth: true,
    }),
  me: () => req<{ user: AuthUser }>('/v1/auth/me'),

  // Projects & Settings & RBAC
  listProjects: () => req<{ projects: ProjectItem[] }>('/v1/projects'),
  createProject: (payload: { name: string; allowedOrigins?: string[]; webhookUrl?: string }) =>
    req<{ project: ProjectItem }>('/v1/projects', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateProject: (
    projectId: string,
    payload: {
      name?: string;
      allowedOrigins?: string[];
      webhookUrl?: string | null;
      webhookFormat?: WebhookFormat;
      publicRoadmapEnabled?: boolean;
      widgetConfig?: Partial<WidgetRemoteConfig>;
    },
  ) =>
    req<{ project: ProjectItem }>(`/v1/projects/${projectId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  rotateKey: (projectId: string, rotateWebhookSecret = false) =>
    req<{
      id: string;
      publicKey: string;
      previousPublicKey: string;
      keyRotatedAt: string;
      webhookSecret: string;
      graceHours: number;
    }>(`/v1/projects/${projectId}/rotate-key`, {
      method: 'POST',
      body: JSON.stringify({ rotateWebhookSecret }),
    }),
  listMembers: (projectId: string) =>
    req<{ members: ProjectMember[] }>(`/v1/projects/${projectId}/members`),
  addMember: (projectId: string, payload: { email: string; role: MemberRole }) =>
    req<{ member: ProjectMember }>(`/v1/projects/${projectId}/members`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  removeMember: (projectId: string, userId: string) =>
    req<{ removed: boolean }>(`/v1/projects/${projectId}/members/${userId}`, {
      method: 'DELETE',
    }),
  listAuditLogs: (projectId: string) =>
    req<{ logs: AuditLogItem[] }>(`/v1/projects/${projectId}/audit-logs`),
  getEmbedSnippet: (projectId: string) =>
    req<{ snippet: string; publicKey: string }>(`/v1/projects/${projectId}/embed-snippet`),

  // Analytics & Clusters
  getAnalytics: (projectId: string) =>
    req<AnalyticsResponse>(`/v1/projects/${projectId}/analytics`),
  listClusters: (projectId: string, params?: { status?: string; category?: string; sort?: string }) => {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.category) qs.set('category', params.category);
    if (params?.sort) qs.set('sort', params.sort);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return req<{ clusters: ClusterItem[] }>(`/v1/projects/${projectId}/clusters${suffix}`);
  },
  getCluster: (clusterId: string) =>
    req<{ cluster: ClusterItem; feedbacks: FeedbackItem[]; comments: ClusterComment[] }>(
      `/v1/clusters/${clusterId}`,
    ),
  updateCluster: (
    clusterId: string,
    payload: { status?: string; title?: string; assigneeId?: string | null; publicVisible?: boolean },
  ) =>
    req<{ cluster: ClusterItem }>(`/v1/clusters/${clusterId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  mergeCluster: (sourceId: string, targetClusterId: string) =>
    req<{ mergedInto: ClusterItem }>(`/v1/clusters/${sourceId}/merge`, {
      method: 'POST',
      body: JSON.stringify({ targetClusterId }),
    }),
  addClusterComment: (clusterId: string, body: string) =>
    req<{ comment: ClusterComment }>(`/v1/clusters/${clusterId}/comments`, {
      method: 'POST',
      body: JSON.stringify({ body }),
    }),
  reclusterProject: (projectId: string, similarityThreshold?: number) =>
    req<{ jobId: string; status: string }>(`/v1/projects/${projectId}/recluster`, {
      method: 'POST',
      body: JSON.stringify(similarityThreshold ? { similarityThreshold } : {}),
    }),

  // Feedbacks: Hybrid RRF Search, Export, Split/Reassign, DLQ Retry
  searchFeedbacks: (
    projectId: string,
    params: {
      q?: string;
      category?: string;
      urgency?: string;
      plan?: string;
      appVersion?: string;
      hasErrors?: boolean;
      limit?: number;
    },
  ) => {
    const qs = new URLSearchParams();
    if (params.q?.trim()) qs.set('q', params.q.trim());
    if (params.category && params.category !== 'all') qs.set('category', params.category);
    if (params.urgency && params.urgency !== 'all') qs.set('urgency', params.urgency);
    if (params.plan && params.plan !== 'all') qs.set('plan', params.plan);
    if (params.appVersion?.trim()) qs.set('appVersion', params.appVersion.trim());
    if (params.hasErrors) qs.set('hasErrors', 'true');
    qs.set('limit', String(params.limit || 40));
    return req<{ mode: 'hybrid_rrf' | 'chronological'; rrfK?: number; feedbacks: FeedbackItem[] }>(
      `/v1/projects/${projectId}/feedbacks?${qs.toString()}`,
    );
  },
  async downloadExport(projectId: string, format: 'csv' | 'json'): Promise<void> {
    const token = tokenStore.getAccess();
    const res = await fetch(`${API_BASE}/v1/projects/${projectId}/feedbacks/export?format=${format}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new Error(`Export failed (${res.status})`);
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `pulsebox-feedbacks.${format}`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
  reassignFeedback: (
    feedbackId: string,
    payload: { targetClusterId?: string | null; newClusterTitle?: string },
  ) =>
    req<{
      feedbackId: string;
      oldClusterId: string | null;
      oldClusterDeleted: boolean;
      nextClusterId: string;
      createdNewCluster: boolean;
    }>(`/v1/feedbacks/${feedbackId}/reassign`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  listFailedJobs: (projectId: string) =>
    req<{ failedFeedbacks: FailedFeedbackItem[] }>(`/v1/projects/${projectId}/jobs/failed`),
  retryFeedback: (feedbackId: string) =>
    req<{ feedbackId: string; status: string }>(`/v1/feedbacks/${feedbackId}/retry`, {
      method: 'POST',
    }),

  // Alerts, Releases & Regression Diff
  acknowledgeAlert: (alertId: string) =>
    req<{ alert: { id: string; acknowledged: boolean } }>(`/v1/alerts/${alertId}/acknowledge`, {
      method: 'POST',
    }),
  listReleases: (projectId: string) =>
    req<{ releases: ReleaseItem[] }>(`/v1/projects/${projectId}/releases`),
  createRelease: (projectId: string, payload: { version: string; notes?: string }) =>
    req<{ release: ReleaseItem }>(`/v1/projects/${projectId}/releases`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getReleaseDiff: (projectId: string, releaseId: string) =>
    req<ReleaseDiffResponse>(`/v1/projects/${projectId}/releases/${releaseId}/diff`),

  // Alert Rules & Webhooks
  listAlertRules: (projectId: string) =>
    req<{ rules: AlertRuleItem[] }>(`/v1/projects/${projectId}/alert-rules`),
  createAlertRule: (
    projectId: string,
    payload: {
      name: string;
      enabled: boolean;
      categories: string[];
      windowMinutes: number;
      minEvents: number;
      zThreshold: number;
    },
  ) =>
    req<{ rule: AlertRuleItem }>(`/v1/projects/${projectId}/alert-rules`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateAlertRule: (
    projectId: string,
    ruleId: string,
    payload: Partial<Omit<AlertRuleItem, 'id' | 'createdAt'>>,
  ) =>
    req<{ rule: AlertRuleItem }>(`/v1/projects/${projectId}/alert-rules/${ruleId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteAlertRule: (projectId: string, ruleId: string) =>
    req<{ deleted: boolean }>(`/v1/projects/${projectId}/alert-rules/${ruleId}`, {
      method: 'DELETE',
    }),
  listWebhookDeliveries: (projectId: string) =>
    req<{ deliveries: WebhookDeliveryItem[] }>(`/v1/projects/${projectId}/webhooks/deliveries`),
  sendTestWebhook: (projectId: string) =>
    req<{ deliveryId: string; status: string }>(`/v1/projects/${projectId}/webhooks/test`, {
      method: 'POST',
    }),
  retryWebhookDelivery: (projectId: string, deliveryId: string) =>
    req<{ deliveryId: string; status: string }>(
      `/v1/projects/${projectId}/webhooks/deliveries/${deliveryId}/retry`,
      { method: 'POST' },
    ),

  // Public Ingest & Public Roadmap
  ingestFeedback: (payload: Record<string, unknown>) =>
    req<{ feedbackId: string; status: string; deduplicated: boolean; piiRedacted?: boolean }>(
      '/v1/ingest',
      {
        method: 'POST',
        body: JSON.stringify(payload),
        skipAuth: true,
      },
    ),
  getPublicRoadmap: (slug: string) =>
    req<PublicRoadmapResponse>(`/v1/public/${encodeURIComponent(slug)}/roadmap`, {
      skipAuth: true,
    }),
  togglePublicVote: (slug: string, clusterId: string, voterId: string) =>
    req<{ clusterId: string; voted: boolean; upvoteCount: number }>(
      `/v1/public/${encodeURIComponent(slug)}/clusters/${clusterId}/vote`,
      {
        method: 'POST',
        body: JSON.stringify({ voterId }),
        skipAuth: true,
      },
    ),

  getStreamUrl(projectId: string): string {
    const token = tokenStore.getAccess() || '';
    return `${API_BASE}/v1/projects/${projectId}/stream?token=${encodeURIComponent(token)}`;
  },
};
