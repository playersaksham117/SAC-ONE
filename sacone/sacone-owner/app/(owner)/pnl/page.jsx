'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Bar, CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import PageHeader, { Alert, EmptyState, LoadingState } from '../../../components/ui';
import { books, fyLabel, fyStart, FY_MONTHS, inr, inrShort, periodRange, showMonth, today } from '../../../lib/books';

const KINDS = [
  { value: 'fy', label: 'Financial year' },
  { value: 'quarter', label: 'Quarter' },
  { value: 'month', label: 'Month' },
  { value: 'custom', label: 'Custom dates' },
];

function usePeriod() {
  const now = today();
  const [period, setPeriod] = useState(() => {
    if (typeof window !== 'undefined') {
      try {
        const saved = JSON.parse(sessionStorage.getItem('ob_period') || 'null');
        if (saved?.kind) return saved;
      } catch { /* ignore */ }
    }
    return { kind: 'fy', year: fyStart(now), part: 1, from: now.slice(0, 8) + '01', to: now };
  });
  useEffect(() => { try { sessionStorage.setItem('ob_period', JSON.stringify(period)); } catch { /* ignore */ } }, [period]);
  return [period, setPeriod];
}

export default function ProfitAndLossPage() {
  const [period, setPeriod] = usePeriod();
  const range = periodRange(period);
  const [pnl, setPnl] = useState(null);
  const [error, setError] = useState('');
  const [sets, setSets] = useState([]);
  const [setId, setSetId] = useState('');
  const [tax, setTax] = useState(null);

  const thisFy = fyStart(today());
  const years = useMemo(() => {
    const first = pnl?.firstDate ? fyStart(pnl.firstDate) : thisFy;
    const out = [];
    for (let y = Math.max(thisFy, period.year) + 1; y >= Math.min(first, thisFy - 2, period.year); y -= 1) out.push(y);
    return out;
  }, [pnl?.firstDate, thisFy, period.year]);

  useEffect(() => {
    if (!range.from || !range.to || range.from > range.to) return;
    let gone = false;
    setError('');
    books.get('/pnl', { from: range.from, to: range.to })
      .then((d) => { if (!gone) setPnl(d); })
      .catch((e) => { if (!gone) setError(e.message); });
    return () => { gone = true; };
  }, [range.from, range.to]);

  useEffect(() => {
    books.get('/tax-sets').then((s) => {
      setSets(s);
      const saved = typeof window !== 'undefined' ? localStorage.getItem('ob_tax_set') : '';
      setSetId(s.some((x) => x.id === saved) ? saved : s[0]?.id || '');
    }).catch(() => {});
  }, []);

  useEffect(() => {
    if (!pnl || !setId) return;
    try { localStorage.setItem('ob_tax_set', setId); } catch { /* ignore */ }
    books.get('/tax', { profit: pnl.profit, setId }).then(setTax).catch(() => setTax(null));
  }, [pnl, setId]);

  const set = (patch) => setPeriod((p) => ({ ...p, ...patch }));

  return (
    <div>
      <PageHeader
        title="Profit & Loss"
        description={`${range.label}${pnl ? ` · ${pnl.entries} entr${pnl.entries === 1 ? 'y' : 'ies'}` : ''}`}
        actions={<Link href="/entries" className="btn-primary">+ Add income / expense</Link>}
      />

      <div className="card mb-4 flex flex-wrap items-end gap-3">
        <div>
          <label className="label" htmlFor="p-kind">Period</label>
          <select id="p-kind" className="input-field" value={period.kind} onChange={(e) => set({ kind: e.target.value, part: e.target.value === 'month' ? 4 : 1 })}>
            {KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
          </select>
        </div>
        {period.kind !== 'custom' && (
          <div>
            <label className="label" htmlFor="p-year">Financial year</label>
            <select id="p-year" className="input-field" value={period.year} onChange={(e) => set({ year: Number(e.target.value) })}>
              {years.map((y) => <option key={y} value={y}>{fyLabel(y)}</option>)}
            </select>
          </div>
        )}
        {period.kind === 'quarter' && (
          <div>
            <label className="label" htmlFor="p-q">Quarter</label>
            <select id="p-q" className="input-field" value={period.part} onChange={(e) => set({ part: Number(e.target.value) })}>
              <option value={1}>Q1 Apr–Jun</option><option value={2}>Q2 Jul–Sep</option>
              <option value={3}>Q3 Oct–Dec</option><option value={4}>Q4 Jan–Mar</option>
            </select>
          </div>
        )}
        {period.kind === 'month' && (
          <div>
            <label className="label" htmlFor="p-m">Month</label>
            <select id="p-m" className="input-field" value={period.part} onChange={(e) => set({ part: Number(e.target.value) })}>
              {FY_MONTHS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
            </select>
          </div>
        )}
        {period.kind === 'custom' && (
          <>
            <div>
              <label className="label" htmlFor="p-from">From</label>
              <input id="p-from" type="date" className="input-field" value={period.from} onChange={(e) => set({ from: e.target.value })} />
            </div>
            <div>
              <label className="label" htmlFor="p-to">To</label>
              <input id="p-to" type="date" className="input-field" value={period.to} onChange={(e) => set({ to: e.target.value })} />
            </div>
          </>
        )}
      </div>

      <Alert message={error} />
      {period.kind === 'custom' && period.from > period.to && <Alert type="warning" message="The From date is after the To date." />}
      {!pnl && !error && <LoadingState />}

      {pnl && (
        <>
          <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Total label="Income" value={pnl.income} tone="text-emerald-700" />
            <Total label="Expenses" value={pnl.expense} tone="text-rose-700" />
            <Total label={pnl.profit >= 0 ? 'Net profit' : 'Net loss'} value={pnl.profit} tone={pnl.profit >= 0 ? 'text-slate-900' : 'text-rose-700'} strong
              sub={pnl.income > 0 ? `${((pnl.profit / pnl.income) * 100).toFixed(1)}% of income` : null} />
          </div>

          {pnl.entries === 0 ? (
            <EmptyState
              title="Nothing in this period yet"
              description="Add income and expenses by hand, or upload a statement, list or ready P&L from the Upload tab."
            />
          ) : (
            <>
              <div className="mb-4 grid gap-4 lg:grid-cols-2">
                <GroupTable title="Income" groups={pnl.incomeGroups} total={pnl.income} range={range} tone="text-emerald-700" />
                <GroupTable title="Expenses" groups={pnl.expenseGroups} total={pnl.expense} range={range} tone="text-rose-700" />
              </div>

              {pnl.months.length > 1 && (
                <div className="card mb-4">
                  <h3 className="mb-3 text-sm font-semibold text-slate-700">Month by month</h3>
                  <div className="h-72">
                    <ResponsiveContainer width="100%" height="100%">
                      <ComposedChart data={pnl.months.map((m) => ({ ...m, label: showMonth(m.month) }))} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                        <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#64748b' }} tickLine={false} axisLine={false} />
                        <YAxis tickFormatter={inrShort} tick={{ fontSize: 12, fill: '#64748b' }} tickLine={false} axisLine={false} width={56} />
                        <Tooltip formatter={(v) => inr(v)} />
                        <Legend wrapperStyle={{ fontSize: 12 }} />
                        <Bar dataKey="income" name="Income" fill="#10b981" radius={[4, 4, 0, 0]} />
                        <Bar dataKey="expense" name="Expenses" fill="#f43f5e" radius={[4, 4, 0, 0]} />
                        <Line dataKey="profit" name="Profit" stroke="#0f172a" strokeWidth={2} dot={{ r: 3 }} />
                      </ComposedChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              )}
            </>
          )}

          <div className="card">
            <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-700">Income tax on this profit (estimate)</h3>
                <p className="text-xs text-slate-500">By the slab set you choose. Edit the slabs under Categories &amp; Slabs.</p>
              </div>
              <select aria-label="Tax slab set" className="input-field w-auto" value={setId} onChange={(e) => setSetId(e.target.value)}>
                {sets.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
            {tax && (
              <div className="grid gap-4 md:grid-cols-[1fr_auto]">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-left text-xs uppercase text-slate-500">
                      <th className="py-2 font-medium">Slab</th><th className="py-2 text-right font-medium">Rate</th>
                      <th className="py-2 text-right font-medium">Taxable</th><th className="py-2 text-right font-medium">Tax</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tax.lines.length === 0 && <tr><td colSpan={4} className="py-3 text-slate-500">No tax: there is no profit in this period.</td></tr>}
                    {tax.lines.map((l) => (
                      <tr key={l.from} className="border-b border-slate-100">
                        <td className="py-2">{l.upTo == null ? (l.from === 0 ? 'All profit' : `Above ${inr(l.from)}`) : `${inr(l.from)} – ${inr(l.upTo)}`}</td>
                        <td className="py-2 text-right">{l.rate}%</td>
                        <td className="py-2 text-right tabular-nums">{inr(l.taxable)}</td>
                        <td className="py-2 text-right tabular-nums">{inr(l.tax)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <dl className="min-w-[16rem] space-y-1.5 rounded-lg bg-slate-50 p-4 text-sm">
                  <Row label="Slab tax" value={inr(tax.slabTax)} />
                  {tax.rebate > 0 && <Row label={tax.set.marginalRelief && tax.income > tax.set.rebateUpTo ? 'Marginal relief' : 'Rebate'} value={`− ${inr(tax.rebate)}`} />}
                  {tax.cess > 0 && <Row label={`Cess ${tax.set.cessPercent}%`} value={inr(tax.cess)} />}
                  <div className="border-t border-slate-200 pt-1.5"><Row label="Tax payable" value={inr(tax.total)} strong /></div>
                  <Row label="Profit after tax" value={inr(pnl.profit - tax.total)} />
                </dl>
              </div>
            )}
            <p className="mt-3 text-xs text-slate-400">An estimate only: no surcharge, deductions or presumptive schemes. Check with your CA before filing.</p>
          </div>
        </>
      )}
    </div>
  );
}

function Total({ label, value, tone, strong, sub }) {
  return (
    <div className={`card ${strong ? 'ring-2 ring-slate-900/5' : ''}`}>
      <div className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</div>
      <div className={`mt-1 text-2xl font-bold tabular-nums ${tone}`}>{inr(Math.abs(value))}</div>
      {sub && <div className="mt-0.5 text-xs text-slate-500">{sub}</div>}
    </div>
  );
}

function Row({ label, value, strong }) {
  return (
    <div className={`flex justify-between gap-6 ${strong ? 'font-semibold text-slate-900' : 'text-slate-600'}`}>
      <dt>{label}</dt><dd className="tabular-nums">{value}</dd>
    </div>
  );
}

function GroupTable({ title, groups, total, range, tone }) {
  const [open, setOpen] = useState({});
  const entriesLink = (c) => `/entries?${new URLSearchParams({ from: range.from, to: range.to, categoryId: c.id || 'none' })}`;
  return (
    <div className="card">
      <div className="mb-2 flex items-baseline justify-between">
        <h3 className="text-sm font-semibold text-slate-700">{title}</h3>
        <span className={`text-sm font-semibold tabular-nums ${tone}`}>{inr(total)}</span>
      </div>
      {groups.length === 0 && <p className="py-3 text-sm text-slate-500">None in this period.</p>}
      <ul className="divide-y divide-slate-100">
        {groups.map((g) => {
          const key = g.group;
          const single = !g.grouped && g.categories.length === 1;
          const isOpen = open[key];
          return (
            <li key={key} className="py-2">
              {single ? (
                <Link href={entriesLink(g.categories[0])} className="flex items-center justify-between gap-3 text-sm hover:text-brand-700">
                  <span>{g.group}</span>
                  <span className="flex items-center gap-3">
                    <Share value={g.total} total={total} />
                    <span className="tabular-nums">{inr(g.total)}</span>
                  </span>
                </Link>
              ) : (
                <>
                  <button type="button" onClick={() => setOpen((o) => ({ ...o, [key]: !o[key] }))} className="flex w-full items-center justify-between gap-3 text-left text-sm font-medium">
                    <span><span className="mr-1 inline-block w-3 text-slate-400">{isOpen ? '▾' : '▸'}</span>{g.group}</span>
                    <span className="flex items-center gap-3">
                      <Share value={g.total} total={total} />
                      <span className="tabular-nums">{inr(g.total)}</span>
                    </span>
                  </button>
                  {isOpen && (
                    <ul className="mt-1 space-y-1 pl-4">
                      {g.categories.map((c) => (
                        <li key={c.id || 'none'}>
                          <Link href={entriesLink(c)} className="flex justify-between gap-3 text-sm text-slate-600 hover:text-brand-700">
                            <span>{c.name} <span className="text-xs text-slate-400">({c.entries})</span></span>
                            <span className="tabular-nums">{inr(c.total)}</span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Share({ value, total }) {
  if (!total) return null;
  return <span className="hidden w-12 text-right text-xs text-slate-400 sm:inline">{((value / total) * 100).toFixed(0)}%</span>;
}

