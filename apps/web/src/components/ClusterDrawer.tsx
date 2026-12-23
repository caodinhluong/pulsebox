import { useCallback, useEffect, useState } from 'react';
import {
  X,
  AlertTriangle,
  GitMerge,
  Globe,
  Monitor,
  Clock,
  MessageSquare,
  Send,
  ShieldCheck,
  Scissors,
  Eye,
  Footprints,
  Users,
  Building2,
} from 'lucide-react';
import {
  api,
  canRole,
  type ClusterComment,
  type ClusterItem,
  type FeedbackItem,
  type MemberRole,
  type ProjectMember,
} from '../lib/api.js';
import { CategoryBadge, ImpactMeter, SentimentChip, UrgencyBadge } from './badges.js';

interface Props {
  clusterId: string | null;
  allClusters: ClusterItem[];
  members: ProjectMember[];
  myRole?: MemberRole;
  onClose: () => void;
  onUpdated: () => void;
}

const STATUSES = ['open', 'investigating', 'planned', 'resolved', 'ignored'] as const;

export function ClusterDrawer({
  clusterId,
  allClusters,
  members,
  myRole,
  onClose,
  onUpdated,
}: Props) {
  const [cluster, setCluster] = useState<ClusterItem | null>(null);
  const [feedbacks, setFeedbacks] = useState<FeedbackItem[]>([]);
  const [comments, setComments] = useState<ClusterComment[]>([]);
  const [loading, setLoading] = useState(false);
  const [mergeTarget, setMergeTarget] = useState('');
  const [commentText, setCommentText] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedbackMsg, setFeedbackMsg] = useState<string | null>(null);

  const canWrite = canRole(myRole, 'member');

  const loadCluster = useCallback(async (id: string) => {
    setLoading(true);
    setMergeTarget('');
    setFeedbackMsg(null);
    try {
      const res = await api.getCluster(id);
      setCluster(res.cluster);
      setFeedbacks(res.feedbacks);
      setComments(res.comments || []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!clusterId) return;
    void loadCluster(clusterId);
  }, [clusterId, loadCluster]);

  if (!clusterId) return null;

  const mergeCandidates = allClusters.filter((c) => c.id !== clusterId);

  const handlePatch = async (patch: {
    status?: string;
    assigneeId?: string | null;
    publicVisible?: boolean;
  }) => {
    if (!cluster || !canWrite) return;
    setBusy(true);
    try {
      const res = await api.updateCluster(cluster.id, patch);
      setCluster((prev) => (prev ? { ...prev, ...res.cluster } : res.cluster));
      onUpdated();
    } finally {
      setBusy(false);
    }
  };

  const handleMerge = async () => {
    if (!cluster || !mergeTarget || !canWrite) return;
    setBusy(true);
    try {
      await api.mergeCluster(cluster.id, mergeTarget);
      onUpdated();
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const handleSplitFeedback = async (fbId: string) => {
    if (!canWrite) return;
    setBusy(true);
    try {
      const res = await api.reassignFeedback(fbId, { targetClusterId: null });
      onUpdated();
      if (res.oldClusterDeleted) {
        onClose();
      } else if (clusterId) {
        setFeedbackMsg('Feedback split into a new standalone cluster and centroids recomputed.');
        await loadCluster(clusterId);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleMoveFeedback = async (fbId: string, targetClusterId: string) => {
    if (!canWrite || !targetClusterId) return;
    setBusy(true);
    try {
      const res = await api.reassignFeedback(fbId, { targetClusterId });
      onUpdated();
      if (res.oldClusterDeleted) {
        onClose();
      } else if (clusterId) {
        setFeedbackMsg('Feedback moved and both cluster centroids recomputed.');
        await loadCluster(clusterId);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cluster || !commentText.trim() || !canWrite) return;
    setBusy(true);
    try {
      const res = await api.addClusterComment(cluster.id, commentText.trim());
      setComments((prev) => [...prev, res.comment]);
      setCommentText('');
      onUpdated();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-xs">
      <div className="flex h-full w-full max-w-2xl flex-col border-l border-slate-800 bg-slate-950 shadow-2xl">
        <div className="flex items-start justify-between border-b border-slate-800 px-6 py-4">
          <div className="pr-4">
            <div className="flex flex-wrap items-center gap-2 mb-1.5">
              {cluster && <CategoryBadge category={cluster.category} />}
              <span className="font-mono text-xs text-slate-400">
                {cluster ? `${cluster.feedbackCount} reports` : ''}
              </span>
              {cluster?.uniqueUsersCount ? (
                <span className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-400">
                  <Users className="h-3 w-3" /> {cluster.uniqueUsersCount} users
                </span>
              ) : null}
              {cluster?.enterpriseCount ? (
                <span className="inline-flex items-center gap-1 rounded bg-violet-500/15 border border-violet-500/30 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-violet-300">
                  <Building2 className="h-3 w-3" /> {cluster.enterpriseCount} Enterprise
                </span>
              ) : null}
            </div>
            <h2 className="text-base font-semibold text-white">
              {loading ? 'Loading cluster...' : cluster?.title}
            </h2>
          </div>
          <button
            type="button"
            aria-label="Close drawer"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {cluster && (
          <div className="border-b border-slate-800 bg-slate-900/50 px-6 py-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-4 text-xs">
                <span className="text-slate-400">
                  Impact: <ImpactMeter score={cluster.impactScore} />
                </span>
                <span className="text-slate-400">
                  Sentiment: <SentimentChip score={cluster.avgSentiment} />
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Cluster status"
                  value={cluster.status}
                  disabled={busy || !canWrite}
                  onChange={(e) => void handlePatch({ status: e.target.value })}
                  className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-100 disabled:opacity-50"
                >
                  {STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Cluster assignee"
                  value={cluster.assigneeId || ''}
                  disabled={busy || !canWrite}
                  onChange={(e) =>
                    void handlePatch({ assigneeId: e.target.value ? e.target.value : null })
                  }
                  className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-slate-200 disabled:opacity-50"
                >
                  <option value="">Unassigned</option>
                  {members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({m.role})
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  disabled={busy || !canWrite}
                  onClick={() => void handlePatch({ publicVisible: !cluster.publicVisible })}
                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors disabled:opacity-50 ${
                    cluster.publicVisible
                      ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                      : 'border-slate-700 bg-slate-900 text-slate-400'
                  }`}
                >
                  <Eye className="h-3.5 w-3.5" />
                  {cluster.publicVisible
                    ? `Public (${cluster.upvoteCount ?? 0}▲)`
                    : 'Private'}
                </button>
              </div>
            </div>

            {canWrite && mergeCandidates.length > 0 && (
              <div className="flex items-center gap-2 pt-2 border-t border-slate-800/80">
                <GitMerge className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                <select
                  value={mergeTarget}
                  onChange={(e) => setMergeTarget(e.target.value)}
                  className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-slate-200"
                >
                  <option value="">
                    Merge this cluster into another (atomic pgvector centroid recompute)...
                  </option>
                  {mergeCandidates.map((c) => (
                    <option key={c.id} value={c.id}>
                      [{c.category}] {c.title} ({c.feedbackCount})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!mergeTarget || busy}
                  onClick={() => void handleMerge()}
                  className="rounded-lg bg-slate-800 px-3 py-1 text-xs font-semibold text-slate-100 hover:bg-slate-700 disabled:opacity-40"
                >
                  Merge
                </button>
              </div>
            )}
          </div>
        )}

        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-5">
          {feedbackMsg && (
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-950/30 px-3 py-2 text-xs text-emerald-300">
              {feedbackMsg}
            </div>
          )}

          {/* Attached Feedbacks */}
          <div className="space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              Attached Reports ({feedbacks.length})
            </h3>
            {feedbacks.map((fb) => {
              const errors = fb.context?.consoleErrors || [];
              const crumbs = fb.breadcrumbs?.length
                ? fb.breadcrumbs
                : fb.context?.breadcrumbs || [];
              return (
                <div
                  key={fb.id}
                  className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <UrgencyBadge urgency={fb.urgency} />
                      <SentimentChip score={fb.sentimentScore} />
                      {fb.endUserPlan && fb.endUserPlan !== 'free' && (
                        <span className="rounded bg-violet-500/15 border border-violet-500/30 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-violet-300">
                          {fb.endUserPlan}
                        </span>
                      )}
                      {fb.piiRedacted && (
                        <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 border border-emerald-500/30 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                          <ShieldCheck className="h-3 w-3" /> PII Redacted
                        </span>
                      )}
                      {fb.appVersion && (
                        <span className="rounded bg-amber-500/15 border border-amber-500/30 px-1.5 py-0.5 font-mono text-[11px] text-amber-300">
                          {fb.appVersion}
                        </span>
                      )}
                    </div>
                    <span className="flex items-center gap-1 text-[11px] text-slate-500">
                      <Clock className="h-3 w-3" />
                      {new Date(fb.createdAt).toLocaleString()}
                    </span>
                  </div>

                  <p className="text-sm text-slate-100 leading-relaxed">{fb.rawText}</p>

                  {fb.context && (
                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
                      {fb.context.pathname && (
                        <span className="flex items-center gap-1 font-mono">
                          <Globe className="h-3 w-3" /> {fb.context.pathname}
                        </span>
                      )}
                      {fb.context.viewport && (
                        <span className="flex items-center gap-1 font-mono">
                          <Monitor className="h-3 w-3" /> {fb.context.viewport}
                        </span>
                      )}
                      {fb.endUserId && (
                        <span className="font-mono text-slate-500">user: {fb.endUserId}</span>
                      )}
                    </div>
                  )}

                  {crumbs.length > 0 && (
                    <div className="rounded-lg border border-sky-500/25 bg-sky-950/20 p-2.5 space-y-1">
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold text-sky-300">
                        <Footprints className="h-3.5 w-3.5" />
                        Session Breadcrumbs ({crumbs.length})
                      </div>
                      <div className="space-y-1">
                        {crumbs.map((b, i) => (
                          <div
                            key={i}
                            className="flex items-center justify-between gap-2 font-mono text-[11px] text-slate-300"
                          >
                            <span>
                              <span className="text-sky-400">[{b.type}]</span> {b.message}
                            </span>
                            {typeof b.durationMs === 'number' && (
                              <span className="text-slate-500">{b.durationMs}ms</span>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {errors.length > 0 && (
                    <div className="rounded-lg border border-rose-500/30 bg-rose-950/30 p-2.5 space-y-1.5">
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold text-rose-300">
                        <AlertTriangle className="h-3.5 w-3.5" />
                        Captured Runtime Errors ({errors.length})
                      </div>
                      {errors.map((err, i) => (
                        <pre
                          key={i}
                          className="overflow-x-auto whitespace-pre-wrap font-mono text-[11px] text-rose-200/90"
                        >
                          [{err.type || 'error'}] {err.message}
                          {err.source ? `\n  at ${err.source}:${err.line ?? 0}:${err.column ?? 0}` : ''}
                        </pre>
                      ))}
                    </div>
                  )}

                  {canWrite && (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800/70">
                      <button
                        type="button"
                        disabled={busy || feedbacks.length <= 1}
                        onClick={() => void handleSplitFeedback(fb.id)}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-300 hover:border-amber-500/40 hover:text-amber-300 disabled:opacity-40"
                      >
                        <Scissors className="h-3 w-3" /> Split to New Cluster
                      </button>

                      {mergeCandidates.length > 0 && (
                        <select
                          aria-label="Move feedback to cluster"
                          defaultValue=""
                          disabled={busy}
                          onChange={(e) => {
                            if (e.target.value) void handleMoveFeedback(fb.id, e.target.value);
                          }}
                          className="rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-300"
                        >
                          <option value="">Move to cluster...</option>
                          {mergeCandidates.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.title.slice(0, 42)}
                            </option>
                          ))}
                        </select>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Internal Triage Comments */}
          <div className="space-y-3 border-t border-slate-800 pt-4">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-400">
              <MessageSquare className="h-3.5 w-3.5 text-emerald-400" />
              Internal Engineering Notes ({comments.length})
            </h3>

            <div className="space-y-2">
              {comments.length === 0 ? (
                <p className="text-xs text-slate-500">No internal triage notes yet.</p>
              ) : (
                comments.map((cm) => (
                  <div
                    key={cm.id}
                    className="rounded-lg border border-slate-800 bg-slate-900/50 p-3 space-y-1"
                  >
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-emerald-300">{cm.authorName}</span>
                      <span className="text-slate-500">
                        {new Date(cm.createdAt).toLocaleString()}
                      </span>
                    </div>
                    <p className="text-xs text-slate-200 whitespace-pre-wrap">{cm.body}</p>
                  </div>
                ))
              )}
            </div>

            {canWrite ? (
              <form onSubmit={(e) => void handleAddComment(e)} className="flex gap-2">
                <input
                  type="text"
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                  placeholder="Add root cause note, PR link, or owner handoff..."
                  className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={busy || !commentText.trim()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-40"
                >
                  <Send className="h-3.5 w-3.5" /> Post
                </button>
              </form>
            ) : (
              <p className="text-[11px] text-slate-500">
                Viewer role is read-only. Ask an Owner to upgrade your role to post triage notes.
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
