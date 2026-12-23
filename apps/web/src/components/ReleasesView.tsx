import { useCallback, useEffect, useState } from 'react';
import { ArrowDownRight, ArrowUpRight, Plus, Rocket, Tag } from 'lucide-react';
import {
  api,
  canRole,
  type MemberRole,
  type ReleaseDiffResponse,
  type ReleaseItem,
} from '../lib/api.js';
import { CategoryBadge } from './badges.js';

interface Props {
  projectId: string;
  myRole?: MemberRole;
  onSelectCluster: (clusterId: string) => void;
}

export function ReleasesView({ projectId, myRole, onSelectCluster }: Props) {
  const [releases, setReleases] = useState<ReleaseItem[]>([]);
  const [selectedId, setSelectedId] = useState<string>('');
  const [diff, setDiff] = useState<ReleaseDiffResponse | null>(null);
  const [version, setVersion] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);

  const canAdmin = canRole(myRole, 'admin');

  const loadReleases = useCallback(async () => {
    const res = await api.listReleases(projectId);
    setReleases(res.releases);
    if (res.releases.length > 0) {
      setSelectedId((prev) =>
        prev && res.releases.some((r) => r.id === prev) ? prev : res.releases[0]!.id,
      );
    }
  }, [projectId]);

  useEffect(() => {
    void loadReleases();
  }, [loadReleases]);

  useEffect(() => {
    if (!selectedId) {
      setDiff(null);
      return;
    }
    api.getReleaseDiff(projectId, selectedId).then(setDiff).catch(() => setDiff(null));
  }, [projectId, selectedId]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!version.trim() || !canAdmin) return;
    setBusy(true);
    try {
      const res = await api.createRelease(projectId, {
        version: version.trim(),
        notes: notes.trim() || undefined,
      });
      setVersion('');
      setNotes('');
      await loadReleases();
      setSelectedId(res.release.id);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      <div className="lg:col-span-5 space-y-4">
        {canAdmin && (
          <form
            onSubmit={(e) => void handleCreate(e)}
            className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 space-y-3"
          >
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <Rocket className="h-4 w-4 text-amber-400" />
              Record Release Marker
            </div>
            <input
              type="text"
              required
              value={version}
              onChange={(e) => setVersion(e.target.value)}
              placeholder="e.g. v2.5.0"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-white"
            />
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Release summary (e.g. Upgraded Stripe SDK & OAuth)"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white"
            />
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" /> Record Release
            </button>
          </form>
        )}

        <div className="rounded-xl border border-slate-800 bg-slate-900/60 overflow-hidden">
          <div className="border-b border-slate-800 px-4 py-3 text-xs font-semibold uppercase tracking-wider text-slate-400">
            Release Timeline ({releases.length})
          </div>
          <div className="divide-y divide-slate-800/80">
            {releases.map((rel) => {
              const active = rel.id === selectedId;
              return (
                <button
                  key={rel.id}
                  type="button"
                  onClick={() => setSelectedId(rel.id)}
                  className={`w-full text-left px-4 py-3.5 transition-colors ${
                    active ? 'bg-emerald-500/10 border-l-2 border-emerald-400' : 'hover:bg-slate-800/40'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 font-mono text-sm font-semibold text-amber-300">
                      <Tag className="h-3.5 w-3.5" /> {rel.version}
                    </span>
                    <span className="text-[11px] text-slate-500">
                      {new Date(rel.releasedAt).toLocaleDateString()}
                    </span>
                  </div>
                  {rel.notes && <p className="mt-1 text-xs text-slate-300">{rel.notes}</p>}
                  <div className="mt-2 flex items-center gap-3 font-mono text-[11px] text-slate-400">
                    <span>{rel.feedbackCount ?? 0} reports</span>
                    <span className="text-rose-300">{rel.bugCount ?? 0} bugs</span>
                    {(rel.spikeCount ?? 0) > 0 && (
                      <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] text-rose-200">
                        {rel.spikeCount} spike
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="lg:col-span-7 space-y-4">
        {diff ? (
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-5">
            <div>
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Before vs After Regression Diff (72h Window)
              </div>
              <h3 className="mt-1 text-lg font-bold text-white">
                Release <span className="font-mono text-amber-300">{diff.release.version}</span>
              </h3>
              {diff.release.notes && (
                <p className="text-xs text-slate-400 mt-0.5">{diff.release.notes}</p>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5">
                <div className="text-[11px] text-slate-400">Bug Rate Delta</div>
                <div className="mt-1 flex items-center gap-1.5 font-mono text-xl font-bold">
                  {diff.deltas.bugRatePctDelta > 0 ? (
                    <ArrowUpRight className="h-5 w-5 text-rose-400" />
                  ) : (
                    <ArrowDownRight className="h-5 w-5 text-emerald-400" />
                  )}
                  <span
                    className={
                      diff.deltas.bugRatePctDelta > 0 ? 'text-rose-300' : 'text-emerald-300'
                    }
                  >
                    {diff.deltas.bugRatePctDelta > 0 ? '+' : ''}
                    {diff.deltas.bugRatePctDelta}%
                  </span>
                </div>
                <div className="mt-1 font-mono text-[11px] text-slate-500">
                  {diff.before.bugRatePct}% &rarr; {diff.after.bugRatePct}%
                </div>
              </div>

              <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5">
                <div className="text-[11px] text-slate-400">Sentiment Delta</div>
                <div className="mt-1 font-mono text-xl font-bold">
                  <span
                    className={diff.deltas.sentimentDelta < 0 ? 'text-rose-300' : 'text-emerald-300'}
                  >
                    {diff.deltas.sentimentDelta > 0 ? '+' : ''}
                    {diff.deltas.sentimentDelta.toFixed(2)}
                  </span>
                </div>
                <div className="mt-1 font-mono text-[11px] text-slate-500">
                  {diff.before.avgSentiment.toFixed(2)} &rarr; {diff.after.avgSentiment.toFixed(2)}
                </div>
              </div>

              <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5">
                <div className="text-[11px] text-slate-400">Post-Release Crash Logs</div>
                <div className="mt-1 font-mono text-xl font-bold text-rose-300">
                  {diff.after.withErrors}
                </div>
                <div className="mt-1 font-mono text-[11px] text-slate-500">
                  before: {diff.before.withErrors} ({diff.after.total} total after)
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Top Affected Clusters in {diff.release.version}
              </div>
              {diff.topClusters.length === 0 ? (
                <p className="text-xs text-slate-500">No clustered reports tagged for this release.</p>
              ) : (
                <div className="divide-y divide-slate-800 rounded-xl border border-slate-800 bg-slate-950/60">
                  {diff.topClusters.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => onSelectCluster(c.id)}
                      className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left hover:bg-slate-800/40"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <CategoryBadge category={c.category} />
                        <span className="truncate text-xs font-medium text-slate-100">{c.title}</span>
                      </div>
                      <span className="shrink-0 font-mono text-xs text-emerald-300">
                        {c.reportsInRelease} reports
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-10 text-center text-sm text-slate-400">
            Select a release to inspect its 72h Before vs After regression diff.
          </div>
        )}
      </div>
    </div>
  );
}
