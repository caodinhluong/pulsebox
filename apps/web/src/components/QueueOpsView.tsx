import { useCallback, useEffect, useState } from 'react';
import { AlertOctagon, Cpu, RefreshCw, RotateCcw, Sparkles } from 'lucide-react';
import {
  api,
  canRole,
  type FailedFeedbackItem,
  type HealthResponse,
  type ProjectItem,
} from '../lib/api.js';

interface Props {
  project: ProjectItem;
  health: HealthResponse | null;
  onRefreshGlobal: () => void;
}

export function QueueOpsView({ project, health, onRefreshGlobal }: Props) {
  const [failed, setFailed] = useState<FailedFeedbackItem[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [reclustering, setReclustering] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const canAdmin = canRole(project.myRole, 'admin');

  const loadFailed = useCallback(async () => {
    const res = await api.listFailedJobs(project.id);
    setFailed(res.failedFeedbacks);
  }, [project.id]);

  useEffect(() => {
    void loadFailed();
  }, [loadFailed]);

  const handleRetry = async (feedbackId: string) => {
    if (!canAdmin) return;
    setBusyId(feedbackId);
    try {
      await api.retryFeedback(feedbackId);
      setNotice(`Re-queued feedback ${feedbackId.slice(0, 8)}... for worker recovery.`);
      await loadFailed();
      onRefreshGlobal();
    } finally {
      setBusyId(null);
    }
  };

  const handleRecluster = async () => {
    if (!canAdmin) return;
    setReclustering(true);
    try {
      const res = await api.reclusterProject(project.id);
      setNotice(`Full pgvector re-cluster job queued (job #${res.jobId}).`);
      setTimeout(onRefreshGlobal, 1500);
    } finally {
      setReclustering(false);
    }
  };

  return (
    <div className="space-y-5">
      {notice && (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/30 px-4 py-2.5 text-xs text-emerald-200">
          {notice}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <Cpu className="h-4 w-4 text-emerald-400" />
              BullMQ Feedback Analysis Queue
            </div>
            <button
              type="button"
              onClick={() => {
                onRefreshGlobal();
                void loadFailed();
              }}
              className="rounded-lg border border-slate-700 p-1.5 text-slate-300 hover:bg-slate-800"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="grid grid-cols-4 gap-2 text-center">
            {(['waiting', 'active', 'completed', 'failed'] as const).map((k) => (
              <div key={k} className="rounded-lg border border-slate-800 bg-slate-950 p-2.5">
                <div className="font-mono text-lg font-bold text-white">
                  {health?.queue?.[k] ?? 0}
                </div>
                <div className="text-[10px] uppercase text-slate-500">{k}</div>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 flex flex-col justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <Sparkles className="h-4 w-4 text-sky-400" />
              Re-Cluster Project Centroids
            </div>
            <p className="mt-1 text-xs text-slate-400">
              Re-runs pgvector cosine assignment across all processed feedbacks in this project and
              recomputes Impact Score v2.
            </p>
          </div>
          <div className="flex items-center justify-between">
            <div className="font-mono text-[11px] text-slate-400">
              Webhook queue: {health?.webhookQueue?.completed ?? 0} delivered ·{' '}
              {health?.webhookQueue?.failed ?? 0} failed
            </div>
            <button
              type="button"
              disabled={!canAdmin || reclustering}
              onClick={() => void handleRecluster()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500/20 border border-sky-500/40 px-3 py-1.5 text-xs font-semibold text-sky-200 hover:bg-sky-500/30 disabled:opacity-40"
            >
              <Sparkles className="h-3.5 w-3.5" />
              {reclustering ? 'Queueing...' : 'Re-cluster Now'}
            </button>
          </div>
        </div>
      </div>

      <div className="rounded-xl border border-slate-800 bg-slate-900/60 overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <AlertOctagon className="h-4 w-4 text-rose-400" />
            Dead Letter Queue — Failed Feedback Jobs ({failed.length})
          </div>
        </div>
        <div className="divide-y divide-slate-800/80">
          {failed.length === 0 ? (
            <div className="px-5 py-10 text-center text-sm text-slate-500">
              Zero failed feedback jobs. Worker pipeline is healthy.
            </div>
          ) : (
            failed.map((item) => (
              <div
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5"
              >
                <div className="flex-1 min-w-[240px] space-y-1">
                  <p className="text-sm text-slate-100 line-clamp-2">{item.rawText}</p>
                  <div className="font-mono text-[11px] text-rose-300">
                    Error: {item.errorMessage || 'Unknown worker failure'} · retries:{' '}
                    {item.retryCount}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={!canAdmin || busyId === item.id}
                  onClick={() => void handleRetry(item.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500/20 border border-emerald-500/40 px-3 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/30 disabled:opacity-40"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  {busyId === item.id ? 'Retrying...' : 'Retry Job'}
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
