import { useEffect, useState } from 'react';
import { Download, Search, ShieldCheck, Sparkles } from 'lucide-react';
import { api, type FeedbackItem } from '../lib/api.js';
import { CategoryBadge, SentimentChip, UrgencyBadge } from './badges.js';

interface Props {
  projectId: string;
  onSelectCluster: (clusterId: string) => void;
}

const SAMPLE_QUERIES = [
  'stripe payment failed 500 error',
  'dashboard loading very slow latency',
  'dark mode night theme support',
  'export pdf excel csv report',
  'mobile iphone sidebar overflow',
];

export function SemanticSearch({ projectId, onSelectCluster }: Props) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('all');
  const [urgency, setUrgency] = useState('all');
  const [plan, setPlan] = useState('all');
  const [hasErrors, setHasErrors] = useState(false);
  const [results, setResults] = useState<FeedbackItem[]>([]);
  const [mode, setMode] = useState<'hybrid_rrf' | 'chronological'>('chronological');
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState<'csv' | 'json' | null>(null);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      setLoading(true);
      api
        .searchFeedbacks(projectId, { q: query, category, urgency, plan, hasErrors })
        .then((res) => {
          if (cancelled) return;
          setResults(res.feedbacks);
          setMode(res.mode);
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 180);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [projectId, query, category, urgency, plan, hasErrors]);

  const handleExport = async (format: 'csv' | 'json') => {
    setExporting(format);
    try {
      await api.downloadExport(projectId, format);
    } finally {
      setExporting(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <Sparkles className="h-4 w-4 text-emerald-400" />
            Hybrid Retrieval: PostgreSQL FTS + pgvector Cosine (RRF k=60)
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={exporting !== null}
              onClick={() => void handleExport('csv')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5 text-emerald-400" />
              {exporting === 'csv' ? 'Exporting...' : 'Export CSV'}
            </button>
            <button
              type="button"
              disabled={exporting !== null}
              onClick={() => void handleExport('json')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-40"
            >
              <Download className="h-3.5 w-3.5 text-sky-400" />
              {exporting === 'json' ? 'Exporting...' : 'Export JSON'}
            </button>
          </div>
        </div>

        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by exact error code (e.g. '500', 'TypeError') OR semantic intent ('card payment fails')..."
            className="w-full rounded-xl border border-slate-700 bg-slate-950 py-2.5 pl-10 pr-4 text-sm text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter category"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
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
            aria-label="Filter urgency"
            value={urgency}
            onChange={(e) => setUrgency(e.target.value)}
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-200"
          >
            <option value="all">All urgencies</option>
            <option value="critical">Critical</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>

          <select
            aria-label="Filter customer plan"
            value={plan}
            onChange={(e) => setPlan(e.target.value)}
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-200"
          >
            <option value="all">All customer plans</option>
            <option value="enterprise">Enterprise</option>
            <option value="pro">Pro</option>
            <option value="free">Free</option>
          </select>

          <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={hasErrors}
              onChange={(e) => setHasErrors(e.target.checked)}
            />
            Has runtime stack trace
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] text-slate-500">Try queries:</span>
          {SAMPLE_QUERIES.map((sq) => (
            <button
              key={sq}
              type="button"
              onClick={() => setQuery(sq)}
              className="rounded-full border border-slate-800 bg-slate-950 px-2.5 py-1 text-[11px] text-slate-300 hover:border-emerald-500/40 hover:text-emerald-300"
            >
              {sq}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-2.5">
        <div className="flex items-center justify-between text-xs text-slate-400 px-1">
          <span>
            {loading
              ? 'Running Hybrid RRF (ts_rank_cd + pgvector HNSW)...'
              : `${results.length} results (${
                  mode === 'hybrid_rrf'
                    ? 'ranked by Reciprocal Rank Fusion: FTS + pgvector'
                    : 'most recent'
                })`}
          </span>
        </div>

        {results.map((fb) => (
          <div
            key={fb.id}
            className="rounded-xl border border-slate-800/90 bg-slate-900/50 p-4 hover:border-slate-700 transition-colors"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <CategoryBadge category={fb.category} />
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
                  <span className="font-mono text-[11px] text-amber-300">{fb.appVersion}</span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
                {typeof fb.rrfScore === 'number' && (
                  <span className="rounded-md bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 font-semibold text-emerald-300">
                    RRF {fb.rrfScore.toFixed(4)}
                  </span>
                )}
                {typeof fb.ftsRank === 'number' && (
                  <span className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-300">
                    FTS #{fb.ftsRank}
                  </span>
                )}
                {typeof fb.vectorRank === 'number' && (
                  <span className="rounded bg-slate-800 px-1.5 py-0.5 text-sky-300">
                    Vec #{fb.vectorRank}
                  </span>
                )}
                {typeof fb.similarity === 'number' && (
                  <span className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-300">
                    {Math.round(fb.similarity * 100)}% cos
                  </span>
                )}
              </div>
            </div>

            <p className="text-sm text-slate-100">{fb.rawText}</p>
            {fb.clusterId && fb.clusterTitle && (
              <button
                type="button"
                onClick={() => onSelectCluster(fb.clusterId!)}
                className="mt-2.5 text-xs font-medium text-sky-400 hover:text-sky-300"
              >
                Cluster: {fb.clusterTitle} &rarr;
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
