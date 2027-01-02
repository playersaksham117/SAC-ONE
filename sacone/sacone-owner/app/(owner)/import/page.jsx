'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import PageHeader, { Alert, Modal } from '../../../components/ui';
import { apiUpload } from '../../../lib/api';
import { books, fyStart, inr, showDate, today } from '../../../lib/books';

const PER_PAGE = 100;
const MODE_LABEL = {
  entries: 'Income & expense list',
  bank: 'Bank statement: money in = income, money out = expense',
  pnl: 'Ready profit & loss',
};

function sourceOf(name) {
  const ext = name.toLowerCase().split('.').pop();
  if (ext === 'json') return 'json';
  if (ext === 'xlsx' || ext === 'xlsm') return 'excel';
  if (ext === 'pdf') return 'pdf';
  return 'csv';
}

export default function ImportPage() {
  const fileRef = useRef(null);
  const [file, setFile] = useState(null);
  const [reading, setReading] = useState(false);
  const [parsed, setParsed] = useState(null); // { mode, warnings }
  const [rows, setRows] = useState([]);
  const [pnlDate, setPnlDate] = useState('');
  const [page, setPage] = useState(0);
  const [bulkCat, setBulkCat] = useState('');
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  const [saving, setSaving] = useState(false);
  const [cats, setCats] = useState([]);
  const [history, setHistory] = useState([]);
  const [undoing, setUndoing] = useState(null);

  const loadHistory = useCallback(() => books.get('/imports').then(setHistory).catch(() => {}), []);
  useEffect(() => {
    books.get('/categories').then(setCats).catch(() => {});
    loadHistory();
  }, [loadHistory]);

  const reset = () => {
    setFile(null); setParsed(null); setRows([]); setPage(0); setBulkCat(''); setPnlDate('');
    if (fileRef.current) fileRef.current.value = '';
  };

  const read = async (f) => {
    setError(''); setResult(null); setParsed(null); setRows([]); setPage(0);
    if (!f) return;
    if (f.size > 15 * 1024 * 1024) { setError('The file is too large (15 MB at most).'); return; }
    setFile(f);
    setReading(true);
    try {
      const r = await apiUpload(`/api/owner-books/parse?name=${encodeURIComponent(f.name)}`, f);
      setParsed({ mode: r.mode, warnings: r.warnings || [] });
      setRows(r.rows.map((x, i) => ({ ...x, i, on: true, amount: x.amount, category: x.category || '', note: x.note || '', date: x.date || '' })));
      if (r.mode === 'pnl') {
        const dated = r.rows.find((x) => x.date)?.date;
        setPnlDate(dated || `${fyStart(today())}-03-31`);
      }
    } catch (e) {
      setError(e.message);
      setFile(null);
    } finally {
      setReading(false);
    }
  };

  const update = (i, patch) => setRows((rs) => rs.map((r) => (r.i === i ? { ...r, ...patch } : r)));
  const chosen = rows.filter((r) => r.on);
  const totals = useMemo(() => chosen.reduce((t, r) => {
    const a = Number(r.amount) || 0;
    if (r.kind === 'income') t.income += a; else t.expense += a;
    return t;
  }, { income: 0, expense: 0 }), [chosen]);
  const pages = Math.max(1, Math.ceil(rows.length / PER_PAGE));
  const shown = rows.slice(page * PER_PAGE, (page + 1) * PER_PAGE);
  const allShownOn = shown.length > 0 && shown.every((r) => r.on);
  const isPnl = parsed?.mode === 'pnl';
  const unsure = chosen.filter((r) => r.unsure).length;
  const missingDate = !isPnl && chosen.some((r) => !r.date);

  const applyBulk = () => {
    const name = bulkCat.trim();
    setRows((rs) => rs.map((r) => (r.on ? { ...r, category: name } : r)));
  };

  const save = async () => {
    setError(''); setSaving(true);
    try {
      const r = await books.post('/import', {
        fileName: file?.name,
        source: sourceOf(file?.name || ''),
        date: isPnl ? pnlDate : undefined,
        rows: chosen.map((x) => ({
          date: isPnl ? pnlDate : x.date, kind: x.kind, amount: Number(x.amount),
          category: x.category || null, group: x.group || null, note: x.note || null,
        })),
      });
      setResult(r);
      reset();
      loadHistory();
      books.get('/categories').then(setCats).catch(() => {});
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  const undo = async () => {
    try {
      const r = await books.post(`/imports/${undoing.id}/undo`);
      setResult({ undone: r.removed, fileName: undoing.fileName });
      setUndoing(null);
      loadHistory();
    } catch (e) { setError(e.message); setUndoing(null); }
  };

  return (
    <div>
      <PageHeader title="Upload" description="Add income and expenses from a file. Nothing is saved until you check the rows and press Add to my books." />

      <Alert message={error} />
      {result && !result.undone && (
        <Alert type="success" message={`Added ${result.added} entr${result.added === 1 ? 'y' : 'ies'}${result.skipped ? `; ${result.skipped} already in your books were skipped` : ''}.`} />
      )}
      {result?.undone !== undefined && <Alert type="success" message={`Took back ${result.undone} entr${result.undone === 1 ? 'y' : 'ies'} from ${result.fileName || 'that upload'}.`} />}

      {!parsed && (
        <div className="card mb-6">
          <label
            htmlFor="ob-file"
            className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 px-6 py-10 text-center hover:border-brand-500 hover:bg-brand-50/40"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => { e.preventDefault(); read(e.dataTransfer.files?.[0]); }}
          >
            <span className="text-3xl">📥</span>
            <span className="mt-2 text-sm font-semibold text-slate-800">{reading ? `Reading ${file?.name}…` : 'Choose a file or drop it here'}</span>
            <span className="mt-1 text-xs text-slate-500">Excel (.xlsx), PDF, CSV or JSON · up to 15 MB</span>
          </label>
          <input id="ob-file" ref={fileRef} type="file" className="sr-only" accept=".xlsx,.xlsm,.pdf,.csv,.txt,.tsv,.json" disabled={reading} onChange={(e) => read(e.target.files?.[0])} />
          <div className="mt-4 grid gap-3 text-xs text-slate-600 md:grid-cols-3">
            <Hint title="Income & expense list">Columns like Date, Type (income/expense), Amount, Category, Group, Note. Or separate Income and Expense amount columns.</Hint>
            <Hint title="Bank statement">The bank's Excel, CSV or PDF statement. Deposits become income, withdrawals expenses. Uploading the same statement again skips rows already added.</Hint>
            <Hint title="Ready P&L (Tally etc.)">A finished profit &amp; loss (To … / By …, or Particulars and Amount). Each line becomes a category total on the date you choose.</Hint>
          </div>
        </div>
      )}

      {parsed && (
        <div className="mb-6">
          <div className="card mb-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="text-sm font-semibold text-slate-800">{file?.name}</div>
                <div className="text-xs text-slate-500">Read as: {MODE_LABEL[parsed.mode]} · {rows.length} row{rows.length === 1 ? '' : 's'}</div>
              </div>
              <button type="button" className="btn-secondary" onClick={reset}>Choose another file</button>
            </div>
            {parsed.warnings.map((w) => <p key={w} className="mt-2 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">{w}</p>)}
            <div className="mt-4 flex flex-wrap items-end gap-3">
              {isPnl && (
                <div>
                  <label className="label" htmlFor="pnl-date">These figures are for (date)</label>
                  <input id="pnl-date" type="date" className="input-field" value={pnlDate} onChange={(e) => setPnlDate(e.target.value)} />
                </div>
              )}
              <div className="min-w-[14rem] flex-1">
                <label className="label" htmlFor="bulk-cat">Category for all ticked rows</label>
                <div className="flex gap-2">
                  <input id="bulk-cat" list="ob-cats-all" className="input-field" placeholder="e.g. Sales, Rent" value={bulkCat} onChange={(e) => setBulkCat(e.target.value)} />
                  <button type="button" className="btn-secondary" onClick={applyBulk}>Set</button>
                </div>
              </div>
            </div>
          </div>

          <div className="card overflow-hidden p-0 sm:p-0">
            <table className="w-full text-sm">
              <thead className="bg-slate-50">
                <tr className="text-left text-xs uppercase text-slate-500">
                  <th className="w-10 px-3 py-2"><input type="checkbox" aria-label="Tick all on this page" checked={allShownOn} onChange={() => { const ids = new Set(shown.map((r) => r.i)); setRows((rs) => rs.map((r) => (ids.has(r.i) ? { ...r, on: !allShownOn } : r))); }} /></th>
                  {!isPnl && <th className="px-2 py-2 font-medium">Date</th>}
                  <th className="px-2 py-2 font-medium">Type</th>
                  <th className="px-2 py-2 text-right font-medium">Amount (₹)</th>
                  <th className="px-2 py-2 font-medium">Category</th>
                  <th className="px-2 py-2 font-medium">Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {shown.map((r) => (
                  <tr key={r.i} className={!r.on ? 'opacity-40' : r.unsure ? 'bg-amber-50' : ''}>
                    <td className="px-3 py-1.5"><input type="checkbox" aria-label="Include row" checked={r.on} onChange={() => update(r.i, { on: !r.on })} /></td>
                    {!isPnl && (
                      <td className="px-2 py-1.5">
                        <input type="date" aria-label="Date" className="input-field w-[9.5rem] py-1" value={r.date} onChange={(e) => update(r.i, { date: e.target.value })} />
                      </td>
                    )}
                    <td className="px-2 py-1.5">
                      <select aria-label="Type" className={`input-field w-[7.5rem] py-1 ${r.kind === 'income' ? 'text-emerald-700' : 'text-rose-700'}`} value={r.kind} onChange={(e) => update(r.i, { kind: e.target.value, unsure: false })}>
                        <option value="income">Income</option><option value="expense">Expense</option>
                      </select>
                      {r.unsure && <span className="ml-1 rounded bg-amber-200 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-amber-900">check</span>}
                    </td>
                    <td className="px-2 py-1.5 text-right">
                      <input type="number" aria-label="Amount" min="0.01" step="0.01" className="input-field w-[8.5rem] py-1 text-right tabular-nums" value={r.amount} onChange={(e) => update(r.i, { amount: e.target.value })} />
                    </td>
                    <td className="px-2 py-1.5">
                      <input aria-label="Category" list={`ob-cats-${r.kind}`} className="input-field min-w-[9rem] py-1" placeholder="Uncategorised" value={r.category} onChange={(e) => update(r.i, { category: e.target.value })} />
                    </td>
                    <td className="px-2 py-1.5">
                      <input aria-label="Note" className="input-field min-w-[14rem] py-1" value={r.note} onChange={(e) => update(r.i, { note: e.target.value })} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {pages > 1 && (
              <div className="flex items-center justify-end gap-2 border-t border-slate-100 px-3 py-2 text-xs">
                <button type="button" className="btn-secondary min-h-0 px-2 py-1 text-xs" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>‹ Prev</button>
                <span className="text-slate-500">Page {page + 1} of {pages}</span>
                <button type="button" className="btn-secondary min-h-0 px-2 py-1 text-xs" disabled={page >= pages - 1} onClick={() => setPage((p) => p + 1)}>Next ›</button>
              </div>
            )}
          </div>

          <div className="sticky bottom-0 mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white/95 px-4 py-3 shadow-sm backdrop-blur">
            <div className="text-sm">
              <span className="font-medium">{chosen.length}</span> to add ·{' '}
              <span className="text-emerald-700">income {inr(totals.income)}</span> ·{' '}
              <span className="text-rose-700">expenses {inr(totals.expense)}</span>
              {unsure > 0 && <span className="ml-2 text-amber-700">· {unsure} marked “check”</span>}
              {missingDate && <span className="ml-2 text-red-600">· some ticked rows have no date</span>}
            </div>
            <button type="button" className="btn-primary" disabled={saving || !chosen.length || missingDate || (isPnl && !pnlDate)} onClick={save}>
              {saving ? 'Adding…' : 'Add to my books'}
            </button>
          </div>
        </div>
      )}

      <datalist id="ob-cats-income">{cats.filter((c) => c.kind === 'income').map((c) => <option key={c.id} value={c.name} />)}</datalist>
      <datalist id="ob-cats-expense">{cats.filter((c) => c.kind === 'expense').map((c) => <option key={c.id} value={c.name} />)}</datalist>
      <datalist id="ob-cats-all">{[...new Set(cats.map((c) => c.name))].map((n) => <option key={n} value={n} />)}</datalist>

      <div className="card">
        <h3 className="mb-2 text-sm font-semibold text-slate-700">Past uploads</h3>
        {history.length === 0 ? <p className="text-sm text-slate-500">None yet.</p> : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-left text-xs uppercase text-slate-500">
                <th className="py-2 font-medium">When</th><th className="py-2 font-medium">File</th>
                <th className="py-2 text-right font-medium">Added</th><th className="py-2 text-right font-medium">Skipped</th>
                <th className="py-2 text-right font-medium">Still in books</th><th className="py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {history.map((h) => (
                <tr key={h.id}>
                  <td className="whitespace-nowrap py-2">{showDate(h.createdAt.slice(0, 10))}</td>
                  <td className="py-2">{h.fileName || '—'} <span className="text-xs uppercase text-slate-400">{h.source}</span></td>
                  <td className="py-2 text-right tabular-nums">{h.added}</td>
                  <td className="py-2 text-right tabular-nums">{h.skipped}</td>
                  <td className="py-2 text-right tabular-nums">{h.stillThere}</td>
                  <td className="py-2 text-right">
                    {h.stillThere > 0 && <button type="button" className="text-xs font-medium text-red-600 hover:underline" onClick={() => setUndoing(h)}>Undo</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="mt-3 text-xs text-slate-500">To change single rows after adding them, use <Link href="/entries" className="text-brand-700 hover:underline">Income &amp; Expense</Link>.</p>
      </div>

      <Modal
        open={Boolean(undoing)}
        title="Undo this upload?"
        onClose={() => setUndoing(null)}
        footer={<>
          <button type="button" className="btn-secondary" onClick={() => setUndoing(null)}>Cancel</button>
          <button type="button" className="btn-danger" onClick={undo}>Remove {undoing?.stillThere} entr{undoing?.stillThere === 1 ? 'y' : 'ies'}</button>
        </>}
      >
        <p className="text-sm text-slate-600">Every entry still in your books from <b>{undoing?.fileName || 'this upload'}</b> will be removed, including any you edited since. This cannot be undone.</p>
      </Modal>
    </div>
  );
}

function Hint({ title, children }) {
  return (
    <div className="rounded-lg bg-slate-50 p-3">
      <div className="mb-1 font-semibold text-slate-700">{title}</div>
      {children}
    </div>
  );
}
