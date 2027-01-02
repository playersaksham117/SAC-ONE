'use client';

import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart,
  ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';

/**
 * The Owner app's chart kit: soft colours, rounded bars, light gridlines, ₹ in the Indian style
 * (₹1,23,456 in tooltips, ₹1.2 L on axes), a big number with % change above each chart.
 */

export const COLORS = {
  sales: '#6366f1', // indigo
  profit: '#10b981', // emerald
  net: '#0f172a',
  expense: '#fb7185', // rose
  income: '#34d399',
  purchases: '#94a3b8',
  cash: '#10b981',
  upi: '#8b5cf6',
  bank: '#3b82f6',
  credit: '#f59e0b',
};

const whole = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
/** ₹1,23,456 (negative: −₹1,23,456) */
export const rupees = (n) => {
  const v = Math.round(Number(n) || 0);
  return `${v < 0 ? '−' : ''}₹${whole.format(Math.abs(v))}`;
};
/** ₹1.2 L, ₹3.4 Cr, ₹45k: for axes and small labels */
export function rupeesShort(n) {
  const v = Number(n) || 0;
  const a = Math.abs(v);
  const s = v < 0 ? '−' : '';
  const trim = (x) => x.toFixed(1).replace(/\.0$/, '');
  if (a >= 1e7) return `${s}₹${trim(a / 1e7)} Cr`;
  if (a >= 1e5) return `${s}₹${trim(a / 1e5)} L`;
  if (a >= 1e3) return `${s}₹${trim(a / 1e3)}k`;
  return `${s}₹${whole.format(a)}`;
}

/** % change from `before` to `now`, or null when there is nothing to compare with. */
export function change(now, before) {
  const a = Number(now) || 0; const b = Number(before) || 0;
  if (!b) return null;
  return ((a - b) / Math.abs(b)) * 100;
}

/** "▲ 12% vs last month", green when the change is good. */
export function ChangeBadge({ value, label = 'vs last period', goodWhen = 'up' }) {
  if (value == null || !Number.isFinite(value)) return <span className="text-xs text-slate-400">No earlier figures to compare</span>;
  const up = value >= 0;
  const good = goodWhen === 'up' ? up : !up;
  const flat = Math.abs(value) < 0.5;
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
      <span className={`inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${
        flat ? 'bg-slate-100 text-slate-600' : good ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
      }`}>
        {flat ? '•' : up ? '▲' : '▼'} {Math.abs(value) >= 1000 ? '>999' : Math.abs(value).toFixed(Math.abs(value) < 10 ? 1 : 0)}%
      </span>
      <span className="text-[11px] leading-tight text-slate-400">{label}</span>
    </span>
  );
}

/** A card with a plain-language title, a big number with its change, and the chart under it. */
export function ChartCard({ title, hint, value, valueTone = 'text-slate-900', delta, deltaLabel, goodWhen, right, children, className = '' }) {
  return (
    <section className={`rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm sm:p-5 ${className}`}>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-sm font-medium text-slate-500">{title}</h3>
          {value !== undefined && <div className={`mt-0.5 text-2xl font-semibold tracking-tight tabular-nums sm:text-3xl ${valueTone}`}>{typeof value === 'number' ? rupees(value) : value}</div>}
          {delta !== undefined && <div className="mt-1"><ChangeBadge value={delta} label={deltaLabel} goodWhen={goodWhen} /></div>}
          {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}

/** Small stat tile: label, big number, % change. */
export function KpiCard({ label, value, delta, deltaLabel, goodWhen, hint, tone = 'text-slate-900', dot }) {
  return (
    <div className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm">
      <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
        {dot && <span className="h-2 w-2 rounded-full" style={{ background: dot }} />}{label}
      </div>
      <div className={`mt-1 text-xl font-semibold tracking-tight tabular-nums sm:text-2xl ${tone}`}>{typeof value === 'number' ? rupees(value) : value}</div>
      {delta !== undefined && <div className="mt-1.5"><ChangeBadge value={delta} label={deltaLabel} goodWhen={goodWhen} /></div>}
      {hint && <div className="mt-1 text-xs text-slate-500">{hint}</div>}
    </div>
  );
}

function SoftTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-xl border border-slate-200 bg-white/95 px-3 py-2 text-xs shadow-lg backdrop-blur">
      {label && <div className="mb-1 font-medium text-slate-700">{label}</div>}
      {payload.filter((p) => p.value !== undefined && p.value !== null).map((p) => (
        <div key={p.dataKey} className="flex items-center justify-between gap-4">
          <span className="flex items-center gap-1.5 text-slate-500"><span className="h-2 w-2 rounded-full" style={{ background: p.color || p.payload?.fill }} />{p.name}</span>
          <span className="font-medium tabular-nums text-slate-900">{rupees(p.value)}</span>
        </div>
      ))}
    </div>
  );
}

const axis = { tick: { fontSize: 11, fill: '#94a3b8' }, tickLine: false, axisLine: false };
const grid = <CartesianGrid strokeDasharray="4 4" stroke="#f1f5f9" vertical={false} />;
const legend = <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12, color: '#64748b', paddingTop: 4 }} />;

/** A trend over time: soft filled areas (series: [{ key, name, color }]). */
export function TrendChart({ data, series, x = 'label', height = 260, lines = [] }) {
  return (
    <div style={{ height }} className="w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 6, right: 6, left: 0, bottom: 0 }}>
          <defs>
            {series.map((s) => (
              <linearGradient key={s.key} id={`g-${s.key}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={s.color} stopOpacity={0.28} />
                <stop offset="100%" stopColor={s.color} stopOpacity={0.02} />
              </linearGradient>
            ))}
          </defs>
          {grid}
          <XAxis dataKey={x} {...axis} minTickGap={16} />
          <YAxis tickFormatter={rupeesShort} {...axis} width={58} />
          <Tooltip content={<SoftTooltip />} cursor={{ stroke: '#cbd5e1', strokeDasharray: '3 3' }} />
          {(series.length + lines.length) > 1 && legend}
          {series.map((s) => (
            <Area key={s.key} type="monotone" dataKey={s.key} name={s.name} stroke={s.color} strokeWidth={2.2} fill={`url(#g-${s.key})`} dot={false} activeDot={{ r: 4, strokeWidth: 0 }} />
          ))}
          {lines.map((s) => (
            <Area key={s.key} type="monotone" dataKey={s.key} name={s.name} stroke={s.color} strokeWidth={2} strokeDasharray="5 4" fill="none" dot={false} activeDot={{ r: 4, strokeWidth: 0 }} />
          ))}
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Side-by-side (or stacked) rounded bars to compare amounts (series: [{ key, name, color }]). */
export function CompareBars({ data, series, x = 'label', height = 260, stacked = false, layout = 'horizontal' }) {
  const vertical = layout === 'vertical';
  return (
    <div style={{ height }} className="w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} layout={layout} margin={{ top: 6, right: 6, left: 0, bottom: 0 }} barGap={4} barCategoryGap={vertical ? '28%' : '22%'}>
          {vertical ? <CartesianGrid strokeDasharray="4 4" stroke="#f1f5f9" horizontal={false} /> : grid}
          {vertical ? (
            <>
              <XAxis type="number" tickFormatter={rupeesShort} {...axis} />
              <YAxis type="category" dataKey={x} {...axis} width={110} tick={{ fontSize: 12, fill: '#475569' }} />
            </>
          ) : (
            <>
              <XAxis dataKey={x} {...axis} minTickGap={12} />
              <YAxis tickFormatter={rupeesShort} {...axis} width={58} />
            </>
          )}
          <Tooltip content={<SoftTooltip />} cursor={{ fill: '#f8fafc' }} />
          {series.length > 1 && legend}
          {series.map((s, i) => (
            <Bar key={s.key} dataKey={s.key} name={s.name} fill={s.color} stackId={stacked ? 'a' : undefined} maxBarSize={vertical ? 22 : 36}
              radius={stacked ? (i === series.length - 1 ? (vertical ? [0, 6, 6, 0] : [6, 6, 0, 0]) : 0) : (vertical ? [0, 6, 6, 0] : [6, 6, 0, 0])} />
          ))}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** A simple line, e.g. profit over time. */
export function LineTrend({ data, series, x = 'label', height = 220 }) {
  return (
    <div style={{ height }} className="w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 6, right: 6, left: 0, bottom: 0 }}>
          {grid}
          <XAxis dataKey={x} {...axis} minTickGap={16} />
          <YAxis tickFormatter={rupeesShort} {...axis} width={58} />
          <Tooltip content={<SoftTooltip />} />
          {series.length > 1 && legend}
          {series.map((s) => <Line key={s.key} type="monotone" dataKey={s.key} name={s.name} stroke={s.color} strokeWidth={2.4} dot={false} activeDot={{ r: 4 }} />)}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

/** A donut of parts of a whole (items: [{ key, name, value, color }]) with the total in the middle and a legend with shares. */
export function Donut({ items, centerLabel = 'Total', height = 200 }) {
  const shown = items.filter((i) => i.value > 0);
  const total = shown.reduce((s, i) => s + i.value, 0);
  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-center">
      <div className="relative shrink-0" style={{ height, width: height }}>
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={shown.length ? shown : [{ key: 'none', name: 'Nothing yet', value: 1, color: '#e2e8f0' }]} dataKey="value" nameKey="name"
              innerRadius="68%" outerRadius="96%" paddingAngle={shown.length > 1 ? 2 : 0} cornerRadius={6} stroke="none" isAnimationActive>
              {(shown.length ? shown : [{ key: 'none', color: '#e2e8f0' }]).map((i) => <Cell key={i.key} fill={i.color} />)}
            </Pie>
            {shown.length > 0 && <Tooltip content={<SoftTooltip />} />}
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-[11px] text-slate-500">{centerLabel}</span>
          <span className="text-base font-semibold tabular-nums text-slate-900">{rupeesShort(total)}</span>
        </div>
      </div>
      <ul className="w-full space-y-2 text-sm">
        {items.map((i) => (
          <li key={i.key} className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-2 text-slate-600"><span className="h-2.5 w-2.5 rounded-full" style={{ background: i.color }} />{i.name}</span>
            <span className="flex items-baseline gap-2">
              <span className="font-medium tabular-nums text-slate-900">{rupees(i.value)}</span>
              <span className="w-10 text-right text-xs text-slate-400">{total ? `${Math.round((Math.max(i.value, 0) / total) * 100)}%` : '—'}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Segmented control (period / view pickers) that scrolls sideways on a phone. */
export function Segmented({ options, value, onChange, className = '' }) {
  return (
    <div className={`scrollbar-none -mx-1 flex gap-1 overflow-x-auto px-1 ${className}`}>
      <div className="flex shrink-0 gap-1 rounded-xl bg-slate-100 p-1">
        {options.map((o) => (
          <button key={o.value} type="button" onClick={() => onChange(o.value)}
            className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium transition ${value === o.value ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}>
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}
