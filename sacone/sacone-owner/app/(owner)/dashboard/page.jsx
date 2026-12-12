'use client';

import { useEffect, useMemo, useState } from 'react';
import PageHeader, { Alert, LoadingState } from '../../../components/ui';
import { ErpBar, MODES, SOURCE_LABELS } from '../../../components/erp';
import { COLORS, ChartCard, CompareBars, Donut, KpiCard, Segmented, TrendChart, change, rupees } from '../../../components/charts';
import { TaxCard, useTaxPref } from '../../../components/tax';
import { books, fyStart, showDate, today } from '../../../lib/books';

const pad = (n) => String(n).padStart(2, '0');
const addDays = (iso, n) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const addMonths = (iso, n) => {
  const y = Number(iso.slice(0, 4)); const m = Number(iso.slice(5, 7)) - 1 + n; const d = Number(iso.slice(8, 10));
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(d, last))).toISOString().slice(0, 10);
};
const daysBetween = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

/** The quick periods: { from, to, by, prev: { from, to }, vs } — prev is the same stretch one period earlier. */
function rangeOf(kind, custom) {
  const t = today();
  const m = Number(t.slice(5, 7));
  if (kind === 'today') return { from: t, to: t, by: 'day', prev: { from: addDays(t, -1), to: addDays(t, -1) }, vs: 'vs yesterday' };
  if (kind === 'week') {
    const from = addDays(t, -((new Date(`${t}T00:00:00Z`).getUTCDay() + 6) % 7));
    return { from, to: t, by: 'day', prev: { from: addDays(from, -7), to: addDays(t, -7) }, vs: 'vs same days last week' };
  }
  if (kind === 'month') {
    const from = `${t.slice(0, 7)}-01`;
    return { from, to: t, by: 'day', prev: { from: addMonths(from, -1), to: addMonths(t, -1) }, vs: 'vs same days last month' };
  }
  if (kind === 'last30') return { from: addDays(t, -29), to: t, by: 'day', prev: { from: addDays(t, -59), to: addDays(t, -30) }, vs: 'vs the 30 days before' };
  if (kind === 'quarter') {
    const fy = fyStart(t);
    const q = Math.floor(((m + 8) % 12) / 3);
    const sm = ((q * 3 + 3) % 12) + 1;
    const from = `${sm >= 4 ? fy : fy + 1}-${pad(sm)}-01`;
    return { from, to: t, by: 'week', prev: { from: addMonths(from, -3), to: addMonths(t, -3) }, vs: 'vs same days last quarter' };
  }
  if (kind === 'fy') {
    const from = `${fyStart(t)}-04-01`;
    return { from, to: t, by: 'month', prev: { from: addMonths(from, -12), to: addMonths(t, -12) }, vs: 'vs same time last year' };
  }
  const len = custom.from && custom.to ? daysBetween(custom.from, custom.to) : 0;
  return {
    from: custom.from, to: custom.to, by: len <= 45 ? 'day' : len <= 120 ? 'week' : 'month',
    prev: custom.from ? { from: addDays(custom.from, -len - 1), to: addDays(custom.from, -1) } : null, vs: 'vs the period before',
  };
}

const PERIODS = [
  { value: 'today', label: 'Today' }, { value: 'week', label: 'This week' }, { value: 'month', label: 'This month' },
  { value: 'last30', label: 'Last 30 days' }, { value: 'quarter', label: 'This quarter' }, { value: 'fy', label: 'This year' },
  { value: 'custom', label: 'Custom' },
];

export default function DashboardPage() {
  const [kind, setKind] = useState('month');
  const [custom, setCustom] = useState(() => ({ from: `${today().slice(0, 7)}-01`, to: today() }));
  const [firmId, setFirmId] = useState('all');
  const [data, setData] = useState(null);
  const [prev, setPrev] = useState(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const tax = useTaxPref();
  const range = rangeOf(kind, custom);

  useEffect(() => {
    if (!range.from || !range.to || range.from > range.to) return;
    let gone = false;
    setError('');
    const q = { by: range.by, firmId };
    Promise.all([
      books.get('/report', { ...q, from: range.from, to: range.to }),
      range.prev ? books.get('/report', { ...q, from: range.prev.from, to: range.prev.to }).catch(() => null) : null,
    ]).then(([d, p]) => { if (!gone) { setData(d); setPrev(p); } })
      .catch((e) => { if (!gone) setError(e.message); });
    return () => { gone = true; };
  }, [range.from, range.to, range.by, range.prev?.from, range.prev?.to, firmId, tick]);

  const t = data?.total;
  const p = prev?.total;
  const chart = useMemo(() => (data?.rows || []).map((r) => ({
    label: range.by === 'day' ? showDate(r.key).slice(0, 6) : range.by === 'week' ? r.label.split(' – ')[0] : r.label,
    sales: r.netSales, gross: r.grossProfit, net: r.netProfit,
  })), [data, range.by]);

  const paidBy = t ? MODES.map((m) => ({ key: m.key, name: m.key === 'credit' ? 'On credit (to collect)' : m.label, value: t.flows[m.key].in, color: COLORS[m.key] })) : [];
  const inOut = t ? MODES.map((m) => ({ label: m.key === 'credit' ? 'Credit' : m.label, in: t.flows[m.key].in, out: t.flows[m.key].out })) : [];

  return (
    <div>
      <PageHeader title="Dashboard" description={range.from ? `${showDate(range.from)} – ${showDate(range.to)}` : ''} />
      <ErpBar status={data?.erp} firmId={firmId} onFirm={setFirmId} onRefreshed={() => setTick((n) => n + 1)} />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Segmented options={PERIODS} value={kind} onChange={setKind} />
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
            <KpiCard label="Sales (before GST)" value={t.netSales} delta={p && change(t.netSales, p.netSales)} deltaLabel={range.vs}
              hint={`${t.invoices} bill${t.invoices === 1 ? '' : 's'}`} dot={COLORS.sales} />
            <KpiCard label="Gross profit on sales" value={t.grossProfit} tone={t.grossProfit < 0 ? 'text-rose-600' : 'text-slate-900'}
              delta={p && change(t.grossProfit, p.grossProfit)} deltaLabel={range.vs} hint={`What the goods cost: ${rupees(t.cogs)}`} dot={COLORS.profit} />
            <KpiCard label="Profit before tax" value={t.profitBeforeTax} tone={t.profitBeforeTax < 0 ? 'text-rose-600' : 'text-slate-900'}
              delta={p && change(t.profitBeforeTax, p.profitBeforeTax)} deltaLabel={range.vs}
              hint={firmId === 'all' ? `After your income ${rupees(t.income)} and expenses ${rupees(t.expense)}` : 'Your own entries show under All firms'} dot={COLORS.net} />
            <KpiCard label="Profit after tax" value={t.profitAfterTax} tone={t.profitAfterTax < 0 ? 'text-rose-600' : 'text-emerald-600'}
              delta={p && change(t.profitAfterTax, p.profitAfterTax)} deltaLabel={range.vs}
              hint={data.tax ? `Tax ${rupees(t.tax)} · ${data.tax.mode === 'percent' ? `my rate ${data.tax.ratePercent}%` : data.tax.label}` : ''} dot={COLORS.profit} />
          </div>
          {t.noCostValue > 0 && (
            <Alert type="warning" message={`${rupees(t.noCostValue)} of these sales had no purchase cost (no purchase price or bill), so they count as zero profit.`} />
          )}

          <div className="mb-4 grid gap-4 lg:grid-cols-[3fr_2fr]">
            <ChartCard title="Sales and profit over time" value={t.netSales} delta={p && change(t.netSales, p.netSales)} deltaLabel={range.vs}
              hint="Sales before GST, and what was left after the cost of the goods">
              <TrendChart data={chart} series={[{ key: 'sales', name: 'Sales', color: COLORS.sales }, { key: 'gross', name: 'Gross profit', color: COLORS.profit }]} />
            </ChartCard>
            <ChartCard title="How customers paid" value={t.flows.cash.in + t.flows.upi.in + t.flows.bank.in}
              delta={p && change(t.flows.cash.in + t.flows.upi.in + t.flows.bank.in, p.flows.cash.in + p.flows.upi.in + p.flows.bank.in)} deltaLabel={range.vs}
              hint="Money received in cash, UPI and bank; credit is still to be collected">
              <Donut items={paidBy} centerLabel="Received + credit" />
            </ChartCard>
          </div>

          <div className="mb-4 grid gap-4 lg:grid-cols-2">
            <ChartCard title="Money in and out, by mode"
              value={(t.flows.cash.net + t.flows.upi.net + t.flows.bank.net)}
              valueTone={(t.flows.cash.net + t.flows.upi.net + t.flows.bank.net) < 0 ? 'text-rose-600' : 'text-slate-900'}
              hint="Net cash + UPI + bank: what came in less what went out">
              <CompareBars data={inOut} series={[{ key: 'in', name: 'Money in', color: COLORS.income }, { key: 'out', name: 'Money out', color: COLORS.expense }]} height={240} />
            </ChartCard>
            <TaxCard profit={t.profitBeforeTax} tax={tax} onChanged={() => setTick((n) => n + 1)} title="Tax on this period's profit" />
          </div>

          <div className="mb-4 grid gap-4 lg:grid-cols-2">
            <ChartCard title="Where the money came from and went">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-100 text-left text-xs text-slate-400">
                      <th className="py-2 font-medium">Source</th>
                      {MODES.map((m) => <th key={m.key} className="py-2 text-right font-medium">{m.key === 'credit' ? 'Credit' : m.label}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {data.sources.length === 0 && <tr><td colSpan={5} className="py-3 text-slate-500">No money moved in this period.</td></tr>}
                    {data.sources.map((s) => (
                      <tr key={`${s.source}|${s.direction}`} className="border-b border-slate-50">
                        <td className="py-2 pr-2">
                          <span className={`mr-1.5 inline-flex h-5 w-5 items-center justify-center rounded-full text-[11px] ${s.direction === 'in' ? 'bg-emerald-50 text-emerald-600' : 'bg-rose-50 text-rose-600'}`}>{s.direction === 'in' ? '↓' : '↑'}</span>
                          {SOURCE_LABELS[`${s.source}|${s.direction}`] || s.source}
                        </td>
                        {MODES.map((m) => <td key={m.key} className="py-2 text-right tabular-nums text-slate-700">{s[m.key] ? rupees(s[m.key]) : <span className="text-slate-300">—</span>}</td>)}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </ChartCard>
            {firmId === 'all' && data.perFirm.length > 1 ? (
              <ChartCard title="Each firm" hint="Sales and gross profit in this period">
                <CompareBars layout="vertical" data={data.perFirm.map((f) => ({ label: f.name.split(' ')[0], sales: f.netSales, gross: f.grossProfit }))}
                  series={[{ key: 'sales', name: 'Sales', color: COLORS.sales }, { key: 'gross', name: 'Gross profit', color: COLORS.profit }]} height={180} />
                <ul className="mt-3 space-y-1.5 text-sm">
                  {data.perFirm.map((f) => (
                    <li key={f.firmId} className="flex justify-between gap-3">
                      <span className="text-slate-600">{f.name} <span className="text-xs text-slate-400">· {f.invoices} bills</span></span>
                      <span className="tabular-nums">{rupees(f.netSales)} <span className={`ml-2 ${f.grossProfit < 0 ? 'text-rose-600' : 'text-emerald-600'}`}>{rupees(f.grossProfit)}</span></span>
                    </li>
                  ))}
                </ul>
              </ChartCard>
            ) : <div />}
          </div>
        </>
      )}
    </div>
  );
}
