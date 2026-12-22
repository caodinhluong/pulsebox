export function CategoryBadge({ category }: { category: string | null }) {
  const styles: Record<string, string> = {
    bug: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
    performance: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    feature: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
    ux: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
    pricing: 'bg-purple-500/15 text-purple-300 border-purple-500/30',
    praise: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  };
  const key = category || 'ux';
  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${
        styles[key] || 'bg-slate-800 text-slate-300 border-slate-700'
      }`}
    >
      {key}
    </span>
  );
}

export function UrgencyBadge({ urgency }: { urgency: string | null }) {
  const styles: Record<string, string> = {
    critical: 'bg-red-500/20 text-red-200 border-red-500/40',
    high: 'bg-orange-500/15 text-orange-300 border-orange-500/30',
    medium: 'bg-yellow-500/15 text-yellow-200 border-yellow-500/30',
    low: 'bg-slate-800 text-slate-400 border-slate-700',
  };
  const key = urgency || 'low';
  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium capitalize ${
        styles[key] || styles.low
      }`}
    >
      {key}
    </span>
  );
}

export function SentimentChip({ score }: { score: number | null }) {
  const val = score ?? 0;
  const color =
    val <= -0.35
      ? 'text-rose-400'
      : val >= 0.35
        ? 'text-emerald-400'
        : 'text-slate-300';
  return (
    <span className={`font-mono text-xs font-semibold ${color}`}>
      {val > 0 ? `+${val.toFixed(2)}` : val.toFixed(2)}
    </span>
  );
}

export function ImpactMeter({ score }: { score: number }) {
  const pct = Math.max(0, Math.min(100, Math.round(score)));
  const barColor =
    pct >= 75
      ? 'bg-rose-500'
      : pct >= 50
        ? 'bg-amber-400'
        : pct >= 30
          ? 'bg-sky-400'
          : 'bg-emerald-400';
  return (
    <div className="flex items-center gap-2.5 min-w-[110px]">
      <div className="h-1.5 flex-1 rounded-full bg-slate-800 overflow-hidden">
        <div className={`h-full rounded-full ${barColor}`} style={{ width: `${pct}%` }} />
      </div>
      <span className="font-mono text-xs font-semibold text-slate-100 w-8 text-right">
        {score.toFixed(0)}
      </span>
    </div>
  );
}
