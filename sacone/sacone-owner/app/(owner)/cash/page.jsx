'use client';

import { Fragment, useEffect, useMemo, useState } from 'react';
import PageHeader, { Alert, LoadingState } from '../../../components/ui';
import { ErpBar } from '../../../components/erp';
import { COLORS, ChartCard, CompareBars, KpiCard, Segmented, TrendChart, rupees } from '../../../components/charts';
import { books, fyStart, showDate, today } from '../../../lib/books';

const addDays = (iso, n) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

const ACCOUNTS = [{ value: 'cash', label: '💵 Cash' }, { value: 'upi', label: '📱 UPI' }, { value: 'bank', label: '🏦 Bank' }];
const PERIODS = [
  { value: 'today', label: 'Today' }, { value: 'week', label: 'Last 7 days' }, { value: 'month', label: 'This month' },
  { value: 'last30', label: 'Last 30 days' }, { value: 'fy', label: 'This year' }, { value: 'custom', label: 'Custom' },
];
const IN_LABELS = { sale: 'Sales', receipt: 'Dues received', transfer: 'Transfer in', own: 'My entries' };
const OUT_LABELS = { refund: 'Refunds', supplier: 'Suppliers', commission: 'Commission', transfer: 'Transfer out', receipt: 'Credit cleared', own: 'My entries' };

function rangeOf(kind, custom) {
  const t = today();
  if (kind === 'today') return { from: t, to: t };
  if (kind === 'week') return { from: addDays(t, -6), to: t };
  if (kind === 'month') return { from: `${t.slice(0, 7)}-01`, to: t };
  if (kind === 'last30') return { from: addDays(t, -29), to: t };
  if (kind === 'fy') return { from: `${fyStart(t)}-04-01`, to: t };
  return custom;
}

/** Cash in hand now, and every day's cash: opening, in, out, closing. UPI and bank the same way. */
export default function CashPage() {
  const [mode, setMode] = useState('cash');
  const [kind, setKind] = useState('month');
  const [custom, setCustom] = useState({ from: addDays(today(), -29), to: today() });
  const [firmId, setFirmId] = useState('all');
  const [onlyActive, setOnlyActive] = useState(true);
  const [open, setOpen] = useState({});
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const range = rangeOf(kind, custom);
  const label = ACCOUNTS.find((a) => a.value === mode).label.slice(3);

  useEffect(() => {
    if (!range.from || !range.to || range.from > range.to) return undefined;
    let gone = false;
    setError('');
    books.get('/cash', { mode, from: range.from, to: range.to, firmId })
      .then((d) => { if (!gone) setData(d); }).catch((e) => { if (!gone) setError(e.message); });
    return () => { gone = true; };
  }, [mode, range.from, range.to, firmId, tick]);

  const inKeys = useMemo(() => Object.keys(data?.in || {}).filter((k) => data.in[k]), [data]);
  const outKeys = useMemo(() => Object.keys(data?.out || {}).filter((k) => data.out[k]), [data]);
  const chart = useMemo(() => (data?.days || []).map((d) => ({ label: showDate(d.day).slice(0, 6), in: d.inTotal, out: d.outTotal, closing: d.closing })), [data]);
  const rows = useMemo(() => (data?.days || []).filter((d) => !onlyActive || d.inTotal || d.outTotal).slice().reverse(), [data, onlyActive]);
  const color = COLORS[mode];

  return (
    <div>
      <PageHeader title={`${label} in hand`} description="Every day's money: what you started with, what came in, what went out and what is left." />
      <ErpBar status={data?.erp} firmId={firmId} onFirm={setFirmId} onRefreshed={() => setTick((n) => n + 1)} />

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Segmented options={ACCOUNTS} value={mode} onChange={setMode} />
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

      {data && (
        <>
          <StartBar start={data.start} onSaved={() => setTick((n) => n + 1)} />
          <section className="mb-4 rounded-2xl p-5 text-white shadow-sm" style={{ background: `linear-gradient(135deg, ${color}, #0f172a)` }}>
            <div className="text-sm opacity-80">{label} in hand now · {showDate(data.inHand.asOf)}</div>
            <div className={`mt-1 text-4xl font-bold tabular-nums ${data.inHand.total < 0 ? 'text-rose-200' : ''}`}>{rupees(data.inHand.total)}</div>
            <div className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-sm opacity-90">
              {data.inHand.firms.map((x) => <span key={x.firmId}>{x.name}: <b className="tabular-nums">{rupees(x.balance)}</b></span>)}
              {data.inHand.own ? <span>My entries: <b className="tabular-nums">{rupees(data.inHand.own)}</b></span> : null}
            </div>
            {data.start && data.inHand.asOf < data.start.date && (
              <p className="mt-2 text-xs opacity-80">Counting starts on {showDate(data.start.date)}; until then this stays at the opening.</p>
            )}
            {data.inHand.total < 0 && (
              <p className="mt-2 text-xs opacity-80">Below zero: more went out than the ERP shows coming in. Set the opening balance of the {label.toLowerCase()} account in the ERP (Cash &amp; Bank accounts), or add a &ldquo;{label} Income&rdquo; entry.</p>
            )}
          </section>

          <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <KpiCard label={`Opening · ${showDate(data.from)}`} value={data.opening} dot={COLORS.purchases} />
            <KpiCard label="Came in" value={data.inTotal} tone="text-emerald-600" dot={COLORS.income}
              hint={inKeys.map((k) => `${IN_LABELS[k] || k} ${rupees(data.in[k])}`).join(' · ')} />
            <KpiCard label="Went out" value={data.outTotal} tone="text-rose-600" dot={COLORS.expense}
              hint={outKeys.map((k) => `${OUT_LABELS[k] || k} ${rupees(data.out[k])}`).join(' · ')} />
            <KpiCard label={`Closing · ${showDate(data.to)}`} value={data.closing} tone={data.closing < 0 ? 'text-rose-600' : 'text-slate-900'} dot={color} />
          </div>

          {chart.length > 1 && (
            <div className="mb-4 grid gap-4 lg:grid-cols-2">
              <ChartCard title={`${label} left at the end of each day`} value={data.closing}>
                <TrendChart data={chart} series={[{ key: 'closing', name: 'Closing', color }]} height={240} />
              </ChartCard>
              <ChartCard title="In and out each day" hint="Green came in, red went out">
                <CompareBars data={chart} series={[{ key: 'in', name: 'In', color: COLORS.income }, { key: 'out', name: 'Out', color: COLORS.expense }]} height={240} />
              </ChartCard>
            </div>
          )}

          <div className="overflow-x-auto rounded-2xl border border-slate-200/80 bg-white shadow-sm">
            <div className="flex items-center justify-between px-4 py-3">
              <h3 className="text-sm font-semibold text-slate-700">Day by day</h3>
              <label className="flex items-center gap-2 text-xs text-slate-500">
                <input type="checkbox" checked={onlyActive} onChange={(e) => setOnlyActive(e.target.checked)} /> Only days with money moving
              </label>
            </div>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-y border-slate-100 text-right text-xs text-slate-400">
                  <th className="px-3 py-2.5 text-left font-medium">Date</th>
                  <th className="px-3 py-2.5 font-medium">Opening</th>
                  <th className="px-3 py-2.5 font-medium">In</th>
                  <th className="px-3 py-2.5 font-medium">Out</th>
                  <th className="px-3 py-2.5 font-medium">Closing</th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 && <tr><td colSpan={5} className="px-3 py-6 text-center text-slate-500">No {label.toLowerCase()} moved in this period.</td></tr>}
                {rows.map((d) => (
                  <Fragment key={d.day}>
                    <tr className="cursor-pointer border-b border-slate-50 text-right tabular-nums hover:bg-slate-50" onClick={() => setOpen((o) => ({ ...o, [d.day]: !o[d.day] }))}>
                      <td className="whitespace-nowrap px-3 py-2 text-left"><span className="mr-1 inline-block w-3 text-slate-400">{open[d.day] ? '▾' : '▸'}</span>{showDate(d.day)}</td>
                      <td className="px-3 py-2 text-slate-500">{rupees(d.opening)}</td>
                      <td className="px-3 py-2 text-emerald-600">{d.inTotal ? `+ ${rupees(d.inTotal)}` : '—'}</td>
                      <td className="px-3 py-2 text-rose-600">{d.outTotal ? `− ${rupees(d.outTotal)}` : '—'}</td>
                      <td className={`px-3 py-2 font-semibold ${d.closing < 0 ? 'text-rose-600' : 'text-slate-900'}`}>{rupees(d.closing)}</td>
                    </tr>
                    {open[d.day] && (
                      <tr className="border-b border-slate-100 bg-slate-50/60 text-xs">
                        <td colSpan={5} className="px-6 py-2">
                          <div className="flex flex-wrap gap-x-6 gap-y-1">
                            {Object.entries(d.in).map(([k, a]) => <span key={`i${k}`} className="text-emerald-700">+ {IN_LABELS[k] || k}: {rupees(a)}</span>)}
                            {Object.entries(d.out).map(([k, a]) => <span key={`o${k}`} className="text-rose-700">− {OUT_LABELS[k] || k}: {rupees(a)}</span>)}
                            {!d.inTotal && !d.outTotal && <span className="text-slate-400">Nothing moved.</span>}
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-xs text-slate-400">
            {data.start ? `Starts on ${showDate(data.start.date)} with your opening (earlier days and the ERP accounts' opening balances are not counted), then sales` : <>Starts from the opening balances of the ERP&apos;s {label.toLowerCase()} accounts, then sales</>}, receipts, refunds, supplier and commission payments and transfers from the ERP. In &ldquo;All firms&rdquo;, your own entries in categories starting with &ldquo;{label}&rdquo; (e.g. {label} Income, {label} Expense) count too.
          </p>
        </>
      )}
    </div>
  );
}

/** Where counting starts: a date and the opening cash, UPI and bank on that day. */
function StartBar({ start, onSaved }) {
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState(null);
  const [err, setErr] = useState('');
  const edit = () => {
    setForm({ date: start?.date || today(), cash: start?.opening.cash ?? 0, upi: start?.opening.upi ?? 0, bank: start?.opening.bank ?? 0 });
    setErr(''); setEditing(true);
  };
  const save = async (clear) => {
    setErr('');
    try {
      await books.put('/cash-start', clear ? { date: null } : { date: form.date, opening: { cash: Number(form.cash), upi: Number(form.upi), bank: Number(form.bank) } });
      setEditing(false); onSaved();
    } catch (e) { setErr(e.message); }
  };
  return (
    <div className="card mb-4 text-sm">
      {!editing ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-slate-600">
            {start
              ? <>Counting from <b>{showDate(start.date)}</b> · opening cash <b>{rupees(start.opening.cash)}</b>, UPI <b>{rupees(start.opening.upi)}</b>, bank <b>{rupees(start.opening.bank)}</b></>
              : 'Counting from the opening balances of the ERP accounts.'}
          </span>
          <button type="button" className="btn-secondary" onClick={edit}>Change start</button>
        </div>
      ) : (
        <div className="flex flex-wrap items-end gap-3">
          <div><label className="label" htmlFor="cs-date">Start on</label><input id="cs-date" type="date" className="input-field w-auto" value={form.date} onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))} /></div>
          {['cash', 'upi', 'bank'].map((k) => (
            <div key={k}><label className="label" htmlFor={`cs-${k}`}>Opening {k === 'upi' ? 'UPI' : k}</label>
              <input id={`cs-${k}`} type="number" step="0.01" className="input-field w-32" value={form[k]} onChange={(e) => setForm((f) => ({ ...f, [k]: e.target.value }))} /></div>
          ))}
          <button type="button" className="btn-primary" onClick={() => save(false)}>Save</button>
          <button type="button" className="btn-secondary" onClick={() => setEditing(false)}>Cancel</button>
          {start && <button type="button" className="text-xs text-slate-500 underline" onClick={() => save(true)}>Use the ERP opening balances instead</button>}
          {err && <p className="w-full text-xs text-rose-600">{err}</p>}
        </div>
      )}
    </div>
  );
}
