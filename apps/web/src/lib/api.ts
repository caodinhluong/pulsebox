export const API_BASE =
  (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') || '';

export interface ProjectItem {
  id: string;
  name: string;
  slug: string;
  publicKey: string;
  allowedOrigins: string[];
  webhookUrl: string | null;
  feedbackCount: number;
  clusterCount: number;
  activeAlertCount: number;
}

export interface ClusterItem {
  id: string;
  projectId: string;
  title: string;
  summary: string;
  category: string;
  status: string;
  feedbackCount: number;
  avgSentiment: number;
  impactScore: number;
  tags: string[];
  firstSeenAt: string;
  lastSeenAt: string;
  recent24hCount?: number;
  withErrorsCount?: number;
  activeSpikeCount?: number;
}

export interface ConsoleErrorItem {
  message: string;
  source?: string;
  line?: number;
  column?: number;
  timestamp?: string;
  type?: string;
}

export interface FeedbackItem {
  id: string;
  clusterId: string | null;
  clusterTitle?: string | null;
  rawText: string;
  rating: number | null;
  email?: string | null;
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
  } | null;
  appVersion: string | null;
  status: string;
  aiProvider?: string | null;
  createdAt: string;
  similarity?: number;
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
  version: string;
  notes: string | null;
  date?: string;
  releasedAt: string;
}

export interface AnalyticsResponse {
  kpi: {
    totalFeedbacks: number;
    pendingCount: number;
    last24hCount: number;
    openClusters: number;
    avgSentiment: number;
    activeSpikes: number;
    withRuntimeErrors: number;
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
  pgvector: string;
  redis: string;
  queue: Record<string, number>;
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  health: () => req<HealthResponse>('/health'),
  listProjects: () => req<{ projects: ProjectItem[] }>('/v1/projects'),
  createProject: (payload: { name: string; allowedOrigins?: string[]; webhookUrl?: string }) =>
    req<{ project: ProjectItem }>('/v1/projects', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getEmbedSnippet: (projectId: string) =>
    req<{ snippet: string; publicKey: string }>(`/v1/projects/${projectId}/embed-snippet`),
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
    req<{ cluster: ClusterItem; feedbacks: FeedbackItem[] }>(`/v1/clusters/${clusterId}`),
  updateCluster: (clusterId: string, payload: { status: string; title?: string }) =>
    req<{ cluster: ClusterItem }>(`/v1/clusters/${clusterId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  mergeCluster: (sourceId: string, targetClusterId: string) =>
    req<{ mergedInto: ClusterItem }>(`/v1/clusters/${sourceId}/merge`, {
      method: 'POST',
      body: JSON.stringify({ targetClusterId }),
    }),
  searchFeedbacks: (projectId: string, query: string, category = 'all') => {
    const qs = new URLSearchParams();
    if (query.trim()) qs.set('q', query.trim());
    if (category !== 'all') qs.set('category', category);
    qs.set('limit', '40');
    return req<{ mode: 'semantic' | 'chronological'; feedbacks: FeedbackItem[] }>(
      `/v1/projects/${projectId}/feedbacks?${qs.toString()}`,
    );
  },
  acknowledgeAlert: (alertId: string) =>
    req<{ alert: { id: string; acknowledged: boolean } }>(`/v1/alerts/${alertId}/acknowledge`, {
      method: 'POST',
    }),
  createRelease: (projectId: string, payload: { version: string; notes?: string }) =>
    req<{ release: ReleaseItem }>(`/v1/projects/${projectId}/releases`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  ingestFeedback: (payload: Record<string, unknown>) =>
    req<{ feedbackId: string; status: string; deduplicated: boolean }>('/v1/ingest', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};
