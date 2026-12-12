'use client';

import { useCallback, useEffect, useState } from 'react';
import { Bar, BarChart, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import PageHeader, { Alert, LoadingState } from '../../../components/ui';
import { ErpBar, FlowTable, MODES, SOURCE_LABELS, Stat } from '../../../components/erp';
import { books, fyStart, inr, inrShort, showDate, today } from '../../../lib/books';

const pad = (n) => String(n).padStart(2, '0');
const addDays = (iso, n) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

/** The quick periods of the dashboard: { from, to, by } */
function rangeOf(kind, custom) {
  const t = today();
  const m = Number(t.slice(5, 7));
  if (kind === 'today') return { from: t, to: t, by: 'day' };
  if (kind === 'week') {
    const dow = (new Date(`${t}T00:00:00Z`).getUTCDay() + 6) % 7;
    return { from: addDays(t, -dow), to: t, by: 'day' };
  }
  if (kind === 'month') return { from: `${t.slice(0, 7)}-01`, to: t, by: 'day' };
  if (kind === 'last30') return { from: addDays(t, -29), to: t, by: 'day' };
  if (kind === 'quarter') {
    const fy = fyStart(t);
    const q = Math.floor(((m + 8) % 12) / 3);
    const sm = ((q * 3 + 3) % 12) + 1;
    return { from: `${sm >= 4 ? fy : fy + 1}-${pad(sm)}-01`, to: t, by: 'week' };
  }
  if (kind === 'fy') return { from: `${fyStart(t)}-04-01`, to: t, by: 'month' };
  const days = custom.from && custom.to ? (Date.parse(custom.to) - Date.parse(custom.from)) / 864e5 : 0;
  return { from: custom.from, to: custom.to, by: days <= 45 ? 'day' : days <= 120 ? 'week' : 'month' };
}

const PERIODS = [
  { value: 'today', label: 'Today' }, { value: 'week', label: 'This week' }, { value: 'month', label: 'This month' },
  { value: 'last30', label: 'Last 30 days' }, { value: 'quarter', label: 'This quarter' }, { value: 'fy', label: 'This financial year' },
  { value: 'custom', label: 'Custom dates' },
];

export default function DashboardPage() {
  const [kind, setKind] = useState('month');
  const [custom, setCustom] = useState(() => ({ from: `${today().slice(0, 7)}-01`, to: today() }));
  const [firmId, setFirmId] = useState('all');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const range = rangeOf(kind, custom);

  const load = useCallback(() => setTick((n) => n + 1), []);
  useEffect(() => {
    if (!range.from || !range.to || range.from > range.to) return;
    let gone = false;
    setError('');
    books.get('/report', { from: range.from, to: range.to, by: range.by, firmId })
      .then((d) => { if (!gone) setData(d); })
      .catch((e) => { if (!gone) setError(e.message); });
    return () => { gone = true; };
  }, [range.from, range.to, range.by, firmId, tick]);

  const t = data?.total;
  const chart = (data?.rows || []).map((r) => ({
    label: range.by === 'day' ? showDate(r.key).slice(0, 6) : r.label,
    netSales: r.netSales, grossProfit: r.grossProfit, netProfit: r.netProfit, expense: r.expense,
    ...Object.fromEntries(MODES.map((m) => [m.key, r.flows[m.key].in])),
  }));

  return (
    <div>
      <PageHeader title="Dashboard" description={`Sales, profit and money flows · ${range.from ? `${showDate(range.from)} – ${showDate(range.to)}` : ''}`} />
      <ErpBar status={data?.erp} firmId={firmId} onFirm={setFirmId} onRefreshed={load} />

      <div className="mb-4 flex flex-wrap items-end gap-2">
        {PERIODS.map((p) => (
          <button key={p.value} type="button" onClick={() => setKind(p.value)}
            className={`rounded-full px-3 py-1.5 text-sm font-medium ring-1 transition ${kind === p.value ? 'bg-slate-900 text-white ring-slate-900' : 'bg-white text-slate-600 ring-slate-200 hover:bg-slate-100'}`}>
            {p.label}
          </button>
        ))}
        {kind === 'custom' && (
          <div className="flex items-center gap-2">
            <input aria-label="From" type="date" className="input-field w-auto" value={custom.from} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} />
            <span className="text-slate-400">–</span>
            <input aria-label="To" type="date" className="input-field w-auto" value={custom.to} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} />
          </div>
        )}
      </div>

      <Alert message={error} />
      {!data && !error && <LoadingState />}

      {t && (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Sales (before GST)" value={t.netSales} sub={`${t.invoices} bill${t.invoices === 1 ? '' : 's'}${t.returnSales ? ` · returns ${inr(t.returnSales)}` : ''}`} />
            <Stat label="GST collected" value={t.gst - t.returnGst} tone="text-slate-700" sub={`Bills with GST ${inr(t.salesTotal - t.returnTotal)}`} />
            <Stat label="Gross profit" value={t.grossProfit} signed tone={t.grossProfit < 0 ? 'text-rose-700' : 'text-emerald-700'}
              sub={`Cost of goods ${inr(t.cogs)}`} />
            <Stat label={t.netProfit < 0 ? 'Net loss' : 'Net profit'} value={t.netProfit} signed tone={t.netProfit < 0 ? 'text-rose-700' : 'text-slate-900'}
              sub={firmId === 'all' ? `+ income ${inr(t.income)} − expenses ${inr(t.expense)}` : 'Your own entries are in All firms'} />
          </div>
          {t.noCostValue > 0 && (
            <Alert type="warning" message={`${inr(t.noCostValue)} of these sales had no purchase cost (no purchase price or bill). They are counted at zero profit: cost = sale value.`} />
          )}

          <div className="mb-4 grid gap-4 lg:grid-cols-[3fr_2fr]">
            <div className="card">
              <h3 className="mb-3 text-sm font-semibold text-slate-700">Sales and profit</h3>
              <div className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart data={chart} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} tickLine={false} axisLine={false} minTickGap={8} />
                    <YAxis tickFormatter={inrShort} tick={{ fontSize: 12, fill: '#64748b' }} tickLine={false} axisLine={false} width={56} />
                    <Tooltip formatter={(v) => inr(v)} />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Bar dataKey="netSales" name="Sales" fill="#6366f1" radius={[4, 4, 0, 0]} />
                    <Line dataKey="grossProfit" name="Gross profit" stroke="#059669" strokeWidth={2} dot={false} />
                    <Line dataKey="netProfit" name="Net profit" stroke="#0f172a" strokeWidth={2} dot={false} />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </div>
            <div className="card">
              <h3 className="mb-1 text-sm font-semibold text-slate-700">Money flows by mode</h3>
              <p className="mb-2 text-xs text-slate-500">Credit: sold on credit (in) and dues cleared or credit notes (out).</p>
              <FlowTable flows={t.flows} />
              {t.creditSales > 0 && <p className="mt-2 text-xs text-slate-500">Still due on these bills when made: {inr(t.creditSales)}</p>}
            </div>
          </div>

          <div className="mb-4 grid gap-4 lg:grid-cols-2">
            <div className="card">
              <h3 className="mb-3 text-sm font-semibold text-slate-700">Money in by mode</h3>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chart} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} tickLine={false} axisLine={false} minTickGap={8} />
                    <YAxis tickFormatter={inrShort} tick={{ fontSize: 12, fill: '#64748b' }} tickLine={false} axisLine={false} width={56} />
                    <Tooltip formatter={(v) => inr(v)} />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    {MODES.map((m) => <Bar key={m.key} dataKey={m.key} name={m.label} stackId="in" fill={m.color} />)}
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
            <div className="card">
              <h3 className="mb-2 text-sm font-semibold text-slate-700">Where the money came from and went</h3>
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-xs uppercase text-slate-500">
                    <th className="py-2 font-medium">Source</th>
                    {MODES.map((m) => <th key={m.key} className="py-2 text-right font-medium">{m.key === 'credit' ? 'Credit' : m.label}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {data.sources.length === 0 && <tr><td colSpan={5} className="py-3 text-slate-500">No money moved in this period.</td></tr>}
                  {data.sources.map((s) => (
                    <tr key={`${s.source}|${s.direction}`} className="border-b border-slate-100">
                      <td className="py-2"><span className={s.direction === 'in' ? 'text-emerald-700' : 'text-rose-700'}>{s.direction === 'in' ? '↓' : '↑'}</span> {SOURCE_LABELS[`${s.source}|${s.direction}`] || s.source}</td>
                      {MODES.map((m) => <td key={m.key} className="py-2 text-right tabular-nums">{s[m.key] ? inr(s[m.key]) : '—'}</td>)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {firmId === 'all' && data.perFirm.length > 1 && (
            <div className="card">
              <h3 className="mb-2 text-sm font-semibold text-slate-700">By firm</h3>
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-xs uppercase text-slate-500">
                    <th className="py-2 font-medium">Firm</th><th className="py-2 text-right font-medium">Bills</th>
                    <th className="py-2 text-right font-medium">Sales</th><th className="py-2 text-right font-medium">GST</th>
                    <th className="py-2 text-right font-medium">Cost of goods</th><th className="py-2 text-right font-medium">Gross profit</th>
                  </tr>
                </thead>
                <tbody>
                  {data.perFirm.map((f) => (
                    <tr key={f.firmId} className="border-b border-slate-100">
                      <td className="py-2">{f.name}</td>
                      <td className="py-2 text-right tabular-nums">{f.invoices}</td>
                      <td className="py-2 text-right tabular-nums">{inr(f.netSales)}</td>
                      <td className="py-2 text-right tabular-nums">{inr(f.gst)}</td>
                      <td className="py-2 text-right tabular-nums">{inr(f.cogs)}</td>
                      <td className={`py-2 text-right font-medium tabular-nums ${f.grossProfit < 0 ? 'text-rose-700' : ''}`}>{inr(f.grossProfit)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
