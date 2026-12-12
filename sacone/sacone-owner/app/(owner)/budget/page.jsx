'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import PageHeader, { Alert, LoadingState } from '../../../components/ui';
import { books, fyLabel, fyStart, inr, inrShort, today } from '../../../lib/books';

const nextMonth = (m, n = 1) => {
  const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + n, 1));
  return d.toISOString().slice(0, 7);
};

/** Monthly budget planner: a budget per category, against what was actually earned and spent. */
export default function BudgetPage() {
  const [month, setMonth] = useState(() => today().slice(0, 7));
  const [data, setData] = useState(null);
  const [draft, setDraft] = useState({});
  const [year, setYear] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const fy = fyStart(`${month}-01`);

  const load = useCallback(async () => {
    setError('');
    try {
      const [b, y] = await Promise.all([books.get('/budget', { month }), books.get('/budget/year', { fy })]);
      setData(b); setYear(y);
      setDraft(Object.fromEntries(b.lines.map((l) => [l.key, l.budget == null ? '' : String(l.budget)])));
    } catch (e) { setError(e.message); }
  }, [month, fy]);
  useEffect(() => { load(); }, [load]);

  const dirty = useMemo(() => (data?.lines || []).some((l) => (l.budget == null ? '' : String(l.budget)) !== (draft[l.key] ?? '')), [data, draft]);

  const save = async () => {
    setBusy(true); setError(''); setNotice('');
    try {
      const lines = data.lines
        .filter((l) => (l.budget == null ? '' : String(l.budget)) !== (draft[l.key] ?? ''))
        .map((l) => ({ key: l.key, amount: draft[l.key] === '' ? null : Number(draft[l.key]) }));
      await books.put('/budget', { month, lines });
      setNotice('Budget saved.');
      await load();
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };

  const copy = async (from, to, label) => {
    setBusy(true); setError(''); setNotice('');
    try {
      const r = await books.post('/budget/copy', { from, to });
      setNotice(`${r.copied} line${r.copied === 1 ? '' : 's'} copied ${label}. Lines already set there were kept.`);
      if (to === month) await load(); else setMonth(to);
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };

  const groups = useMemo(() => {
    const out = { income: [], expense: [] };
    for (const l of data?.lines || []) out[l.kind].push(l);
    return out;
  }, [data]);

  return (
    <div>
      <PageHeader
        title="Budget planner"
        description="Plan each month by category; see what was earned and spent against it"
        actions={(
          <>
            {data?.previousHasBudget && (
              <button type="button" className="btn-secondary" disabled={busy} onClick={() => copy(data.previousMonth, month, 'from last month')}>Copy last month in</button>
            )}
            <button type="button" className="btn-secondary" disabled={busy || dirty || !(data?.lines || []).some((l) => l.budget != null)} onClick={() => copy(month, nextMonth(month), 'to next month')}>Copy to next month →</button>
            <button type="button" className="btn-primary" disabled={busy || !dirty} onClick={save}>{busy ? 'Saving…' : 'Save budget'}</button>
          </>
        )}
      />

      <div className="card mb-4 flex flex-wrap items-end gap-3">
        <button type="button" className="btn-secondary" aria-label="Previous month" onClick={() => setMonth(nextMonth(month, -1))}>‹</button>
        <div>
          <label className="label" htmlFor="b-month">Month</label>
          <input id="b-month" type="month" className="input-field w-auto" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
        </div>
        <button type="button" className="btn-secondary" aria-label="Next month" onClick={() => setMonth(nextMonth(month))}>›</button>
        {dirty && <span className="text-sm text-amber-700">Unsaved changes</span>}
      </div>

      <Alert message={error} />
      <Alert type="success" message={notice} />
      {!data && !error && <LoadingState />}

      {data && (
        <>
          <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Summary label="Income" t={data.totals.income} good="more" />
            <Summary label="Spending" t={data.totals.expense} good="less" />
            <div className="card">
              <div className="text-xs font-medium uppercase tracking-wide text-slate-500">Planned surplus</div>
              <div className="mt-1 text-xl font-bold tabular-nums">{inr(data.totals.income.budget - data.totals.expense.budget)}</div>
              <div className="mt-0.5 text-xs text-slate-500">Actual so far {inr(data.totals.income.actual - data.totals.expense.actual)}</div>
            </div>
          </div>

          <div className="mb-4 grid gap-4 xl:grid-cols-2">
            <BudgetTable title="Income" lines={groups.income} draft={draft} setDraft={setDraft} good="more" />
            <BudgetTable title="Spending" lines={groups.expense} draft={draft} setDraft={setDraft} good="less" />
          </div>
          <p className="mb-4 text-xs text-slate-500">
            Sales and purchases come from the copy of ERP figures (all firms). The other lines are your own income &amp; expense
            categories; add categories under Categories &amp; Slabs.
          </p>
        </>
      )}

      {year && (
        <div className="card">
          <h3 className="mb-3 text-sm font-semibold text-slate-700">{fyLabel(year.fy)}: budget against actual, month by month</h3>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={year.months.map((m) => ({ label: m.label.slice(0, 3), ib: m.income.budget, ia: m.income.actual, eb: m.expense.budget, ea: m.expense.actual }))} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 12, fill: '#64748b' }} tickLine={false} axisLine={false} />
                <YAxis tickFormatter={inrShort} tick={{ fontSize: 12, fill: '#64748b' }} tickLine={false} axisLine={false} width={56} />
                <Tooltip formatter={(v) => inr(v)} />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Bar dataKey="ib" name="Income budget" fill="#a7f3d0" />
                <Bar dataKey="ia" name="Income actual" fill="#059669" />
                <Bar dataKey="eb" name="Spending budget" fill="#fecdd3" />
                <Bar dataKey="ea" name="Spending actual" fill="#e11d48" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}
    </div>
  );
}

function Summary({ label, t, good }) {
  const left = t.budget - t.actual;
  const ok = good === 'less' ? left >= 0 : left <= 0;
  return (
    <div className="card">
      <div className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</div>
      <div className="mt-1 text-xl font-bold tabular-nums">{inr(t.actual)} <span className="text-sm font-normal text-slate-500">of {inr(t.budget)}</span></div>
      {t.budget > 0 && (
        <div className={`mt-0.5 text-xs ${ok ? 'text-emerald-700' : 'text-rose-700'}`}>
          {good === 'less' ? (left >= 0 ? `${inr(left)} left` : `${inr(-left)} over budget`) : (left > 0 ? `${inr(left)} still to earn` : `${inr(-left)} above target`)}
        </div>
      )}
    </div>
  );
}

function BudgetTable({ title, lines, draft, setDraft, good }) {
  let lastGroup = null;
  return (
    <div className="card overflow-x-auto">
      <h3 className="mb-2 text-sm font-semibold text-slate-700">{title}</h3>
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-slate-200 text-left text-xs uppercase text-slate-500">
            <th className="py-2 font-medium">Category</th>
            <th className="w-36 py-2 text-right font-medium">Budget</th>
            <th className="py-2 text-right font-medium">Actual</th>
            <th className="py-2 text-right font-medium">{good === 'less' ? 'Left' : 'To go'}</th>
          </tr>
        </thead>
        <tbody>
          {lines.length === 0 && <tr><td colSpan={4} className="py-3 text-slate-500">No categories yet.</td></tr>}
          {lines.map((l) => {
            const showGroup = l.group && l.group !== lastGroup;
            lastGroup = l.group;
            const b = draft[l.key] === '' || draft[l.key] == null ? null : Number(draft[l.key]);
            const left = b == null ? null : b - l.actual;
            const pct = b ? Math.min(100, (l.actual / b) * 100) : 0;
            const bad = left != null && (good === 'less' ? left < 0 : false);
            return [
              showGroup && <tr key={`g-${l.key}`}><td colSpan={4} className="pt-3 text-xs font-semibold uppercase tracking-wide text-slate-400">{l.group}</td></tr>,
              <tr key={l.key} className="border-b border-slate-100 align-middle">
                <td className="py-2 pr-2">
                  <div>{l.name}</div>
                  {b ? (
                    <div className="mt-1 h-1.5 w-full max-w-[12rem] rounded-full bg-slate-100">
                      <div className={`h-1.5 rounded-full ${bad ? 'bg-rose-500' : good === 'less' && pct > 85 ? 'bg-amber-500' : 'bg-emerald-500'}`} style={{ width: `${pct}%` }} />
                    </div>
                  ) : null}
                </td>
                <td className="py-2 text-right">
                  <input
                    aria-label={`Budget for ${l.name}`} type="number" min="0" step="any" inputMode="decimal" placeholder="—"
                    className="input-field w-32 text-right tabular-nums" value={draft[l.key] ?? ''}
                    onChange={(e) => setDraft((d) => ({ ...d, [l.key]: e.target.value }))}
                  />
                </td>
                <td className="py-2 text-right tabular-nums">{inr(l.actual)}</td>
                <td className={`py-2 text-right tabular-nums ${bad ? 'font-medium text-rose-700' : 'text-slate-600'}`}>
                  {left == null ? '—' : inr(left)}
                </td>
              </tr>,
            ];
          })}
        </tbody>
      </table>
    </div>
  );
}
