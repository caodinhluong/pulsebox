import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BellRing,
  Building2,
  CheckCircle2,
  Code2,
  Cpu,
  ExternalLink,
  Layers,
  LogOut,
  MessageSquare,
  Plus,
  Radio,
  RefreshCw,
  Rocket,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Users,
  Webhook,
} from 'lucide-react';
import {
  api,
  canRole,
  tokenStore,
  type AnalyticsResponse,
  type AuthUser,
  type ClusterItem,
  type HealthResponse,
  type ProjectItem,
  type ProjectMember,
} from './lib/api.js';
import { CategoryBadge, ImpactMeter, SentimentChip } from './components/badges.js';
import { AuthPage } from './components/AuthPage.js';
import { PublicRoadmap } from './components/PublicRoadmap.js';
import { SentimentChart } from './components/SentimentChart.js';
import { ClusterDrawer } from './components/ClusterDrawer.js';
import { SemanticSearch } from './components/SemanticSearch.js';
import { ReleasesView } from './components/ReleasesView.js';
import { WebhooksAlertsView } from './components/WebhooksAlertsView.js';
import { QueueOpsView } from './components/QueueOpsView.js';
import { SettingsView } from './components/SettingsView.js';
import { WidgetPlayground } from './components/WidgetPlayground.js';

type Tab = 'overview' | 'search' | 'releases' | 'webhooks' | 'ops' | 'settings' | 'playground';

function getPublicSlugFromPath(): string | null {
  if (typeof window === 'undefined') return null;
  const match = window.location.pathname.match(/^\/p\/([^/]+)\/?$/);
  return match?.[1] ? decodeURIComponent(match[1]) : null;
}

export function App() {
  const publicSlug = getPublicSlugFromPath();
  if (publicSlug) {
    return <PublicRoadmap slug={publicSlug} />;
  }
  return <DashboardApp />;
}

function DashboardApp() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string>('');
  const [members, setMembers] = useState<ProjectMember[]>([]);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [analytics, setAnalytics] = useState<AnalyticsResponse | null>(null);
  const [clusters, setClusters] = useState<ClusterItem[]>([]);
  const [tab, setTab] = useState<Tab>('overview');
  const [catFilter, setCatFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [selectedClusterId, setSelectedClusterId] = useState<string | null>(null);
  const [sseConnected, setSseConnected] = useState(false);
  const [lastLiveEvent, setLastLiveEvent] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [creatingProject, setCreatingProject] = useState(false);
  const [newProjectName, setNewProjectName] = useState('');

  // Check existing JWT session on boot
  useEffect(() => {
    const token = tokenStore.getAccess();
    if (!token) {
      setAuthChecked(true);
      setLoading(false);
      return;
    }
    api
      .me()
      .then((res) => setUser(res.user))
      .catch(() => {
        tokenStore.clear();
        setUser(null);
      })
      .finally(() => setAuthChecked(true));
  }, []);

  const loadBootstrap = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const [projRes, healthRes] = await Promise.all([
        api.listProjects(),
        api.health().catch(() => null),
      ]);
      setProjects(projRes.projects);
      setHealth(healthRes);
      if (projRes.projects.length > 0) {
        setActiveProjectId((prev) =>
          prev && projRes.projects.some((p) => p.id === prev) ? prev : projRes.projects[0]!.id,
        );
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to connect to PulseBox API');
    } finally {
      setLoading(false);
    }
  }, [user]);

  const loadProjectData = useCallback(async () => {
    if (!user || !activeProjectId) return;
    try {
      const [analyticsRes, clustersRes, membersRes] = await Promise.all([
        api.getAnalytics(activeProjectId),
        api.listClusters(activeProjectId, {
          category: catFilter,
          status: statusFilter,
          sort: 'impact',
        }),
        api.listMembers(activeProjectId).catch(() => ({ members: [] })),
      ]);
      setAnalytics(analyticsRes);
      setClusters(clustersRes.clusters);
      setMembers(membersRes.members);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load project analytics');
    }
  }, [user, activeProjectId, catFilter, statusFilter]);

  useEffect(() => {
    if (user) {
      void loadBootstrap();
    }
  }, [user, loadBootstrap]);

  useEffect(() => {
    if (user && activeProjectId) {
      void loadProjectData();
    }
  }, [user, activeProjectId, loadProjectData]);

  // Live SSE EventSource over Redis Pub/Sub
  useEffect(() => {
    if (!user || !activeProjectId || typeof EventSource === 'undefined') {
      setSseConnected(false);
      return;
    }

    const es = new EventSource(api.getStreamUrl(activeProjectId));
    es.addEventListener('connected', () => setSseConnected(true));

    const handleLiveUpdate = (eventType: string) => () => {
      setLastLiveEvent(`${eventType} @ ${new Date().toLocaleTimeString()}`);
      void loadProjectData();
    };

    const events = [
      'feedback.queued',
      'feedback.processed',
      'cluster.updated',
      'spike.triggered',
      'webhook.delivered',
      'recluster.completed',
    ];
    for (const ev of events) {
      es.addEventListener(ev, handleLiveUpdate(ev));
    }

    es.onerror = () => setSseConnected(false);

    return () => {
      es.close();
      setSseConnected(false);
    };
  }, [user, activeProjectId, loadProjectData]);

  const handleLogout = () => {
    tokenStore.clear();
    setUser(null);
    setProjects([]);
    setActiveProjectId('');
    setAnalytics(null);
    setClusters([]);
    setSelectedClusterId(null);
  };

  if (!authChecked) {
    return (
      <div className="min-h-screen bg-[#090d16] text-slate-400 flex items-center justify-center text-sm">
        Checking session...
      </div>
    );
  }

  if (!user) {
    return <AuthPage onAuthenticated={(u) => setUser(u)} />;
  }

  const activeProject = projects.find((p) => p.id === activeProjectId) || null;
  const activeAlerts = (analytics?.alerts || []).filter((a) => !a.acknowledged);
  const canWrite = canRole(activeProject?.myRole, 'member');

  const handleAcknowledge = async (alertId: string) => {
    await api.acknowledgeAlert(alertId);
    await loadProjectData();
  };

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProjectName.trim()) return;
    const res = await api.createProject({ name: newProjectName.trim() });
    setNewProjectName('');
    setCreatingProject(false);
    await loadBootstrap();
    setActiveProjectId(res.project.id);
  };

  const navTabs = [
    { id: 'overview', label: 'Clusters & Analytics', icon: Layers },
    { id: 'search', label: 'Hybrid Search & Export', icon: Search },
    { id: 'releases', label: 'Releases & Diff', icon: Rocket },
    { id: 'webhooks', label: 'Alerts & Webhooks', icon: Webhook },
    { id: 'ops', label: 'Queue & DLQ', icon: Cpu },
    { id: 'settings', label: 'Settings & RBAC', icon: Settings },
    { id: 'playground', label: 'Widget Playground', icon: Code2 },
  ] as const;

  return (
    <div className="min-h-screen bg-[#090d16] text-slate-100">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 border-b border-slate-800/90 bg-[#090d16]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-5 py-3">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-400">
              <Activity className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-semibold tracking-tight text-white">PulseBox</span>
                <span className="rounded bg-emerald-500/15 border border-emerald-500/30 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-300">
                  v2.0
                </span>
                {sseConnected && (
                  <span
                    data-testid="live-sse-badge"
                    title={lastLiveEvent || 'Real-time Redis Pub/Sub SSE connected'}
                    className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-300"
                  >
                    <Radio className="h-2.5 w-2.5 animate-pulse" /> LIVE SSE
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-400">
                Feedback Intelligence · Hybrid RRF · Real-Time Triage
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {projects.length > 0 && (
              <select
                aria-label="Active project"
                value={activeProjectId}
                onChange={(e) => setActiveProjectId(e.target.value)}
                className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-100"
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.feedbackCount})
                  </option>
                ))}
              </select>
            )}

            {activeProject?.publicRoadmapEnabled && (
              <a
                href={`/p/${activeProject.slug}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-emerald-300 hover:bg-slate-800"
              >
                Roadmap <ExternalLink className="h-3 w-3" />
              </a>
            )}

            <button
              type="button"
              onClick={() => setCreatingProject((v) => !v)}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
            >
              <Plus className="h-3.5 w-3.5" /> Project
            </button>

            <button
              type="button"
              onClick={() => {
                void loadBootstrap();
                void loadProjectData();
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
              title="Refresh data"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>

            <div className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-900/80 px-2.5 py-1 text-xs">
              <span className="text-slate-200 font-medium">{user.name}</span>
              {activeProject?.myRole && (
                <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] uppercase text-emerald-300">
                  {activeProject.myRole}
                </span>
              )}
              <button
                type="button"
                onClick={handleLogout}
                title="Sign out"
                className="text-slate-400 hover:text-rose-300"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Sub-navigation tabs */}
        <div className="mx-auto flex max-w-7xl items-center gap-1 overflow-x-auto px-5 border-t border-slate-800/60">
          {navTabs.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`shrink-0 inline-flex items-center gap-1.5 border-b-2 px-3 py-2.5 text-xs font-medium transition-colors ${
                  active
                    ? 'border-emerald-400 text-emerald-300'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </button>
            );
          })}
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-5 py-6 space-y-6">
        {creatingProject && (
          <form
            onSubmit={(e) => void handleCreateProject(e)}
            className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-800 bg-slate-900 p-4"
          >
            <input
              type="text"
              value={newProjectName}
              onChange={(e) => setNewProjectName(e.target.value)}
              placeholder="New project name (e.g. PitchOps Web)..."
              className="flex-1 min-w-[220px] rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-sm text-white"
              required
            />
            <button
              type="submit"
              className="rounded-lg bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
            >
              Create Project
            </button>
            <button
              type="button"
              onClick={() => setCreatingProject(false)}
              className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300"
            >
              Cancel
            </button>
          </form>
        )}

        {error && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-950/30 p-4 text-sm text-rose-200">
            {error}
          </div>
        )}

        {loading && (
          <div className="py-16 text-center text-sm text-slate-400">
            Loading PulseBox workspace...
          </div>
        )}

        {!loading && !activeProject && (
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-10 text-center space-y-3">
            <p className="text-sm text-slate-300">
              You don&apos;t belong to any project yet. Create your first project to get started!
            </p>
            <button
              type="button"
              onClick={() => setCreatingProject(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
            >
              <Plus className="h-3.5 w-3.5" /> Create First Project
            </button>
          </div>
        )}

        {!loading && activeProject && tab === 'overview' && analytics && (
          <>
            {/* Active Spike Alerts Banner */}
            {activeAlerts.length > 0 && (
              <div className="space-y-2">
                {activeAlerts.map((alert) => (
                  <div
                    key={alert.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/40 bg-rose-950/35 px-4 py-3"
                  >
                    <div className="flex items-start gap-3">
                      <BellRing className="mt-0.5 h-4 w-4 text-rose-400 shrink-0" />
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold text-rose-100">{alert.title}</span>
                          {alert.releaseVersion && (
                            <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[11px] text-amber-300">
                              {alert.releaseVersion}
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 font-mono text-xs text-rose-300/90">
                          {alert.currentCount} reports in window vs {alert.baselineMean} baseline (
                          {alert.ratio}x, Z={alert.zScore})
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {alert.clusterId && (
                        <button
                          type="button"
                          onClick={() => setSelectedClusterId(alert.clusterId)}
                          className="rounded-lg bg-rose-500/25 px-3 py-1.5 text-xs font-semibold text-rose-100 hover:bg-rose-500/35"
                        >
                          Inspect Cluster
                        </button>
                      )}
                      {canWrite && (
                        <button
                          type="button"
                          onClick={() => void handleAcknowledge(alert.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" /> Ack
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* KPI Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
              <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
                <div className="text-xs text-slate-400">Total Feedbacks</div>
                <div className="mt-1.5 flex items-baseline justify-between">
                  <span className="font-mono text-2xl font-bold text-white">
                    {analytics.kpi.totalFeedbacks}
                  </span>
                  <span className="font-mono text-xs text-emerald-400">
                    +{analytics.kpi.last24hCount} (24h)
                  </span>
                </div>
              </div>

              <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
                <div className="text-xs text-slate-400">Active AI Clusters</div>
                <div className="mt-1.5 flex items-baseline justify-between">
                  <span className="font-mono text-2xl font-bold text-white">
                    {analytics.kpi.openClusters}
                  </span>
                  <span className="text-xs text-slate-400">
                    {analytics.kpi.pendingCount > 0 ? `${analytics.kpi.pendingCount} queued` : 'synced'}
                  </span>
                </div>
              </div>

              <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
                <div className="text-xs text-slate-400">Average Sentiment</div>
                <div className="mt-1.5 flex items-baseline justify-between">
                  <span className="font-mono text-2xl font-bold text-white">
                    {analytics.kpi.avgSentiment > 0
                      ? `+${analytics.kpi.avgSentiment.toFixed(2)}`
                      : analytics.kpi.avgSentiment.toFixed(2)}
                  </span>
                  <span className="text-xs text-slate-500">-1..+1</span>
                </div>
              </div>

              <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
                <div className="text-xs text-slate-400">Crash Stack Traces</div>
                <div className="mt-1.5 flex items-baseline justify-between">
                  <span className="font-mono text-2xl font-bold text-rose-300">
                    {analytics.kpi.withRuntimeErrors}
                  </span>
                  <span className="text-xs text-rose-400/80">
                    {analytics.kpi.activeSpikes} spike{analytics.kpi.activeSpikes === 1 ? '' : 's'}
                  </span>
                </div>
              </div>

              <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
                <div className="text-xs text-slate-400 flex items-center gap-1">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" /> PII Redacted
                </div>
                <div className="mt-1.5 flex items-baseline justify-between">
                  <span className="font-mono text-2xl font-bold text-emerald-300">
                    {analytics.kpi.piiRedactedCount ?? 0}
                  </span>
                  <span className="text-xs text-slate-500">
                    {analytics.kpi.failedCount ?? 0} DLQ
                  </span>
                </div>
              </div>
            </div>

            {/* Chart */}
            <SentimentChart timeline={analytics.timeline} releases={analytics.releases} />

            {/* Cluster Priority Board */}
            <div className="rounded-xl border border-slate-800/90 bg-slate-900/60 overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-5 py-3.5">
                <div className="flex items-center gap-2">
                  <Sparkles className="h-4 w-4 text-emerald-400" />
                  <h3 className="text-sm font-semibold text-white">
                    AI Semantic Clusters (Ranked by Impact Score v2)
                  </h3>
                </div>
                <div className="flex items-center gap-2">
                  <select
                    value={catFilter}
                    onChange={(e) => setCatFilter(e.target.value)}
                    className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-200"
                  >
                    <option value="all">All categories</option>
                    <option value="bug">Bug</option>
                    <option value="performance">Performance</option>
                    <option value="feature">Feature</option>
                    <option value="ux">UX</option>
                    <option value="pricing">Pricing</option>
                    <option value="praise">Praise</option>
                  </select>
                  <select
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                    className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-200"
                  >
                    <option value="all">All statuses</option>
                    <option value="open">Open</option>
                    <option value="investigating">Investigating</option>
                    <option value="planned">Planned</option>
                    <option value="resolved">Resolved</option>
                  </select>
                </div>
              </div>

              <div className="divide-y divide-slate-800/80">
                {clusters.length === 0 ? (
                  <div className="px-5 py-10 text-center text-sm text-slate-500">
                    No clusters match current filters. Try submitting feedback in the Widget
                    Playground.
                  </div>
                ) : (
                  clusters.map((cluster) => (
                    <div
                      key={cluster.id}
                      onClick={() => setSelectedClusterId(cluster.id)}
                      className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 hover:bg-slate-800/40 cursor-pointer transition-colors"
                    >
                      <div className="min-w-[260px] flex-1 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <CategoryBadge category={cluster.category} />
                          <span className="rounded bg-slate-800 px-2 py-0.5 text-[11px] font-medium capitalize text-slate-300">
                            {cluster.status}
                          </span>
                          {(cluster.activeSpikeCount ?? 0) > 0 && (
                            <span className="inline-flex items-center gap-1 rounded bg-rose-500/20 border border-rose-500/40 px-1.5 py-0.5 text-[10px] font-semibold text-rose-200">
                              <AlertTriangle className="h-3 w-3" /> SPIKE
                            </span>
                          )}
                          {(cluster.enterpriseCount ?? 0) > 0 && (
                            <span className="inline-flex items-center gap-1 rounded bg-violet-500/15 border border-violet-500/30 px-1.5 py-0.5 font-mono text-[10px] text-violet-300">
                              <Building2 className="h-3 w-3" /> {cluster.enterpriseCount} Ent
                            </span>
                          )}
                          {cluster.publicVisible && (
                            <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300">
                              Public ▲{cluster.upvoteCount ?? 0}
                            </span>
                          )}
                          {(cluster.commentsCount ?? 0) > 0 && (
                            <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                              <MessageSquare className="h-3 w-3" /> {cluster.commentsCount}
                            </span>
                          )}
                        </div>
                        <div className="text-sm font-semibold text-slate-100">{cluster.title}</div>
                        <p className="text-xs text-slate-400 line-clamp-1">{cluster.summary}</p>
                      </div>

                      <div className="flex items-center gap-5">
                        <div className="text-right">
                          <div className="font-mono text-sm font-semibold text-white">
                            {cluster.feedbackCount}
                          </div>
                          <div className="inline-flex items-center gap-0.5 text-[10px] uppercase tracking-wider text-slate-500">
                            <Users className="h-2.5 w-2.5" /> {cluster.uniqueUsersCount ?? cluster.feedbackCount}u
                          </div>
                        </div>

                        <div className="text-right min-w-[64px]">
                          <SentimentChip score={cluster.avgSentiment} />
                          <div className="text-[10px] uppercase tracking-wider text-slate-500">
                            Sentiment
                          </div>
                        </div>

                        <div>
                          <ImpactMeter score={cluster.impactScore} />
                          <div className="text-[10px] uppercase tracking-wider text-slate-500 text-right">
                            Impact
                          </div>
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </>
        )}

        {!loading && activeProject && tab === 'search' && (
          <SemanticSearch
            projectId={activeProject.id}
            onSelectCluster={(cid) => setSelectedClusterId(cid)}
          />
        )}

        {!loading && activeProject && tab === 'releases' && (
          <ReleasesView
            projectId={activeProject.id}
            myRole={activeProject.myRole}
            onSelectCluster={(cid) => setSelectedClusterId(cid)}
          />
        )}

        {!loading && activeProject && tab === 'webhooks' && (
          <WebhooksAlertsView
            project={activeProject}
            onProjectUpdated={() => void loadBootstrap()}
          />
        )}

        {!loading && activeProject && tab === 'ops' && (
          <QueueOpsView
            project={activeProject}
            health={health}
            onRefreshGlobal={() => {
              void loadBootstrap();
              void loadProjectData();
            }}
          />
        )}

        {!loading && activeProject && tab === 'settings' && (
          <SettingsView project={activeProject} onProjectUpdated={() => void loadBootstrap()} />
        )}

        {!loading && activeProject && tab === 'playground' && (
          <WidgetPlayground
            project={activeProject}
            onActivity={() => {
              void loadBootstrap();
              void loadProjectData();
            }}
          />
        )}
      </main>

      <ClusterDrawer
        clusterId={selectedClusterId}
        allClusters={clusters}
        members={members}
        myRole={activeProject?.myRole}
        onClose={() => setSelectedClusterId(null)}
        onUpdated={() => void loadProjectData()}
      />
    </div>
  );
}
