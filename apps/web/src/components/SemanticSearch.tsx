import { useEffect, useState } from 'react';
import { Search, Sparkles } from 'lucide-react';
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
  const [results, setResults] = useState<FeedbackItem[]>([]);
  const [mode, setMode] = useState<'semantic' | 'chronological'>('chronological');
  const [loading, setLoading] = useState(false);

  const runSearch = async (q: string) => {
    setLoading(true);
    try {
      const res = await api.searchFeedbacks(projectId, q);
      setResults(res.feedbacks);
      setMode(res.mode);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const timer = setTimeout(() => {
      void runSearch(query);
    }, 220);
    return () => clearTimeout(timer);
  }, [projectId, query]);

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
          <Sparkles className="h-4 w-4 text-emerald-400" />
          pgvector Cosine Semantic Search
        </div>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-3 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by meaning, e.g. 'card payment fails after update' or 'giao dien toi'..."
            className="w-full rounded-xl border border-slate-700 bg-slate-950 py-2.5 pl-10 pr-4 text-sm text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
          />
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
              ? 'Querying pgvector HNSW index...'
              : `${results.length} results (${mode === 'semantic' ? 'ranked by 1 - cosine distance' : 'most recent'})`}
          </span>
        </div>
        {results.map((fb) => (
          <div
            key={fb.id}
            className="rounded-xl border border-slate-800/90 bg-slate-900/50 p-4 hover:border-slate-700 transition-colors"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <div className="flex items-center gap-2">
                <CategoryBadge category={fb.category} />
                <UrgencyBadge urgency={fb.urgency} />
                <SentimentChip score={fb.sentimentScore} />
                {fb.appVersion && (
                  <span className="font-mono text-[11px] text-amber-300">{fb.appVersion}</span>
                )}
              </div>
              {typeof fb.similarity === 'number' && (
                <span className="rounded-md bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 font-mono text-xs font-semibold text-emerald-300">
                  {Math.round(fb.similarity * 100)}% match
                </span>
              )}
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
