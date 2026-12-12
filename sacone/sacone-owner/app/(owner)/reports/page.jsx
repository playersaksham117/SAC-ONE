'use client';

import { useEffect, useMemo, useState } from 'react';
import PageHeader, { Alert, LoadingState } from '../../../components/ui';
import { ErpBar, MODES, downloadCsv } from '../../../components/erp';
import { COLORS, ChartCard, CompareBars, Donut, KpiCard, Segmented, TrendChart, change, rupees } from '../../../components/charts';
import { TaxChooser, TaxFlow, useTaxPref } from '../../../components/tax';
import { books, fyLabel, fyStart, today } from '../../../lib/books';

const BYS = [
  { value: 'week', label: 'Weekly' },
  { value: 'month', label: 'Monthly' },
  { value: 'quarter', label: 'Quarterly' },
  { value: 'year', label: 'Yearly' },
];
const VIEWS = [{ value: 'profit', label: 'Profit' }, { value: 'flows', label: 'Money flows' }];

/** Weekly, monthly, quarterly (Q1 = Apr–Jun) and yearly (April–March) reports. */
export default function ReportsPage() {
  const thisFy = fyStart(today());
  const [by, setBy] = useState('month');
  const [fy, setFy] = useState(thisFy);
  const [years, setYears] = useState(3);
  const [firmId, setFirmId] = useState('all');
  const [view, setView] = useState('profit');
  const [data, setData] = useState(null);
  const [prev, setPrev] = useState(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const tax = useTaxPref();

  const range = useMemo(() => (by === 'year'
    ? { from: `${thisFy - years + 1}-04-01`, to: `${thisFy + 1}-03-31` }
    : { from: `${fy}-04-01`, to: `${fy + 1}-03-31` }), [by, fy, years, thisFy]);

  useEffect(() => {
    let gone = false;
    setError('');
    const asks = [books.get('/report', { ...range, by, firmId })];
    // the year before, to compare with (the yearly report compares its last two years itself)
    if (by !== 'year') asks.push(books.get('/report', { from: `${fy - 1}-04-01`, to: `${fy}-03-31`, by: 'year', firmId }).catch(() => null));
    Promise.all(asks).then(([d, p]) => { if (!gone) { setData(d); setPrev(p || null); } })
      .catch((e) => { if (!gone) setError(e.message); });
    return () => { gone = true; };
  }, [range, by, fy, firmId, tick, tax.pref?.mode, tax.pref?.percent]);

  const rows = data?.rows || [];
  const t = data?.total;
  // compare: this year against last year (yearly: the last two rows)
  const cmp = by === 'year' ? { now: rows[rows.length - 1], before: rows[rows.length - 2] } : { now: t, before: prev?.total };
  const vs = by === 'year' ? 'vs the year before' : `vs ${fyLabel(fy - 1)}`;
  const fyOptions = [];
  for (let y = thisFy; y >= thisFy - 5; y -= 1) fyOptions.push(y);
  const short = (l) => (by === 'week' ? l.split(' – ')[0] : by === 'quarter' ? l.split(' ')[0] : l);
  const chart = rows.map((r) => ({
    label: short(r.label), sales: r.netSales, gross: r.grossProfit, after: r.profitAfterTax, tax: r.tax, expense: r.expense,
    ...Object.fromEntries(MODES.map((m) => [m.key, r.flows[m.key].in])),
  }));
  const taxLabel = data?.tax ? (data.tax.mode === 'percent' ? `${data.tax.ratePercent}%` : `${data.tax.label}, ${data.tax.ratePercent}% effective`) : '';

  const exportCsv = () => {
    const head = ['Period', 'From', 'To', 'Bills', 'Sales before GST', 'Returns', 'Net sales', 'GST', 'Cost of goods', 'Sales with no cost', 'Gross profit',
      'Other income', 'Expenses', 'Profit before tax', 'Tax', 'Profit after tax', 'Purchases', ...MODES.flatMap((m) => [`${m.label} in`, `${m.label} out`])];
    const line = (r) => [r.label, r.from, r.to, r.invoices, r.sales, r.returnSales, r.netSales, round(r.gst - r.returnGst), r.cogs, r.noCostValue, r.grossProfit,
      r.income, r.expense, r.profitBeforeTax, r.tax, r.profitAfterTax, r.purchases, ...MODES.flatMap((m) => [r.flows[m.key].in, r.flows[m.key].out])];
    downloadCsv([head, ...rows.map(line), line(t)], `owner-report-${by}-${range.from}-${range.to}.csv`);
  };

  return (
    <div>
      <PageHeader
        title="Reports"
        description="Sales, profit, tax and money flows by week, month, quarter or financial year"
        actions={t && <button type="button" className="btn-secondary" onClick={exportCsv}>⬇ CSV</button>}
      />
      <ErpBar status={data?.erp} firmId={firmId} onFirm={setFirmId} onRefreshed={() => setTick((n) => n + 1)} />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Segmented options={BYS} value={by} onChange={setBy} />
        {by !== 'year' ? (
          <select aria-label="Financial year" className="input-field w-auto" value={fy} onChange={(e) => setFy(Number(e.target.value))}>
            {fyOptions.map((y) => <option key={y} value={y}>{fyLabel(y)}</option>)}
          </select>
        ) : (
          <select aria-label="Years" className="input-field w-auto" value={years} onChange={(e) => setYears(Number(e.target.value))}>
            {[1, 2, 3, 5].map((n) => <option key={n} value={n}>Last {n} year{n === 1 ? '' : 's'}</option>)}
          </select>
        )}
        <Segmented options={VIEWS} value={view} onChange={setView} className="sm:ml-auto" />
      </div>

      <Alert message={error} />
      {!data && !error && <LoadingState />}

      {t && cmp.now && (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <KpiCard label={by === 'year' ? `Sales, ${cmp.now.label}` : 'Sales (before GST)'} value={cmp.now.netSales} dot={COLORS.sales}
              delta={cmp.before ? change(cmp.now.netSales, cmp.before.netSales) : null} deltaLabel={vs} />
            <KpiCard label="Profit before tax" value={cmp.now.profitBeforeTax} dot={COLORS.net} tone={cmp.now.profitBeforeTax < 0 ? 'text-rose-600' : 'text-slate-900'}
              delta={cmp.before ? change(cmp.now.profitBeforeTax, cmp.before.profitBeforeTax) : null} deltaLabel={vs} />
            <KpiCard label={`Tax (${taxLabel})`} value={cmp.now.tax} dot={COLORS.credit} tone="text-amber-600"
              delta={cmp.before ? change(cmp.now.tax, cmp.before.tax) : null} deltaLabel={vs} goodWhen="down" />
            <KpiCard label="Profit after tax" value={cmp.now.profitAfterTax} dot={COLORS.profit} tone={cmp.now.profitAfterTax < 0 ? 'text-rose-600' : 'text-emerald-600'}
              delta={cmp.before ? change(cmp.now.profitAfterTax, cmp.before.profitAfterTax) : null} deltaLabel={vs} />
          </div>

          {view === 'profit' ? (
            <div className="mb-4 grid gap-4 lg:grid-cols-2">
              <ChartCard title="Sales and gross profit" value={t.netSales} hint={`Each ${by === 'year' ? 'year' : by} · before GST`}>
                <CompareBars data={chart} series={[{ key: 'sales', name: 'Sales', color: COLORS.sales }, { key: 'gross', name: 'Gross profit', color: COLORS.profit }]} />
              </ChartCard>
              <ChartCard title="What you keep after tax" value={t.profitAfterTax} valueTone={t.profitAfterTax < 0 ? 'text-rose-600' : 'text-emerald-600'}
                hint={`Profit after tax, with the tax (${taxLabel}) on top`}>
                <CompareBars stacked data={chart} series={[{ key: 'after', name: 'Profit after tax', color: COLORS.profit }, { key: 'tax', name: 'Tax', color: COLORS.credit }]} />
              </ChartCard>
            </div>
          ) : (
            <div className="mb-4 grid gap-4 lg:grid-cols-[3fr_2fr]">
              <ChartCard title="Money in by mode" value={MODES.reduce((s, m) => s + t.flows[m.key].in, 0)} hint="Cash, UPI and bank received, and sales on credit">
                <CompareBars stacked data={chart} series={MODES.map((m) => ({ key: m.key, name: m.key === 'credit' ? 'Credit' : m.label, color: COLORS[m.key] }))} />
              </ChartCard>
              <ChartCard title="Split by mode" hint="Share of everything that came in">
                <Donut items={MODES.map((m) => ({ key: m.key, name: m.key === 'credit' ? 'On credit' : m.label, value: t.flows[m.key].in, color: COLORS[m.key] }))} centerLabel="Money in" />
              </ChartCard>
            </div>
          )}

          {view === 'profit' && by !== 'year' && rows.length > 2 && (
            <ChartCard className="mb-4" title="Trend" hint="Sales against profit after tax">
              <TrendChart data={chart} height={220} series={[{ key: 'sales', name: 'Sales', color: COLORS.sales }, { key: 'after', name: 'Profit after tax', color: COLORS.profit }]} />
            </ChartCard>
          )}

          <ChartCard className="mb-4" title={`Tax for ${by === 'year' ? 'these years' : fyLabel(fy)}`}>
            <TaxFlow profit={t.profitBeforeTax} taxAmount={t.tax} label={taxLabel}
              note={data.tax?.effective ? 'With a slab set, the whole period is taxed by the slabs, and each row carries the same effective rate.' : null} />
            <div className="mt-4"><TaxChooser tax={tax} /></div>
          </ChartCard>

          <div className="overflow-x-auto rounded-2xl border border-slate-200/80 bg-white shadow-sm">
            {view === 'profit' ? (
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-right text-xs text-slate-400">
                    <th className="px-3 py-2.5 text-left font-medium">Period</th><th className="px-3 py-2.5 font-medium">Bills</th>
                    <th className="px-3 py-2.5 font-medium">Sales</th><th className="px-3 py-2.5 font-medium">Goods cost</th>
                    <th className="px-3 py-2.5 font-medium">Gross profit</th><th className="px-3 py-2.5 font-medium">Income</th>
                    <th className="px-3 py-2.5 font-medium">Expenses</th><th className="px-3 py-2.5 font-medium">Before tax</th>
                    <th className="px-3 py-2.5 font-medium">Tax</th><th className="px-3 py-2.5 font-medium">After tax</th>
                  </tr>
                </thead>
                <tbody>
                  {[...rows, t].map((r) => (
                    <tr key={r.key} className={`border-b border-slate-50 text-right tabular-nums ${r.key === 'total' ? 'bg-slate-50 font-semibold' : ''}`}>
                      <td className="whitespace-nowrap px-3 py-2 text-left">{r.label}</td>
                      <td className="px-3 py-2 text-slate-500">{r.invoices || '—'}</td>
                      <td className="px-3 py-2">{rupees(r.netSales)}</td>
                      <td className="px-3 py-2 text-slate-500" title={r.noCostValue ? `${rupees(r.noCostValue)} of sales had no cost (zero profit)` : undefined}>
                        {rupees(r.cogs)}{r.noCostValue > 0 && <span className="ml-0.5 text-amber-500">*</span>}
                      </td>
                      <td className={`px-3 py-2 ${r.grossProfit < 0 ? 'text-rose-600' : 'text-emerald-600'}`}>{rupees(r.grossProfit)}</td>
                      <td className="px-3 py-2 text-slate-500">{rupees(r.income)}</td>
                      <td className="px-3 py-2 text-slate-500">{rupees(r.expense)}</td>
                      <td className={`px-3 py-2 ${r.profitBeforeTax < 0 ? 'text-rose-600' : ''}`}>{rupees(r.profitBeforeTax)}</td>
                      <td className="px-3 py-2 text-amber-600">{r.tax ? rupees(r.tax) : '—'}</td>
                      <td className={`px-3 py-2 font-medium ${r.profitAfterTax < 0 ? 'text-rose-600' : 'text-emerald-700'}`}>{rupees(r.profitAfterTax)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-right text-xs text-slate-400">
                    <th className="px-3 py-2.5 text-left font-medium" rowSpan={2}>Period</th>
                    {MODES.map((m) => <th key={m.key} colSpan={3} className="px-3 pt-2.5 text-center font-medium" style={{ color: COLORS[m.key] }}>{m.label}</th>)}
                  </tr>
                  <tr className="border-b border-slate-100 text-right text-[11px] text-slate-400">
                    {MODES.flatMap((m) => ['In', 'Out', 'Net'].map((h) => <th key={`${m.key}${h}`} className="px-3 pb-2 font-medium">{h}</th>))}
                  </tr>
                </thead>
                <tbody>
                  {[...rows, t].map((r) => (
                    <tr key={r.key} className={`border-b border-slate-50 text-right tabular-nums ${r.key === 'total' ? 'bg-slate-50 font-semibold' : ''}`}>
                      <td className="whitespace-nowrap px-3 py-2 text-left">{r.label}</td>
                      {MODES.flatMap((m) => [
                        <td key={`${m.key}i`} className="px-3 py-2 text-emerald-600">{rupees(r.flows[m.key].in)}</td>,
                        <td key={`${m.key}o`} className="px-3 py-2 text-rose-500">{rupees(r.flows[m.key].out)}</td>,
                        <td key={`${m.key}n`} className="px-3 py-2 font-medium">{rupees(r.flows[m.key].net)}</td>,
                      ])}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          {view === 'profit' && t.noCostValue > 0 && (
            <p className="mt-2 text-xs text-slate-500"><span className="text-amber-500">*</span> {rupees(t.noCostValue)} of sales had no purchase cost and count as zero profit (cost = sale value).</p>
          )}
          {firmId !== 'all' && <p className="mt-2 text-xs text-slate-500">Your own income and expense entries are not per firm: they show under All firms.</p>}
        </>
      )}
    </div>
  );
}

function round(n) { return Math.round(n * 100) / 100; }
