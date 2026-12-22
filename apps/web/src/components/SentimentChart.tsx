import {
  ResponsiveContainer,
  ComposedChart,
  Bar,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
} from 'recharts';
import type { AnalyticsResponse } from '../lib/api.js';

interface Props {
  timeline: AnalyticsResponse['timeline'];
  releases: AnalyticsResponse['releases'];
}

export function SentimentChart({ timeline, releases }: Props) {
  const dateSet = new Set(timeline.map((t) => t.date));
  const visibleReleases = releases.filter((r) => r.date && dateSet.has(r.date));

  return (
    <div className="rounded-xl border border-slate-800/90 bg-slate-900/60 p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-slate-100">
            14-Day Feedback Velocity &amp; Sentiment vs Releases
          </h3>
          <p className="text-xs text-slate-400">
            Vertical markers highlight deployment dates to correlate post-release bug spikes
          </p>
        </div>
        <div className="flex items-center gap-4 text-[11px] text-slate-400">
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-sky-500/70" /> All Feedback
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-rose-500/80" /> Bugs
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-0.5 w-3 bg-emerald-400" /> Avg Sentiment
          </span>
        </div>
      </div>

      <div className="h-64 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={timeline} margin={{ top: 14, right: 12, left: -16, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
            <XAxis
              dataKey="date"
              tick={{ fill: '#94a3b8', fontSize: 11 }}
              tickFormatter={(d: string) => d.slice(5)}
              axisLine={{ stroke: '#334155' }}
            />
            <YAxis
              yAxisId="left"
              allowDecimals={false}
              tick={{ fill: '#94a3b8', fontSize: 11 }}
              axisLine={false}
            />
            <YAxis
              yAxisId="right"
              orientation="right"
              domain={[-1, 1]}
              tick={{ fill: '#6ee7b7', fontSize: 11 }}
              axisLine={false}
            />
            <Tooltip
              contentStyle={{
                backgroundColor: '#0f172a',
                border: '1px solid #334155',
                borderRadius: '10px',
                fontSize: '12px',
              }}
            />
            <Bar
              yAxisId="left"
              dataKey="count"
              name="Total"
              fill="#38bdf8"
              fillOpacity={0.35}
              radius={[4, 4, 0, 0]}
              barSize={18}
            />
            <Bar
              yAxisId="left"
              dataKey="bugCount"
              name="Bugs"
              fill="#f43f5e"
              fillOpacity={0.85}
              radius={[4, 4, 0, 0]}
              barSize={10}
            />
            <Line
              yAxisId="right"
              type="monotone"
              dataKey="avgSentiment"
              name="Sentiment (-1..1)"
              stroke="#34d399"
              strokeWidth={2}
              dot={{ r: 3, fill: '#34d399' }}
            />
            {visibleReleases.map((rel) => (
              <ReferenceLine
                key={rel.id}
                x={rel.date}
                yAxisId="left"
                stroke="#f59e0b"
                strokeDasharray="4 4"
                label={{
                  value: rel.version,
                  position: 'top',
                  fill: '#fbbf24',
                  fontSize: 11,
                  fontWeight: 600,
                }}
              />
            ))}
          </ComposedChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
