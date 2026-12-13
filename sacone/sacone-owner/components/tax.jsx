'use client';

import { useCallback, useEffect, useState } from 'react';
import { books } from '../lib/books';
import { COLORS, rupees } from './charts';

/** The owner's tax choice: { percent, mode } and the slab sets, with save. */
export function useTaxPref() {
  const [pref, setPref] = useState(null);
  const [sets, setSets] = useState([]);
  const load = useCallback(() => Promise.all([books.get('/tax-pref'), books.get('/tax-sets')])
    .then(([p, s]) => { setPref(p); setSets(s); }).catch(() => {}), []);
  useEffect(() => { load(); }, [load]);
  const save = async (patch) => { const p = await books.put('/tax-pref', patch); setPref(p); return p; };
  return { pref, sets, save, reload: load };
}

export const taxModeLabel = (pref, sets) => {
  if (!pref) return '';
  if (pref.mode === 'percent') return `my rate ${pref.percent}%`;
  return sets.find((s) => s.id === pref.mode)?.name || 'slab set';
};

/** Pick "my percentage" or a slab set, and type the percentage. */
export function TaxChooser({ tax, onSaved, compact = false }) {
  const { pref, sets, save } = tax;
  const [percent, setPercent] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (pref) setPercent(pref.percent == null ? '' : String(pref.percent)); }, [pref]);
  if (!pref) return null;

  const run = async (patch) => {
    setBusy(true); setError('');
    try { await save(patch); onSaved?.(); } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const changed = percent !== (pref.percent == null ? '' : String(pref.percent));

  return (
    <div className={`flex flex-wrap items-end gap-2 ${compact ? '' : 'rounded-xl bg-slate-50 p-3'}`}>
      <div>
        <label className="mb-1 block text-xs font-medium text-slate-500" htmlFor="tax-mode">Work out tax by</label>
        <select id="tax-mode" className="input-field w-auto" value={pref.mode} disabled={busy}
          onChange={(e) => (e.target.value === 'percent' && pref.percent == null ? setError('Type your percentage and save it first') : run({ mode: e.target.value }))}>
          <option value="percent">{pref.percent == null ? 'My percentage (not set)' : `My percentage (${pref.percent}%)`}</option>
          {sets.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </div>
      <div>
        <label className="mb-1 block text-xs font-medium text-slate-500" htmlFor="tax-pct">My tax %</label>
        <div className="flex items-center gap-2">
          <div className="relative">
            <input id="tax-pct" type="number" min="0" max="100" step="0.01" inputMode="decimal" placeholder="e.g. 25"
              className="input-field w-28 pr-7 text-right tabular-nums" value={percent} onChange={(e) => setPercent(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && changed && percent !== '') run({ percent: Number(percent), mode: 'percent' }); }} />
            <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-sm text-slate-400">%</span>
          </div>
          <button type="button" className="btn-secondary" disabled={busy || percent === '' || (!changed && pref.mode === 'percent')}
            onClick={() => run({ percent: Number(percent), mode: 'percent' })}>
            {busy ? 'Saving…' : 'Use my %'}
          </button>
        </div>
      </div>
      {error && <p className="w-full text-xs text-rose-600">{error}</p>}
    </div>
  );
}

/**
 * Tax → profit after tax, as two numbers and one bar showing how much of the profit goes in tax
 * (the owner sees profit after tax only). `result` is what /tax returns for this profit.
 */
export function TaxFlow({ profit, taxAmount, label, note, base }) {
  const before = Number(profit) || 0;
  const tax = Number(taxAmount) || 0;
  const after = before - tax;
  // `base`: what the tax is taken on (the firms' profit), when that is not `profit`
  const on = base != null ? Number(base) || 0 : before;
  const share = on > 0 ? Math.min(100, (tax / on) * 100) : 0;
  return (
    <div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_auto_1fr] sm:items-center">
        <Step label={`Tax ${label ? `(${label})` : ''}`} value={tax} tone="text-amber-600" prefix={tax ? '−' : ''} />
        <Arrow />
        <Step label="Profit after tax" value={after} tone={after < 0 ? 'text-rose-600' : 'text-emerald-600'} strong />
      </div>
      {before > 0 && (
        <div className="mt-4">
          <div className="flex h-3 w-full overflow-hidden rounded-full bg-slate-100">
            <div className="h-3 rounded-l-full" style={{ width: `${100 - share}%`, background: COLORS.profit }} />
            <div className="h-3" style={{ width: `${share}%`, background: COLORS.credit }} />
          </div>
          <div className="mt-1.5 flex justify-between text-xs text-slate-500">
            <span>{base != null ? 'Firms keep' : 'You keep'} {(100 - share).toFixed(0)}%</span>
            <span>Tax takes {share.toFixed(share < 10 ? 1 : 0)}%{base != null ? ' of the firms\' profit' : ''}</span>
          </div>
        </div>
      )}
      {before <= 0 && <p className="mt-3 text-xs text-slate-500">No tax: there is no profit in this period.</p>}
      {note && <p className="mt-2 text-xs text-slate-400">{note}</p>}
    </div>
  );
}

function Step({ label, value, tone, strong, prefix = '' }) {
  return (
    <div className={`rounded-xl px-3 py-2.5 ${strong ? 'bg-emerald-50/60' : 'bg-slate-50'}`}>
      <div className="text-xs text-slate-500">{label}</div>
      <div className={`text-lg font-semibold tabular-nums sm:text-xl ${tone}`}>{prefix}{rupees(value)}</div>
    </div>
  );
}

function Arrow() {
  return <div className="hidden text-center text-slate-300 sm:block">→</div>;
}

/** A card that works out the tax on `profit` by the saved choice, with the chooser under it. */
export function TaxCard({ profit, taxAmount, taxBase, taxLabel, tax, onChanged, title = 'Tax on this profit' }) {
  const [result, setResult] = useState(null);
  const mode = tax.pref?.mode;
  const pct = tax.pref?.percent;
  useEffect(() => {
    if (!tax.pref || profit == null) return;
    let gone = false;
    books.get('/tax', { profit, setId: mode }).then((r) => { if (!gone) setResult(r); }).catch(() => {});
    return () => { gone = true; };
  }, [profit, mode, pct, tax.pref]);
  return (
    <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm sm:p-5">
      <div className="mb-3">
        <h3 className="text-sm font-medium text-slate-500">{title}</h3>
        <p className="text-xs text-slate-400">An estimate. Set your own percentage or pick a slab set.</p>
      </div>
      {taxAmount != null
        ? <TaxFlow profit={profit} taxAmount={taxAmount} base={taxBase} label={taxLabel} note="Taken on each firm's own profit; your own income and expenses are not taxed again." />
        : result && <TaxFlow profit={profit} taxAmount={result.total} label={result.set.id === 'percent' ? `${result.set.percent}%` : result.set.name} />}
      <div className="mt-4"><TaxChooser tax={tax} onSaved={onChanged} /></div>
    </section>
  );
}
