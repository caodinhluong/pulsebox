import { useEffect, useState } from 'react';
import { X, AlertTriangle, GitMerge, Globe, Monitor, Clock } from 'lucide-react';
import { api, type ClusterItem, type FeedbackItem } from '../lib/api.js';
import { CategoryBadge, ImpactMeter, SentimentChip, UrgencyBadge } from './badges.js';

interface Props {
  clusterId: string | null;
  allClusters: ClusterItem[];
  onClose: () => void;
  onUpdated: () => void;
}

const STATUSES = ['open', 'investigating', 'planned', 'resolved', 'ignored'] as const;

export function ClusterDrawer({ clusterId, allClusters, onClose, onUpdated }: Props) {
  const [cluster, setCluster] = useState<ClusterItem | null>(null);
  const [feedbacks, setFeedbacks] = useState<FeedbackItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [mergeTarget, setMergeTarget] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!clusterId) return;
    setLoading(true);
    setMergeTarget('');
    api
      .getCluster(clusterId)
      .then((res) => {
        setCluster(res.cluster);
        setFeedbacks(res.feedbacks);
      })
      .finally(() => setLoading(false));
  }, [clusterId]);

  if (!clusterId) return null;

  const mergeCandidates = allClusters.filter((c) => c.id !== clusterId);

  const handleStatusChange = async (status: string) => {
    if (!cluster) return;
    setBusy(true);
    try {
      const res = await api.updateCluster(cluster.id, { status });
      setCluster(res.cluster);
      onUpdated();
    } finally {
      setBusy(false);
    }
  };

  const handleMerge = async () => {
    if (!cluster || !mergeTarget) return;
    setBusy(true);
    try {
      await api.mergeCluster(cluster.id, mergeTarget);
      onUpdated();
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-xs">
      <div className="flex h-full w-full max-w-2xl flex-col border-l border-slate-800 bg-slate-950 shadow-2xl">
        <div className="flex items-start justify-between border-b border-slate-800 px-6 py-4">
          <div className="pr-4">
            <div className="flex items-center gap-2 mb-1.5">
              {cluster && <CategoryBadge category={cluster.category} />}
              <span className="font-mono text-xs text-slate-400">
                {cluster ? `${cluster.feedbackCount} reports` : ''}
              </span>
            </div>
            <h2 className="text-base font-semibold text-white">
              {loading ? 'Loading cluster...' : cluster?.title}
            </h2>
          </div>
          <button
            type="button"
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
                  Avg Sentiment: <SentimentChip score={cluster.avgSentiment} />
                </span>
              </div>

              <div className="flex items-center gap-2">
                <label className="text-xs text-slate-400">Status:</label>
                <select
                  value={cluster.status}
                  disabled={busy}
                  onChange={(e) => void handleStatusChange(e.target.value)}
                  className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-100"
                >
                  {STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {mergeCandidates.length > 0 && (
              <div className="flex items-center gap-2 pt-1 border-t border-slate-800/80">
                <GitMerge className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                <select
                  value={mergeTarget}
                  onChange={(e) => setMergeTarget(e.target.value)}
                  className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-slate-200"
                >
                  <option value="">Merge this cluster into another (recomputes pgvector centroid)...</option>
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

        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-3">
          {feedbacks.map((fb) => {
            const errors = fb.context?.consoleErrors || [];
            return (
              <div
                key={fb.id}
                className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <UrgencyBadge urgency={fb.urgency} />
                    <SentimentChip score={fb.sentimentScore} />
                    {fb.appVersion && (
                      <span className="rounded bg-amber-500/15 border border-amber-500/30 px-1.5 py-0.5 font-mono text-[11px] text-amber-300">
                        {fb.appVersion}
                      </span>
                    )}
                    {fb.rating && (
                      <span className="text-xs text-slate-400">Rating: {fb.rating}/5</span>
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
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
