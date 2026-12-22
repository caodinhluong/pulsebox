import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BellRing,
  CheckCircle2,
  Code2,
  Layers,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
} from 'lucide-react';
import {
  api,
  type AnalyticsResponse,
  type ClusterItem,
  type HealthResponse,
  type ProjectItem,
} from './lib/api.js';
import { CategoryBadge, ImpactMeter, SentimentChip } from './components/badges.js';
import { SentimentChart } from './components/SentimentChart.js';
import { ClusterDrawer } from './components/ClusterDrawer.js';
import { SemanticSearch } from './components/SemanticSearch.js';
import { WidgetPlayground } from './components/WidgetPlayground.js';

type Tab = 'overview' | 'search' | 'playground';

export function App() {
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string>('');
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [analytics, setAnalytics] = useState<AnalyticsResponse | null>(null);
  const [clusters, setClusters] = useState<ClusterItem[]>([]);
  const [tab, setTab] = useState<Tab>('overview');
  const [catFilter, setCatFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [selectedClusterId, setSelectedClusterId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [creatingProject, setCreatingProject] = useState(false);
  const [newProjectName, setNewProjectName] = useState('');

  const loadBootstrap = useCallback(async () => {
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
  }, []);

  const loadProjectData = useCallback(async () => {
    if (!activeProjectId) return;
    try {
      const [analyticsRes, clustersRes] = await Promise.all([
        api.getAnalytics(activeProjectId),
        api.listClusters(activeProjectId, {
          category: catFilter,
          status: statusFilter,
          sort: 'impact',
        }),
      ]);
      setAnalytics(analyticsRes);
      setClusters(clustersRes.clusters);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load project analytics');
    }
  }, [activeProjectId, catFilter, statusFilter]);

  useEffect(() => {
    void loadBootstrap();
  }, [loadBootstrap]);

  useEffect(() => {
    void loadProjectData();
  }, [loadProjectData]);

  const activeProject = projects.find((p) => p.id === activeProjectId) || null;
  const activeAlerts = (analytics?.alerts || []).filter((a) => !a.acknowledged);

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

  return (
    <div className="min-h-screen bg-[#090d16] text-slate-100">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 border-b border-slate-800/90 bg-[#090d16]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-5 py-3.5">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-400">
              <Activity className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-semibold tracking-tight text-white">PulseBox</span>
                <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                  v1.0
                </span>
              </div>
              <p className="text-[11px] text-slate-400">
                Feedback Intelligence &amp; pgvector Clustering
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {projects.length > 0 && (
              <select
                value={activeProjectId}
                onChange={(e) => setActiveProjectId(e.target.value)}
                className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-100"
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.feedbackCount})
                  </option>
                ))}
              </select>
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
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
              title="Refresh data"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>

            {health && (
              <div className="hidden md:flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 font-mono text-[11px] text-emerald-300">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                pgvector {health.pgvector} · Redis {health.redis}
              </div>
            )}
          </div>
        </div>

        {/* Sub-navigation tabs */}
        <div className="mx-auto flex max-w-7xl items-center gap-1 px-5 border-t border-slate-800/60">
          {[
            { id: 'overview', label: 'Cluster Triage & Analytics', icon: Layers },
            { id: 'search', label: 'Semantic Search (pgvector)', icon: Search },
            { id: 'playground', label: 'Live Widget Playground & Embed', icon: Code2 },
          ].map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id as Tab)}
                className={`inline-flex items-center gap-2 border-b-2 px-3.5 py-2.5 text-xs font-medium transition-colors ${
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
            Connecting to PulseBox Intelligence API...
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
                          {alert.currentCount} reports in window vs {alert.baselineMean} baseline ({alert.ratio}x, Z={alert.zScore})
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
                      <button
                        type="button"
                        onClick={() => void handleAcknowledge(alert.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" /> Ack
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* KPI Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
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
                  <span className="text-xs text-slate-500">scale -1..+1</span>
                </div>
              </div>

              <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4">
                <div className="text-xs text-slate-400">With Runtime Crash Logs</div>
                <div className="mt-1.5 flex items-baseline justify-between">
                  <span className="font-mono text-2xl font-bold text-rose-300">
                    {analytics.kpi.withRuntimeErrors}
                  </span>
                  <span className="text-xs text-rose-400/80">
                    {analytics.kpi.activeSpikes} active spike{analytics.kpi.activeSpikes === 1 ? '' : 's'}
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
                    AI Semantic Clusters (Ranked by Impact Score)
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
                    No clusters match current filters. Try submitting feedback in the Live Widget Playground.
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
                          {(cluster.withErrorsCount ?? 0) > 0 && (
                            <span className="font-mono text-[11px] text-rose-300">
                              {cluster.withErrorsCount} w/ stack trace
                            </span>
                          )}
                        </div>
                        <div className="text-sm font-semibold text-slate-100">{cluster.title}</div>
                        <p className="text-xs text-slate-400 line-clamp-1">{cluster.summary}</p>
                      </div>

                      <div className="flex items-center gap-6">
                        <div className="text-right">
                          <div className="font-mono text-sm font-semibold text-white">
                            {cluster.feedbackCount}
                          </div>
                          <div className="text-[10px] uppercase tracking-wider text-slate-500">
                            Reports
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
        onClose={() => setSelectedClusterId(null)}
        onUpdated={() => void loadProjectData()}
      />
    </div>
  );
}
