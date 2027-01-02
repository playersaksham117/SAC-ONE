'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import PageHeader, { Alert, EmptyState, LoadingState, Modal } from '../../../components/ui';
import { books, inr, showDate, today } from '../../../lib/books';

const PAGE = 200;
const SOURCE_LABEL = { erp_bill: 'ERP bill profit', manual: 'By hand', json: 'JSON', csv: 'CSV', excel: 'Excel', pdf: 'PDF' };

export default function EntriesPage() {
  const [filters, setFilters] = useState(null);
  const [data, setData] = useState(null);
  const [cats, setCats] = useState([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [selected, setSelected] = useState(new Set());
  const [editing, setEditing] = useState(null); // {} = new entry
  const [limit, setLimit] = useState(PAGE);
  const [confirmDelete, setConfirmDelete] = useState(false);

  // Filters can come from a P&L link (?from=&to=&categoryId=).
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    setFilters({ from: q.get('from') || '', to: q.get('to') || '', kind: q.get('kind') || '', categoryId: q.get('categoryId') || '', q: '' });
  }, []);

  const loadCats = useCallback(() => books.get('/categories').then(setCats).catch(() => {}), []);
  useEffect(() => { loadCats(); }, [loadCats]);

  const load = useCallback(() => {
    if (!filters) return;
    setError('');
    books.get('/entries', { ...filters, limit })
      .then((d) => { setData(d); setSelected(new Set()); })
      .catch((e) => setError(e.message));
  }, [filters, limit]);
  useEffect(() => {
    const t = setTimeout(load, filters?.q ? 250 : 0);
    return () => clearTimeout(t);
  }, [load, filters?.q]);

  const set = (patch) => { setLimit(PAGE); setFilters((f) => ({ ...f, ...patch })); };
  const anyFilter = filters && Object.values(filters).some(Boolean);

  const toggle = (id) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allShown = data?.entries.length > 0 && data.entries.every((e) => selected.has(e.id));

  const removeSelected = async () => {
    try {
      const r = await books.post('/entries/delete', { ids: [...selected] });
      setNotice(`Deleted ${r.removed} entr${r.removed === 1 ? 'y' : 'ies'}.`);
      setConfirmDelete(false);
      load(); loadCats();
    } catch (e) { setError(e.message); }
  };

  const catName = cats.find((c) => c.id === filters?.categoryId)?.name;

  return (
    <div>
      <PageHeader
        title="Income & Expense"
        description="Everything in your books. Add by hand here, or upload files from the Upload tab."
        actions={<button type="button" className="btn-primary" onClick={() => setEditing({})}>+ Add entry</button>}
      />

      {filters && (
        <div className="card mb-4 grid grid-cols-2 gap-3 md:grid-cols-6">
          <div className="col-span-2">
            <label className="label" htmlFor="f-q">Search</label>
            <input id="f-q" className="input-field" placeholder="Note or category" value={filters.q} onChange={(e) => set({ q: e.target.value })} />
          </div>
          <div>
            <label className="label" htmlFor="f-from">From</label>
            <input id="f-from" type="date" className="input-field" value={filters.from} onChange={(e) => set({ from: e.target.value })} />
          </div>
          <div>
            <label className="label" htmlFor="f-to">To</label>
            <input id="f-to" type="date" className="input-field" value={filters.to} onChange={(e) => set({ to: e.target.value })} />
          </div>
          <div>
            <label className="label" htmlFor="f-kind">Type</label>
            <select id="f-kind" className="input-field" value={filters.kind} onChange={(e) => set({ kind: e.target.value, categoryId: '' })}>
              <option value="">Both</option><option value="income">Income</option><option value="expense">Expense</option>
            </select>
          </div>
          <div>
            <label className="label" htmlFor="f-cat">Category</label>
            <select id="f-cat" className="input-field" value={filters.categoryId} onChange={(e) => set({ categoryId: e.target.value })}>
              <option value="">All</option>
              <option value="none">Uncategorised</option>
              {cats.filter((c) => !filters.kind || c.kind === filters.kind).map((c) => (
                <option key={c.id} value={c.id}>{c.kind === 'income' ? '＋' : '−'} {c.name}</option>
              ))}
            </select>
          </div>
          {anyFilter && (
            <div className="col-span-2 md:col-span-6">
              <button type="button" className="text-sm text-brand-700 hover:underline" onClick={() => set({ from: '', to: '', kind: '', categoryId: '', q: '' })}>
                Clear filters{catName ? ` (showing ${catName})` : ''}
              </button>
            </div>
          )}
        </div>
      )}

      <Alert message={error} />
      <Alert type="success" message={notice} />

      {!data && !error && <LoadingState />}
      {data && (
        <>
          <div className="mb-3 grid grid-cols-3 gap-3">
            <Sum label="Income" value={data.income} tone="text-emerald-700" />
            <Sum label="Expenses" value={data.expense} tone="text-rose-700" />
            <Sum label={data.profit >= 0 ? 'Profit' : 'Loss'} value={Math.abs(data.profit)} tone={data.profit >= 0 ? 'text-slate-900' : 'text-rose-700'} />
          </div>

          {selected.size > 0 && (
            <div className="mb-3 flex items-center justify-between rounded-lg bg-slate-900 px-4 py-2 text-sm text-white">
              <span>{selected.size} selected</span>
              <button type="button" className="rounded-md bg-red-600 px-3 py-1.5 text-xs font-medium hover:bg-red-700" onClick={() => setConfirmDelete(true)}>Delete</button>
            </div>
          )}

          {data.entries.length === 0 ? (
            <EmptyState title={anyFilter ? 'No entries match' : 'No entries yet'} description={anyFilter ? 'Change or clear the filters.' : 'Add your first income or expense, or upload a file.'} />
          ) : (
            <div className="card overflow-hidden p-0 sm:p-0">
              <table className="w-full text-sm">
                <thead className="bg-slate-50">
                  <tr className="text-left text-xs uppercase text-slate-500">
                    <th className="w-10 px-3 py-2"><input type="checkbox" aria-label="Select all shown" checked={allShown} onChange={() => setSelected(allShown ? new Set() : new Set(data.entries.map((e) => e.id)))} /></th>
                    <th className="px-3 py-2 font-medium">Date</th>
                    <th className="px-3 py-2 font-medium">Category</th>
                    <th className="px-3 py-2 font-medium">Note</th>
                    <th className="px-3 py-2 text-right font-medium">Amount</th>
                    <th className="px-3 py-2 font-medium">From</th>
                    <th className="px-3 py-2" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.entries.map((e) => (
                    <tr key={e.id} className={selected.has(e.id) ? 'bg-brand-50' : 'hover:bg-slate-50'}>
                      <td className="px-3 py-2"><input type="checkbox" aria-label="Select entry" checked={selected.has(e.id)} onChange={() => toggle(e.id)} /></td>
                      <td className="whitespace-nowrap px-3 py-2">{showDate(e.date)}</td>
                      <td className="px-3 py-2">
                        <div>{e.category}</div>
                        {e.group && <div className="text-xs text-slate-400">{e.group}</div>}
                      </td>
                      <td className="max-w-[24rem] px-3 py-2 text-slate-600"><span className="line-clamp-2">{e.note}</span></td>
                      <td className={`whitespace-nowrap px-3 py-2 text-right font-medium tabular-nums ${e.kind === 'income' ? 'text-emerald-700' : 'text-rose-700'}`}>
                        {e.kind === 'income' ? '+' : '−'} {inr(e.amount)}
                      </td>
                      <td className="px-3 py-2 text-xs text-slate-500">{SOURCE_LABEL[e.source] || e.source}{e.erpBill && e.edited ? ' · edited' : ''}</td>
                      <td className="px-3 py-2 text-right"><button type="button" className="text-xs font-medium text-brand-700 hover:underline" onClick={() => setEditing(e)}>Edit</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="flex items-center justify-between border-t border-slate-100 px-3 py-2 text-xs text-slate-500">
                <span>Showing {data.entries.length} of {data.total}</span>
                {data.entries.length < data.total && (
                  <button type="button" className="font-medium text-brand-700 hover:underline" onClick={() => setLimit((l) => l + PAGE)}>Show more</button>
                )}
              </div>
            </div>
          )}
        </>
      )}

      {editing && (
        <EntryDialog
          entry={editing}
          cats={cats}
          onClose={() => setEditing(null)}
          onSaved={(msg) => { setEditing(null); setNotice(msg); load(); loadCats(); }}
          onAdded={() => { setNotice('Entry added.'); load(); loadCats(); }}
        />
      )}

      <Modal
        open={confirmDelete}
        title="Delete entries?"
        onClose={() => setConfirmDelete(false)}
        footer={<>
          <button type="button" className="btn-secondary" onClick={() => setConfirmDelete(false)}>Cancel</button>
          <button type="button" className="btn-danger" onClick={removeSelected}>Delete {selected.size}</button>
        </>}
      >
        <p className="text-sm text-slate-600">The {selected.size} selected entr{selected.size === 1 ? 'y' : 'ies'} will be removed from your books. This cannot be undone.</p>
      </Modal>
    </div>
  );
}

function Sum({ label, value, tone }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
      <div className="text-xs text-slate-500">{label}</div>
      <div className={`text-lg font-semibold tabular-nums ${tone}`}>{inr(value)}</div>
    </div>
  );
}

const NEW = '__new__';

function EntryDialog({ entry, cats, onClose, onSaved, onAdded }) {
  const isNew = !entry.id;
  const [form, setForm] = useState({
    date: entry.date || today(),
    kind: entry.kind || 'expense',
    amount: entry.amount ?? '',
    categoryId: entry.categoryId || '',
    newCategory: '',
    note: entry.note || '',
  });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const options = useMemo(() => cats.filter((c) => c.kind === form.kind), [cats, form.kind]);
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));

  const save = async (e, again = false) => {
    e?.preventDefault();
    setError('');
    setSaving(true);
    const body = { date: form.date, kind: form.kind, amount: Number(form.amount), note: form.note };
    if (form.categoryId === NEW) body.category = form.newCategory.trim();
    else body.categoryId = form.categoryId || null;
    if (form.categoryId === NEW && !body.category) { setError('Type the new category name'); setSaving(false); return; }
    try {
      if (isNew) await books.post('/entries', body);
      else await books.put(`/entries/${entry.id}`, body);
      if (again) {
        setForm((f) => ({ ...f, amount: '', note: '', categoryId: f.categoryId === NEW ? '' : f.categoryId, newCategory: '' }));
        onAdded();
        return;
      }
      onSaved(isNew ? 'Entry added.' : 'Entry saved.');
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      title={isNew ? 'Add income or expense' : 'Edit entry'}
      onClose={onClose}
      footer={<>
        <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
        {isNew && <button type="button" className="btn-secondary" disabled={saving} onClick={(e) => save(e, true)}>Save &amp; add another</button>}
        <button type="submit" form="entry-form" className="btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
      </>}
    >
      <form id="entry-form" onSubmit={save} className="space-y-4">
        <Alert message={error} />
        <div className="grid grid-cols-2 gap-2">
          {['income', 'expense'].map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => set({ kind: k, categoryId: k === form.kind ? form.categoryId : '' })}
              className={`rounded-lg border px-3 py-2.5 text-sm font-medium ${form.kind === k
                ? (k === 'income' ? 'border-emerald-500 bg-emerald-50 text-emerald-800' : 'border-rose-500 bg-rose-50 text-rose-800')
                : 'border-slate-300 bg-white text-slate-600'}`}
            >
              {k === 'income' ? '＋ Income' : '− Expense'}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label" htmlFor="e-date">Date</label>
            <input id="e-date" type="date" className="input-field" value={form.date} onChange={(e) => set({ date: e.target.value })} required />
          </div>
          <div>
            <label className="label" htmlFor="e-amt">Amount (₹)</label>
            <input id="e-amt" type="number" inputMode="decimal" min="0.01" step="0.01" className="input-field" value={form.amount} onChange={(e) => set({ amount: e.target.value })} required autoFocus />
          </div>
        </div>
        <div>
          <label className="label" htmlFor="e-cat">Category</label>
          <select id="e-cat" className="input-field" value={form.categoryId} onChange={(e) => set({ categoryId: e.target.value })}>
            <option value="">Uncategorised</option>
            {options.map((c) => <option key={c.id} value={c.id}>{c.name}{c.group ? ` · ${c.group}` : ''}</option>)}
            <option value={NEW}>+ New category…</option>
          </select>
          {form.categoryId === NEW && (
            <input className="input-field mt-2" placeholder={form.kind === 'income' ? 'e.g. Sales, Interest, Rent received' : 'e.g. Rent, Salary, Electricity'} value={form.newCategory} onChange={(e) => set({ newCategory: e.target.value })} />
          )}
        </div>
        <div>
          <label className="label" htmlFor="e-note">Note</label>
          <input id="e-note" className="input-field" value={form.note} maxLength={500} onChange={(e) => set({ note: e.target.value })} placeholder="Optional" />
        </div>
        {!isNew && entry.erpBill && <p className="text-xs text-slate-500">This bill&apos;s profit comes from the ERP. Your edit is kept when the ERP figures refresh; tax (your %) is taken on the firm&apos;s total.</p>}
        {!isNew && !entry.erpBill && entry.source !== 'manual' && <p className="text-xs text-slate-500">Added from an upload ({SOURCE_LABEL[entry.source] || entry.source}).</p>}
      </form>
    </Modal>
  );
}
