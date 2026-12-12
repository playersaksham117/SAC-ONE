'use client';

import { useEffect, useMemo, useState } from 'react';
import { Bar, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import PageHeader, { Alert, LoadingState } from '../../../components/ui';
import { ErpBar, MODES, downloadCsv } from '../../../components/erp';
import { books, fyLabel, fyStart, inr, inrShort, today } from '../../../lib/books';

const BYS = [
  { value: 'week', label: 'Weekly' },
  { value: 'month', label: 'Monthly' },
  { value: 'quarter', label: 'Quarterly' },
  { value: 'year', label: 'Yearly' },
];

/** Weekly, monthly, quarterly (Q1 = Apr–Jun) and yearly (April–March) reports. */
export default function ReportsPage() {
  const thisFy = fyStart(today());
  const [by, setBy] = useState('month');
  const [fy, setFy] = useState(thisFy);
  const [years, setYears] = useState(3); // for the yearly report: how many financial years
  const [firmId, setFirmId] = useState('all');
  const [view, setView] = useState('profit');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);

  const range = useMemo(() => (by === 'year'
    ? { from: `${thisFy - years + 1}-04-01`, to: `${thisFy + 1}-03-31` }
    : { from: `${fy}-04-01`, to: `${fy + 1}-03-31` }), [by, fy, years, thisFy]);

  useEffect(() => {
    let gone = false;
    setError('');
    books.get('/report', { ...range, by, firmId })
      .then((d) => { if (!gone) setData(d); })
      .catch((e) => { if (!gone) setError(e.message); });
    return () => { gone = true; };
  }, [range, by, firmId, tick]);

  const rows = data?.rows || [];
  const t = data?.total;
  const fyOptions = [];
  for (let y = thisFy; y >= thisFy - 5; y -= 1) fyOptions.push(y);

  const exportCsv = () => {
    const head = ['Period', 'From', 'To', 'Bills', 'Sales before GST', 'Returns', 'Net sales', 'GST', 'Cost of goods', 'Sales with no cost', 'Gross profit',
      'Other income', 'Expenses', 'Net profit', 'Purchases', ...MODES.flatMap((m) => [`${m.label} in`, `${m.label} out`])];
    const line = (r) => [r.label, r.from, r.to, r.invoices, r.sales, r.returnSales, r.netSales, round(r.gst - r.returnGst), r.cogs, r.noCostValue, r.grossProfit,
      r.income, r.expense, r.netProfit, r.purchases, ...MODES.flatMap((m) => [r.flows[m.key].in, r.flows[m.key].out])];
    downloadCsv([head, ...rows.map(line), line(t)], `owner-report-${by}-${range.from}-${range.to}.csv`);
  };

  return (
    <div>
      <PageHeader
        title="Reports"
        description="Sales, cost, profit and money flows by week, month, quarter or financial year"
        actions={t && <button type="button" className="btn-secondary" onClick={exportCsv}>⬇ CSV</button>}
      />
      <ErpBar status={data?.erp} firmId={firmId} onFirm={setFirmId} onRefreshed={() => setTick((n) => n + 1)} />

      <div className="card mb-4 flex flex-wrap items-end gap-3">
        <div className="flex gap-1 rounded-lg bg-slate-100 p-1">
          {BYS.map((b) => (
            <button key={b.value} type="button" onClick={() => setBy(b.value)}
              className={`rounded-md px-3 py-1.5 text-sm font-medium ${by === b.value ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}>
              {b.label}
            </button>
          ))}
        </div>
        {by !== 'year' ? (
          <div>
            <label className="label" htmlFor="r-fy">Financial year</label>
            <select id="r-fy" className="input-field w-auto" value={fy} onChange={(e) => setFy(Number(e.target.value))}>
              {fyOptions.map((y) => <option key={y} value={y}>{fyLabel(y)}</option>)}
            </select>
          </div>
        ) : (
          <div>
            <label className="label" htmlFor="r-years">Years</label>
            <select id="r-years" className="input-field w-auto" value={years} onChange={(e) => setYears(Number(e.target.value))}>
              {[1, 2, 3, 5].map((n) => <option key={n} value={n}>Last {n}</option>)}
            </select>
          </div>
        )}
        <div className="ml-auto flex gap-1 rounded-lg bg-slate-100 p-1">
          {[['profit', 'Profit & loss'], ['flows', 'Money flows']].map(([v, l]) => (
            <button key={v} type="button" onClick={() => setView(v)}
              className={`rounded-md px-3 py-1.5 text-sm font-medium ${view === v ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}>{l}</button>
          ))}
        </div>
      </div>

      <Alert message={error} />
      {!data && !error && <LoadingState />}

      {t && (
        <>
          <div className="card mb-4">
            <div className="h-72">
              <ResponsiveContainer width="100%" height="100%">
                {view === 'profit' ? (
                  <ComposedChart data={rows} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} tickLine={false} axisLine={false} minTickGap={8} tickFormatter={(l) => (by === 'week' ? l.split(' – ')[0] : l)} />
                    <YAxis tickFormatter={inrShort} tick={{ fontSize: 12, fill: '#64748b' }} tickLine={false} axisLine={false} width={56} />
                    <Tooltip formatter={(v) => inr(v)} />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Bar dataKey="netSales" name="Sales" fill="#6366f1" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="expense" name="Expenses" fill="#f43f5e" radius={[4, 4, 0, 0]} />
                    <Line dataKey="grossProfit" name="Gross profit" stroke="#059669" strokeWidth={2} dot={{ r: 2 }} />
                    <Line dataKey="netProfit" name="Net profit" stroke="#0f172a" strokeWidth={2} dot={{ r: 2 }} />
                  </ComposedChart>
                ) : (
                  <ComposedChart data={rows.map((r) => ({ label: r.label, ...Object.fromEntries(MODES.map((m) => [m.key, r.flows[m.key].net])) }))} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} tickLine={false} axisLine={false} minTickGap={8} tickFormatter={(l) => (by === 'week' ? l.split(' – ')[0] : l)} />
                    <YAxis tickFormatter={inrShort} tick={{ fontSize: 12, fill: '#64748b' }} tickLine={false} axisLine={false} width={56} />
                    <Tooltip formatter={(v) => inr(v)} />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    {MODES.map((m) => <Bar key={m.key} dataKey={m.key} name={`${m.label} net`} fill={m.color} radius={[3, 3, 0, 0]} />)}
                  </ComposedChart>
                )}
              </ResponsiveContainer>
            </div>
          </div>

          <div className="card overflow-x-auto p-0 sm:p-0">
            {view === 'profit' ? (
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-right text-xs uppercase text-slate-500">
                    <th className="px-3 py-2 text-left font-medium">Period</th><th className="px-3 py-2 font-medium">Bills</th>
                    <th className="px-3 py-2 font-medium">Net sales</th><th className="px-3 py-2 font-medium">GST</th>
                    <th className="px-3 py-2 font-medium">Cost of goods</th><th className="px-3 py-2 font-medium">Gross profit</th>
                    <th className="px-3 py-2 font-medium">Income</th><th className="px-3 py-2 font-medium">Expenses</th>
                    <th className="px-3 py-2 font-medium">Net profit</th><th className="px-3 py-2 font-medium">Purchases</th>
                  </tr>
                </thead>
                <tbody>
                  {[...rows, t].map((r) => (
                    <tr key={r.key} className={`border-b border-slate-100 text-right tabular-nums ${r.key === 'total' ? 'bg-slate-50 font-semibold' : ''}`}>
                      <td className="whitespace-nowrap px-3 py-2 text-left">{r.label}</td>
                      <td className="px-3 py-2">{r.invoices || '—'}</td>
                      <td className="px-3 py-2">{inr(r.netSales)}</td>
                      <td className="px-3 py-2 text-slate-500">{inr(round(r.gst - r.returnGst))}</td>
                      <td className="px-3 py-2" title={r.noCostValue ? `${inr(r.noCostValue)} of sales had no cost (zero profit)` : undefined}>
                        {inr(r.cogs)}{r.noCostValue > 0 && <span className="ml-1 text-amber-600">*</span>}
                      </td>
                      <td className={`px-3 py-2 ${r.grossProfit < 0 ? 'text-rose-700' : 'text-emerald-700'}`}>{inr(r.grossProfit)}</td>
                      <td className="px-3 py-2">{inr(r.income)}</td>
                      <td className="px-3 py-2">{inr(r.expense)}</td>
                      <td className={`px-3 py-2 font-medium ${r.netProfit < 0 ? 'text-rose-700' : ''}`}>{inr(r.netProfit)}</td>
                      <td className="px-3 py-2 text-slate-500">{inr(r.purchases)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-right text-xs uppercase text-slate-500">
                    <th className="px-3 py-2 text-left font-medium" rowSpan={2}>Period</th>
                    {MODES.map((m) => <th key={m.key} colSpan={3} className="px-3 py-2 text-center font-medium" style={{ color: m.color }}>{m.label}</th>)}
                  </tr>
                  <tr className="border-b border-slate-200 bg-slate-50 text-right text-[11px] uppercase text-slate-400">
                    {MODES.flatMap((m) => ['In', 'Out', 'Net'].map((h) => <th key={`${m.key}${h}`} className="px-3 py-1 font-medium">{h}</th>))}
                  </tr>
                </thead>
                <tbody>
                  {[...rows, t].map((r) => (
                    <tr key={r.key} className={`border-b border-slate-100 text-right tabular-nums ${r.key === 'total' ? 'bg-slate-50 font-semibold' : ''}`}>
                      <td className="whitespace-nowrap px-3 py-2 text-left">{r.label}</td>
                      {MODES.flatMap((m) => [
                        <td key={`${m.key}i`} className="px-3 py-2 text-emerald-700">{inr(r.flows[m.key].in)}</td>,
                        <td key={`${m.key}o`} className="px-3 py-2 text-rose-700">{inr(r.flows[m.key].out)}</td>,
                        <td key={`${m.key}n`} className="px-3 py-2 font-medium">{inr(r.flows[m.key].net)}</td>,
                      ])}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          {view === 'profit' && t.noCostValue > 0 && (
            <p className="mt-2 text-xs text-slate-500"><span className="text-amber-600">*</span> {inr(t.noCostValue)} of sales had no purchase cost and are counted at zero profit (cost = sale value).</p>
          )}
          {firmId !== 'all' && <p className="mt-2 text-xs text-slate-500">Your own income and expense entries are not per firm: they show under All firms.</p>}
        </>
      )}
    </div>
  );
}

function round(n) { return Math.round(n * 100) / 100; }
