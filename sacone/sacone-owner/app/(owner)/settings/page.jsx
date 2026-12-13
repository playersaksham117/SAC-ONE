'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import PageHeader, { Alert, LoadingState, Modal } from '../../../components/ui';
import { books, downloadJson, inr, today } from '../../../lib/books';

export default function SettingsPage() {
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const exportAll = async () => {
    setError('');
    try {
      const data = await books.get('/export');
      downloadJson(data, `sacone-owner-books-${today()}.json`);
      setNotice(`Saved ${data.entries.length} entries to a JSON file. You can upload that file again later.`);
    } catch (e) { setError(e.message); }
  };

  return (
    <div>
      <PageHeader
        title="Categories & Slabs"
        description="Group your categories the way you want them in the P&L, and set the income-tax slabs."
        actions={<button type="button" className="btn-secondary" onClick={exportAll}>⬇ Download all (JSON)</button>}
      />
      <Alert message={error} />
      <Alert type="success" message={notice} />
      <BillIncome onError={setError} onNotice={setNotice} />
      <Categories onError={setError} />
      <TaxSets onError={setError} onNotice={setNotice} />
    </div>
  );
}

// ── how each ERP bill goes into income ──────────────────────────────────────
const BILL_TYPES = [
  { value: 'tax_invoice', label: 'Tax invoices' },
  { value: 'cash_invoice', label: 'Cash invoices' },
  { value: 'quick_bill', label: 'Quick bills' },
];
function BillIncome({ onError, onNotice }) {
  const [rule, setRule] = useState(null);
  const [form, setForm] = useState({ basis: 'profit', percent: '', docTypes: [] });
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    books.get('/bill-income').then((r) => { setRule(r); setForm({ basis: r.basis, percent: r.percent ?? '', docTypes: r.docTypes || [] }); })
      .catch((e) => onError(e.message));
  }, [onError]);
  const toggle = (t) => setForm((f) => ({ ...f, docTypes: f.docTypes.includes(t) ? f.docTypes.filter((x) => x !== t) : [...f.docTypes, t] }));
  const save = async () => {
    onError(''); setSaving(true);
    try {
      const r = await books.put('/bill-income', { basis: form.basis, percent: Number(form.percent), docTypes: form.docTypes });
      setRule(r);
      onNotice('Saved: every bill in Income & Expense was worked out again (bills you edited are kept as you left them).');
    } catch (e) { onError(e.message); } finally { setSaving(false); }
  };
  if (!rule) return null;
  return (
    <div className="card mb-4">
      <h3 className="text-sm font-semibold text-slate-700">Bills from the ERP in income</h3>
      <p className="mb-3 text-xs text-slate-500">Each ERP bill is an income entry (bill number and date). Choose what amount it goes in at.</p>
      <div className="flex flex-wrap items-end gap-4 text-sm">
        <label className="flex items-center gap-2"><input type="radio" checked={form.basis === 'profit'} onChange={() => setForm((f) => ({ ...f, basis: 'profit' }))} /> Each bill&apos;s profit</label>
        <label className="flex items-center gap-2"><input type="radio" checked={form.basis === 'sale'} onChange={() => setForm((f) => ({ ...f, basis: 'sale' }))} /> A % of sale value (before GST)</label>
        {form.basis === 'sale' && (
          <>
            <div>
              <label className="label" htmlFor="bi-pct">Percent</label>
              <input id="bi-pct" type="number" min="0" max="100" step="0.01" className="input-field w-24" value={form.percent} onChange={(e) => setForm((f) => ({ ...f, percent: e.target.value }))} />
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-xs text-slate-500">for</span>
              {BILL_TYPES.map((t) => (
                <label key={t.value} className="flex items-center gap-1.5"><input type="checkbox" checked={form.docTypes.includes(t.value)} onChange={() => toggle(t.value)} /> {t.label}</label>
              ))}
              <span className="text-xs text-slate-400">(none ticked = all bills; the others keep their profit)</span>
            </div>
          </>
        )}
        <button type="button" className="btn-primary" disabled={saving} onClick={save}>{saving ? 'Saving…' : 'Save'}</button>
      </div>
    </div>
  );
}

// ── categories and groups ───────────────────────────────────────────────────
function Categories({ onError }) {
  const [cats, setCats] = useState(null);
  const [adding, setAdding] = useState(null); // 'income' | 'expense'
  const [removing, setRemoving] = useState(null);
  const load = useCallback(() => books.get('/categories').then(setCats).catch((e) => onError(e.message)), [onError]);
  useEffect(() => { load(); }, [load]);

  const groups = useMemo(() => [...new Set((cats || []).map((c) => c.group).filter(Boolean))].sort(), [cats]);

  const save = async (c, patch) => {
    onError('');
    try { await books.put(`/categories/${c.id}`, patch); load(); } catch (e) { onError(e.message); load(); }
  };

  if (!cats) return <LoadingState />;

  return (
    <div className="mb-6 grid gap-4 lg:grid-cols-2">
      <datalist id="ob-groups">{groups.map((g) => <option key={g} value={g} />)}</datalist>
      {['income', 'expense'].map((kind) => {
        const list = cats.filter((c) => c.kind === kind);
        return (
          <div key={kind} className="card">
            <div className="mb-2 flex items-center justify-between">
              <h3 className={`text-sm font-semibold ${kind === 'income' ? 'text-emerald-700' : 'text-rose-700'}`}>{kind === 'income' ? 'Income categories' : 'Expense categories'}</h3>
              <button type="button" className="text-sm font-medium text-brand-700 hover:underline" onClick={() => setAdding(kind)}>+ Add</button>
            </div>
            <p className="mb-3 text-xs text-slate-500">The group is the heading the category sits under in the P&amp;L (e.g. Rent and Electricity under “Premises”). Leave it empty to show the category on its own.</p>
            {list.length === 0 && <p className="text-sm text-slate-500">None yet. Categories are also made when you add or upload entries.</p>}
            <table className="w-full text-sm">
              {list.length > 0 && (
                <thead>
                  <tr className="border-b border-slate-200 text-left text-xs uppercase text-slate-500">
                    <th className="py-2 font-medium">Category</th><th className="py-2 font-medium">Group</th>
                    <th className="py-2 text-right font-medium">Entries</th><th className="py-2" />
                  </tr>
                </thead>
              )}
              <tbody className="divide-y divide-slate-100">
                {list.map((c) => (
                  <tr key={`${c.id}-${c.name}-${c.group}`}>
                    <td className="py-1.5 pr-2"><input aria-label="Category name" className="input-field py-1" defaultValue={c.name} onBlur={(e) => e.target.value.trim() !== c.name && save(c, { name: e.target.value })} /></td>
                    <td className="py-1.5 pr-2"><input aria-label="Group" list="ob-groups" className="input-field py-1" placeholder="—" defaultValue={c.group || ''} onBlur={(e) => e.target.value.trim() !== (c.group || '') && save(c, { group: e.target.value })} /></td>
                    <td className="py-1.5 text-right tabular-nums text-slate-500" title={inr(c.total)}>{c.entries}</td>
                    <td className="py-1.5 pl-2 text-right"><button type="button" className="text-xs text-red-600 hover:underline" onClick={() => setRemoving(c)}>Delete</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      })}

      {adding && <AddCategory kind={adding} onClose={() => setAdding(null)} onSaved={() => { setAdding(null); load(); }} />}
      {removing && <RemoveCategory cat={removing} cats={cats} onClose={() => setRemoving(null)} onDone={() => { setRemoving(null); load(); }} />}
    </div>
  );
}

function AddCategory({ kind, onClose, onSaved }) {
  const [name, setName] = useState('');
  const [group, setGroup] = useState('');
  const [error, setError] = useState('');
  const submit = async (e) => {
    e.preventDefault();
    try { await books.post('/categories', { kind, name, group }); onSaved(); } catch (err) { setError(err.message); }
  };
  return (
    <Modal open title={`New ${kind} category`} onClose={onClose} footer={<>
      <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
      <button type="submit" form="cat-form" className="btn-primary" disabled={!name.trim()}>Add</button>
    </>}>
      <form id="cat-form" onSubmit={submit} className="space-y-3">
        <Alert message={error} />
        <div><label className="label" htmlFor="c-name">Name</label><input id="c-name" className="input-field" value={name} onChange={(e) => setName(e.target.value)} autoFocus /></div>
        <div><label className="label" htmlFor="c-group">Group (optional)</label><input id="c-group" list="ob-groups" className="input-field" value={group} onChange={(e) => setGroup(e.target.value)} /></div>
      </form>
    </Modal>
  );
}

function RemoveCategory({ cat, cats, onClose, onDone }) {
  const [moveTo, setMoveTo] = useState('');
  const [error, setError] = useState('');
  const others = cats.filter((c) => c.kind === cat.kind && c.id !== cat.id);
  const go = async () => {
    try { await books.del(`/categories/${cat.id}${moveTo ? `?moveTo=${moveTo}` : ''}`); onDone(); } catch (e) { setError(e.message); }
  };
  return (
    <Modal open title={`Delete “${cat.name}”?`} onClose={onClose} footer={<>
      <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
      <button type="button" className="btn-danger" onClick={go}>Delete category</button>
    </>}>
      <Alert message={error} />
      {cat.entries > 0 ? (
        <>
          <p className="mb-3 text-sm text-slate-600">{cat.entries} entr{cat.entries === 1 ? 'y uses' : 'ies use'} it. The entries stay in your books; choose where they go:</p>
          <select aria-label="Move entries to" className="input-field" value={moveTo} onChange={(e) => setMoveTo(e.target.value)}>
            <option value="">Uncategorised</option>
            {others.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </>
      ) : <p className="text-sm text-slate-600">No entries use it.</p>}
    </Modal>
  );
}

// ── income-tax slab sets ────────────────────────────────────────────────────
function TaxSets({ onError, onNotice }) {
  const [sets, setSets] = useState(null);
  const [dirty, setDirty] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  useEffect(() => { books.get('/tax-sets').then(setSets).catch((e) => onError(e.message)); }, [onError]);

  const change = (i, patch) => { setDirty(true); setSets((ss) => ss.map((s, j) => (j === i ? { ...s, ...patch } : s))); };
  const changeSlab = (i, k, patch) => change(i, { slabs: sets[i].slabs.map((b, j) => (j === k ? { ...b, ...patch } : b)) });

  const save = async () => {
    onError('');
    try {
      const clean = await books.put('/tax-sets', { sets: sets.map((s) => ({ ...s, slabs: s.slabs.map((b, k) => ({ upTo: k === s.slabs.length - 1 ? null : b.upTo, rate: b.rate })) })) });
      setSets(clean); setDirty(false); onNotice('Tax slabs saved.');
    } catch (e) { onError(e.message); }
  };
  const reset = async () => {
    try { setSets(await books.post('/tax-sets/reset')); setDirty(false); setConfirmReset(false); onNotice('Tax slabs set back to the defaults.'); } catch (e) { onError(e.message); }
  };

  if (!sets) return <LoadingState />;

  return (
    <div className="card">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-700">Income-tax slab sets</h3>
          <p className="text-xs text-slate-500">Pick one on the P&amp;L page to estimate tax on the profit. Amounts in ₹, rates in %.</p>
        </div>
        <div className="flex gap-2">
          <button type="button" className="btn-secondary" onClick={() => { setDirty(true); setSets((ss) => [...ss, { id: '', name: 'My slabs', cessPercent: 4, rebateUpTo: 0, marginalRelief: false, slabs: [{ upTo: 300000, rate: 0 }, { upTo: null, rate: 10 }] }]); }}>+ New set</button>
          <button type="button" className="btn-secondary" onClick={() => setConfirmReset(true)}>Defaults</button>
          <button type="button" className="btn-primary" disabled={!dirty} onClick={save}>Save slabs</button>
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-2">
        {sets.map((s, i) => (
          <div key={s.id || `new-${i}`} className="rounded-lg border border-slate-200 p-3">
            <div className="mb-3 flex gap-2">
              <input aria-label="Slab set name" className="input-field font-medium" value={s.name} onChange={(e) => change(i, { name: e.target.value })} />
              {sets.length > 1 && <button type="button" className="text-xs text-red-600 hover:underline" onClick={() => { setDirty(true); setSets((ss) => ss.filter((_, j) => j !== i)); }}>Remove</button>}
            </div>
            <table className="mb-3 w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase text-slate-500"><th className="pb-1 font-medium">Income up to (₹)</th><th className="pb-1 font-medium">Rate %</th><th /></tr>
              </thead>
              <tbody>
                {s.slabs.map((b, k) => {
                  const last = k === s.slabs.length - 1;
                  return (
                    <tr key={k}>
                      <td className="py-1 pr-2">
                        {last ? <span className="px-3 text-slate-500">and above</span> : (
                          <input type="number" aria-label="Slab ends at" min="1" className="input-field py-1 tabular-nums" value={b.upTo ?? ''} onChange={(e) => changeSlab(i, k, { upTo: e.target.value === '' ? '' : Number(e.target.value) })} />
                        )}
                      </td>
                      <td className="w-24 py-1 pr-2"><input type="number" aria-label="Rate" min="0" max="100" step="0.5" className="input-field py-1" value={b.rate} onChange={(e) => changeSlab(i, k, { rate: Number(e.target.value) })} /></td>
                      <td className="w-8 py-1 text-right">
                        {s.slabs.length > 1 && <button type="button" aria-label="Remove slab" className="text-slate-400 hover:text-red-600" onClick={() => change(i, { slabs: s.slabs.filter((_, j) => j !== k) })}>✕</button>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <button type="button" className="mb-3 text-xs font-medium text-brand-700 hover:underline" onClick={() => {
              const slabs = [...s.slabs];
              const prevEnd = slabs.length > 1 ? Number(slabs[slabs.length - 2].upTo) || 0 : 0;
              slabs.splice(slabs.length - 1, 0, { upTo: prevEnd + 500000, rate: slabs[slabs.length - 1].rate });
              change(i, { slabs });
            }}>+ Add slab</button>
            <div className="grid grid-cols-2 gap-3 text-sm">
              <div><label className="label" htmlFor={`cess-${i}`}>Cess %</label><input id={`cess-${i}`} type="number" min="0" max="20" className="input-field py-1" value={s.cessPercent} onChange={(e) => change(i, { cessPercent: Number(e.target.value) })} /></div>
              <div><label className="label" htmlFor={`reb-${i}`}>No tax if income up to (₹)</label><input id={`reb-${i}`} type="number" min="0" className="input-field py-1" value={s.rebateUpTo || ''} placeholder="No rebate" onChange={(e) => change(i, { rebateUpTo: Number(e.target.value) || 0 })} /></div>
            </div>
            {s.rebateUpTo > 0 && (
              <label className="mt-2 flex items-center gap-2 text-xs text-slate-600">
                <input type="checkbox" checked={Boolean(s.marginalRelief)} onChange={(e) => change(i, { marginalRelief: e.target.checked })} />
                Marginal relief just above that limit (tax never more than the income over it)
              </label>
            )}
          </div>
        ))}
      </div>

      <Modal open={confirmReset} title="Use the default slabs?" onClose={() => setConfirmReset(false)} footer={<>
        <button type="button" className="btn-secondary" onClick={() => setConfirmReset(false)}>Cancel</button>
        <button type="button" className="btn-danger" onClick={reset}>Use defaults</button>
      </>}>
        <p className="text-sm text-slate-600">Your slab sets are replaced by the built-in ones (new regime, old regime, firm at 30%).</p>
      </Modal>
    </div>
  );
}
