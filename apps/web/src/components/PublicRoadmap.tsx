import { useEffect, useMemo, useState } from 'react';
import { Activity, ArrowLeft, ChevronUp, Rocket, Sparkles, Tag } from 'lucide-react';
import { api, type PublicRoadmapResponse } from '../lib/api.js';
import { CategoryBadge } from './badges.js';

interface Props {
  slug: string;
}

function getOrCreateVoterId(): string {
  const key = 'pulsebox_public_voter_id';
  try {
    const existing = localStorage.getItem(key);
    if (existing) return existing;
    const id = `voter_${Math.random().toString(36).slice(2, 12)}_${Date.now().toString(36)}`;
    localStorage.setItem(key, id);
    return id;
  } catch {
    return `voter_anon_${Date.now().toString(36)}`;
  }
}

const GROUPS = [
  { key: 'planned', label: 'Planned', badge: 'bg-sky-500/15 text-sky-300 border-sky-500/30' },
  {
    key: 'investigating',
    label: 'In Progress / Investigating',
    badge: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  },
  { key: 'open', label: 'Under Review', badge: 'bg-slate-700/60 text-slate-200 border-slate-600' },
  {
    key: 'resolved',
    label: 'Shipped',
    badge: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  },
] as const;

export function PublicRoadmap({ slug }: Props) {
  const [data, setData] = useState<PublicRoadmapResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [votedIds, setVotedIds] = useState<Record<string, boolean>>({});
  const [votingId, setVotingId] = useState<string | null>(null);
  const voterId = useMemo(() => getOrCreateVoterId(), []);

  useEffect(() => {
    setLoading(true);
    api
      .getPublicRoadmap(slug)
      .then((res) => {
        setData(res);
        setError(null);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Roadmap unavailable'))
      .finally(() => setLoading(false));
  }, [slug]);

  const handleVote = async (clusterId: string) => {
    if (!data || votingId) return;
    setVotingId(clusterId);
    try {
      const res = await api.togglePublicVote(slug, clusterId, voterId);
      setVotedIds((prev) => ({ ...prev, [clusterId]: res.voted }));
      setData((prev) =>
        prev
          ? {
              ...prev,
              items: prev.items.map((item) =>
                item.id === clusterId ? { ...item, upvoteCount: res.upvoteCount } : item,
              ),
            }
          : prev,
      );
    } finally {
      setVotingId(null);
    }
  };

  return (
    <div className="min-h-screen bg-[#090d16] text-slate-100">
      <header className="border-b border-slate-800/90 bg-[#090d16]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-5 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-400">
              <Activity className="h-4 w-4" />
            </div>
            <div>
              <h1 className="text-base font-bold text-white">
                {data?.project.name || slug} · Public Roadmap
              </h1>
              <p className="text-xs text-slate-400">
                Vote on customer-driven priorities powered by PulseBox AI Clustering
              </p>
            </div>
          </div>

          <a
            href="/"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Team Dashboard
          </a>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-5 py-8">
        {loading && (
          <div className="py-16 text-center text-sm text-slate-400">Loading public roadmap...</div>
        )}

        {error && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-950/30 p-6 text-center text-sm text-rose-200">
            {error}
          </div>
        )}

        {!loading && data && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-8 space-y-6">
              {GROUPS.map((group) => {
                const items = data.items.filter((i) => i.status === group.key);
                if (items.length === 0) return null;
                return (
                  <section key={group.key} className="space-y-3">
                    <div className="flex items-center gap-2">
                      <span
                        className={`rounded-md border px-2 py-0.5 text-xs font-semibold ${group.badge}`}
                      >
                        {group.label}
                      </span>
                      <span className="font-mono text-xs text-slate-500">{items.length}</span>
                    </div>

                    <div className="space-y-2.5">
                      {items.map((item) => {
                        const isVoted = Boolean(votedIds[item.id]);
                        return (
                          <div
                            key={item.id}
                            data-testid={`roadmap-item-${item.id}`}
                            className="flex items-start gap-4 rounded-xl border border-slate-800 bg-slate-900/60 p-4 hover:border-slate-700 transition-colors"
                          >
                            <button
                              type="button"
                              disabled={votingId === item.id}
                              onClick={() => void handleVote(item.id)}
                              aria-label={`Upvote ${item.title}`}
                              className={`flex min-w-[54px] flex-col items-center justify-center rounded-xl border px-2.5 py-2 transition-colors ${
                                isVoted
                                  ? 'border-emerald-500/60 bg-emerald-500/20 text-emerald-300'
                                  : 'border-slate-700 bg-slate-950 text-slate-300 hover:border-emerald-500/40 hover:text-emerald-300'
                              }`}
                            >
                              <ChevronUp className="h-4 w-4" />
                              <span
                                data-testid={`upvote-count-${item.id}`}
                                className="font-mono text-sm font-bold"
                              >
                                {item.upvoteCount}
                              </span>
                            </button>

                            <div className="flex-1 space-y-1.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <CategoryBadge category={item.category} />
                                <span className="font-mono text-[11px] text-slate-500">
                                  {item.feedbackCount} customer report
                                  {item.feedbackCount === 1 ? '' : 's'}
                                </span>
                              </div>
                              <h2 className="text-sm font-semibold text-white">{item.title}</h2>
                              <p className="text-xs text-slate-400 leading-relaxed">
                                {item.summary}
                              </p>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                );
              })}

              {data.items.length === 0 && (
                <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-8 text-center text-sm text-slate-400">
                  No public roadmap items published yet.
                </div>
              )}
            </div>

            <aside className="lg:col-span-4 space-y-4">
              <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-4">
                <div className="flex items-center gap-2 text-sm font-semibold text-white">
                  <Rocket className="h-4 w-4 text-emerald-400" />
                  Recent Changelog
                </div>
                {data.changelog.length === 0 ? (
                  <p className="text-xs text-slate-500">No releases published yet.</p>
                ) : (
                  <div className="space-y-3">
                    {data.changelog.map((rel) => (
                      <div
                        key={rel.id}
                        className="rounded-lg border border-slate-800/80 bg-slate-950/70 p-3 space-y-1"
                      >
                        <div className="flex items-center justify-between">
                          <span className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-amber-300">
                            <Tag className="h-3 w-3" /> {rel.version}
                          </span>
                          <span className="text-[11px] text-slate-500">
                            {new Date(rel.releasedAt).toLocaleDateString()}
                          </span>
                        </div>
                        {rel.notes && <p className="text-xs text-slate-300">{rel.notes}</p>}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-emerald-500/25 bg-emerald-950/20 p-4 text-xs text-emerald-200/90 space-y-1">
                <div className="flex items-center gap-1.5 font-semibold text-emerald-300">
                  <Sparkles className="h-3.5 w-3.5" /> Duplicate-Safe Voting
                </div>
                <p className="text-[11px] text-slate-400">
                  Votes are SHA-256 fingerprint-deduplicated and rate-limited by Redis. Click again
                  to toggle your vote.
                </p>
              </div>
            </aside>
          </div>
        )}
      </main>
    </div>
  );
}
