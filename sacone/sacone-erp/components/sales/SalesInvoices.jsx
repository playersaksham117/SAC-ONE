'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../../lib/api';
import { useAuth } from '../../lib/auth-context';
import { useLiveRefresh } from '../../lib/live';
import { documentHtml, saleDocument } from '../../lib/bill-document';
import { downloadCsv, toCsv } from '../../lib/csv';
import { SALES_ITEM_COLUMNS, firmSlug } from '../../lib/item-register';
import PageHeader, { Alert, LoadingState } from '../ui';
import DocumentDialog from '../documents/DocumentDialog';
import BulkDocumentBar from '../documents/BulkDocumentBar';
import { runEach } from '../../lib/bulk-documents';
import { shareFileName } from '../../lib/document-share';
import EditInvoiceDialog from './EditInvoiceDialog';
import ConvertQuickBillDialog from './ConvertQuickBillDialog';
import ShortDescriptionDialog from './ShortDescriptionDialog';
import CreditNoteDialog from '../notes/CreditNoteDialog';
import { loadCreditNote } from '../../lib/note-documents';
import { EmptyPanel, StatCard, Toolbar } from '../module-ui';

const money = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (iso) => (iso ? new Date(iso).toLocaleDateString('en-IN') : '');
const today = () => new Date().toISOString().slice(0, 10);

const INVOICE_COLUMNS = [
  { label: 'Invoice', value: (s) => s.invoiceNumber },
  { label: 'Date', value: (s) => s.createdAt },
  { label: 'Customer PO no.', value: (s) => s.customerPoNumber },
  { label: 'Customer PO date', value: (s) => s.customerPoDate },
  { label: 'Customer', value: (s) => s.customerName || 'Walk-in' },
  { label: 'Phone', value: (s) => s.customerPhone },
  { label: 'Warehouse', value: (s) => s.warehouseName },
  { label: 'Status', value: (s) => s.status },
  { label: 'Payment', value: (s) => s.paymentStatus },
  { label: 'Subtotal', value: (s) => s.subtotal },
  { label: 'Discount', value: (s) => (s.itemDiscountTotal || 0) + (s.invoiceDiscount || 0) },
  { label: 'Taxable', value: (s) => s.taxableAmount },
  { label: 'CGST', value: (s) => s.cgstAmount },
  { label: 'SGST', value: (s) => s.sgstAmount },
  { label: 'IGST', value: (s) => s.igstAmount },
  { label: 'GST', value: (s) => s.gstAmount },
  { label: 'Net amount', value: (s) => s.grandTotal },
  { label: 'Paid', value: (s) => s.amountPaid },
  { label: 'Due', value: (s) => s.amountCredit },
  { label: 'Cashier', value: (s) => s.createdByName },
];

const EMPTY_FILTERS = {
  search: '', dateFrom: '', dateTo: '', series: '', payment: '', status: '', customerType: '', minAmount: '', maxAmount: '',
};

function queryString(filters, limit, sort) {
  const q = new URLSearchParams({ limit: String(limit) });
  for (const key of Object.keys(EMPTY_FILTERS)) if (filters[key]) q.set(key, filters[key]);
  if (filters.status === 'voided') q.set('includeVoided', 'true');
  if (sort) { q.set('sort', sort.col); q.set('dir', sort.dir); }
  return q.toString();
}

/** Sortable header: first click sorts high→low / newest first (A→Z for text), next click reverses. */
function SortTh({ col, sort, setSort, align = 'left', text = false, children }) {
  const active = sort.col === col;
  const first = text ? 'asc' : 'desc';
  return (
    <th className={`px-4 py-3 ${align === 'right' ? 'text-right' : 'text-left'}`} aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button
        type="button"
        className={`inline-flex items-center gap-1 whitespace-nowrap uppercase tracking-wide hover:text-slate-900 ${active ? 'text-slate-900' : ''}`}
        onClick={() => setSort((s) => ({ col, dir: s.col === col ? (s.dir === 'asc' ? 'desc' : 'asc') : first }))}
        title="Sort"
      >
        {children}
        <span className={active ? '' : 'text-slate-300'} aria-hidden>{active ? (sort.dir === 'asc' ? '▲' : '▼') : '↕'}</span>
      </button>
    </th>
  );
}

export default function SalesInvoices() {
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [applied, setApplied] = useState(filters);
  // Billing order by default: newest bill number first
  const [sort, setSort] = useState({ col: 'invoice', dir: 'desc' });
  /** Drop-downs apply at once; typed boxes (search, dates, amounts) apply on Apply / Enter. */
  const pick = (key, value) => { setFilters((f) => ({ ...f, [key]: value })); setApplied((a) => ({ ...a, [key]: value })); };
  const anyFilter = Object.keys(EMPTY_FILTERS).some((k) => k !== 'series' && applied[k]);
  const [data, setData] = useState({ items: [], total: 0 });
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState('');
  const [openId, setOpenId] = useState(null);
  const [editId, setEditId] = useState(null);
  const [convertId, setConvertId] = useState(null);
  const [returnId, setReturnId] = useState(null);
  const [noteId, setNoteId] = useState(null);
  const [message, setMessage] = useState('');
  const { session, checkPermission } = useAuth();
  const canReturn = checkPermission('pos.returns.create');
  const canDescribe = checkPermission('pos.sales.create');
  const [descId, setDescId] = useState(null);
  // Only the owner may change or delete a bill.
  const isOwner = ['owner_admin', 'firm_admin'].includes(session?.user?.roleSlug);

  const load = useCallback(async (silent = false) => {
    if (silent !== true) setLoading(true);
    try {
      setData(await apiRequest(`/api/pos/sales?${queryString(applied, 200, sort)}`));
      setError('');
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [applied, sort]);

  useEffect(() => { load(); }, [load]);
  useLiveRefresh(() => load(true), { tables: ['pos_sales', 'pos_payments', 'pos_sales_returns', 'customers'] });

  const exportCsv = async () => {
    setExporting(true);
    try {
      const all = await apiRequest(`/api/pos/sales?${queryString(applied, 5000, sort)}`);
      const range = [applied.dateFrom, applied.dateTo].filter(Boolean).join('_to_') || today();
      downloadCsv(`sales-invoices-${range}.csv`, toCsv(all.items, INVOICE_COLUMNS));
    } catch (e) {
      setError(e.message);
    } finally {
      setExporting(false);
    }
  };

  /** Item-wise: one row per invoice line with firm, customer, HSN, rate, taxes (same filters). */
  const exportItemsCsv = async () => {
    setExporting(true);
    try {
      const all = await apiRequest(`/api/pos/sales/item-lines?${queryString(applied, 5000, sort)}`);
      const range = [applied.dateFrom, applied.dateTo].filter(Boolean).join('_to_') || today();
      downloadCsv(`sales-items-${firmSlug(all.items)}-${range}.csv`, toCsv(all.items, SALES_ITEM_COLUMNS));
    } catch (e) {
      setError(e.message);
    } finally {
      setExporting(false);
    }
  };

  const deleteInvoice = async (s) => {
    const reason = window.prompt(`Delete invoice ${s.invoiceNumber} (${money(s.grandTotal)})?
Its items go back to stock and any credit comes off the customer.

Reason (optional):`);
    if (reason === null) return;
    try {
      await apiRequest(`/api/pos/sales/${s.id}`, { method: 'DELETE', body: JSON.stringify({ reason }) });
      setMessage(`Invoice ${s.invoiceNumber} deleted; stock restored.`);
      setError('');
      load(true);
    } catch (e) {
      setError(e.message);
    }
  };

  const rows = data.items || [];
  const sum = (key) => rows.reduce((s, r) => s + Number(r[key] || 0), 0);

  // Ticked rows for Print / PDF / CSV / Delete together; a new search or sort starts afresh.
  const [selected, setSelected] = useState(() => new Set());
  useEffect(() => { setSelected(new Set()); }, [applied, sort]);
  const picked = rows.filter((r) => selected.has(r.id));
  const allTicked = rows.length > 0 && picked.length === rows.length;
  const tick = (id) => setSelected((cur) => { const next = new Set(cur); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const tickAll = () => setSelected(allTicked ? new Set() : new Set(rows.map((r) => r.id)));

  const loadPicked = async (onProgress) => {
    const docs = [];
    for (let i = 0; i < picked.length; i += 1) {
      const doc = await loadInvoice(picked[i].id);
      doc.fileName = shareFileName(picked[i].invoiceNumber, 'Invoice');
      docs.push(doc);
      onProgress(i + 1, picked.length);
    }
    return docs;
  };
  const pickedName = () => (picked.length === 1 ? picked[0].invoiceNumber.replace(/[^A-Za-z0-9-]+/g, '-') : `${picked.length}-invoices-${today()}`);
  const pickedCsv = () => downloadCsv(`sales-invoices-${pickedName()}.csv`, toCsv(picked, INVOICE_COLUMNS));
  const pickedItemsCsv = async () => {
    const numbers = new Set(picked.map((r) => r.invoiceNumber));
    const all = await apiRequest(`/api/pos/sales/item-lines?${queryString(applied, 5000, sort)}`);
    const lines = (all.items || []).filter((l) => numbers.has(l.number));
    downloadCsv(`sales-items-${firmSlug(lines)}-${pickedName()}.csv`, toCsv(lines, SALES_ITEM_COLUMNS));
  };
  const deletePicked = async () => {
    const can = picked.filter((r) => r.status === 'completed');
    const skip = picked.length - can.length;
    if (!can.length) throw new Error('None of the ticked invoices can be deleted (only completed bills, not returned or already deleted ones).');
    const total = can.reduce((t, r) => t + Number(r.grandTotal || 0), 0);
    const reason = window.prompt(`Delete ${can.length} invoice${can.length === 1 ? '' : 's'} (${money(total)})?
${can.slice(0, 8).map((r) => r.invoiceNumber).join(', ')}${can.length > 8 ? ` and ${can.length - 8} more` : ''}${skip ? `
${skip} ticked bill${skip === 1 ? ' is' : 's are'} returned or deleted already and will be left as ${skip === 1 ? 'it is' : 'they are'}.` : ''}
Their items go back to stock and any credit comes off the customers.

Reason (optional):`);
    if (reason === null) return;
    const { done, failed } = await runEach(can, (r) => apiRequest(`/api/pos/sales/${r.id}`, { method: 'DELETE', body: JSON.stringify({ reason }) }));
    setSelected(new Set());
    setMessage(done ? `${done} invoice${done === 1 ? '' : 's'} deleted; stock restored.` : '');
    setError(failed.length ? `Not deleted: ${failed.map((f) => `${f.item.invoiceNumber} (${f.error})`).join('; ')}` : '');
    load(true);
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Sales Invoices"
        description="Bills from SAC-POS phones and the ERP. Print 58 mm / 80 mm receipts or A5 / A4 invoices, save PDFs and export CSV."
        actions={(
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-secondary" onClick={exportCsv} disabled={exporting} title="One row per invoice">{exporting ? 'Exporting…' : '⬇ Export CSV'}</button>
            <button type="button" className="btn-secondary" onClick={exportItemsCsv} disabled={exporting} title="One row per item: firm, invoice, customer, product, HSN, qty, rate, discount, taxable, CGST / SGST / IGST, totals">⬇ Item-wise CSV</button>
          </div>
        )}
      />
      <Alert message={error} />
      <Alert type="success" message={message} />

      <Toolbar>
        <input
          className="input-field w-full sm:w-64"
          placeholder="Invoice, customer, phone or PO no."
          value={filters.search}
          onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value }))}
          onKeyDown={(e) => { if (e.key === 'Enter') setApplied(filters); }}
        />
        <label className="flex items-center gap-2 text-sm text-slate-500">
          From <input type="date" className="input-field w-auto" value={filters.dateFrom} onChange={(e) => setFilters((f) => ({ ...f, dateFrom: e.target.value }))} />
        </label>
        <label className="flex items-center gap-2 text-sm text-slate-500">
          To <input type="date" className="input-field w-auto" value={filters.dateTo} onChange={(e) => setFilters((f) => ({ ...f, dateTo: e.target.value }))} />
        </label>
        <label className="flex items-center gap-2 text-sm text-slate-500">
          Amount ₹
          <input type="number" min="0" step="any" className="input-field w-24" placeholder="min" value={filters.minAmount}
            onChange={(e) => setFilters((f) => ({ ...f, minAmount: e.target.value }))} onKeyDown={(e) => { if (e.key === 'Enter') setApplied(filters); }} aria-label="Minimum net amount" />
          –
          <input type="number" min="0" step="any" className="input-field w-24" placeholder="max" value={filters.maxAmount}
            onChange={(e) => setFilters((f) => ({ ...f, maxAmount: e.target.value }))} onKeyDown={(e) => { if (e.key === 'Enter') setApplied(filters); }} aria-label="Maximum net amount" />
        </label>
        <button type="button" className="btn-primary" onClick={() => setApplied(filters)}>Apply</button>
        {anyFilter && (
          <button type="button" className="btn-secondary" onClick={() => { const empty = { ...EMPTY_FILTERS, series: applied.series }; setFilters(empty); setApplied(empty); }}>Clear filters</button>
        )}
      </Toolbar>
      <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="sales-filters">
        <select className="input-field w-auto" value={applied.payment} onChange={(e) => pick('payment', e.target.value)} aria-label="Filter by payment">
          <option value="">Payment: all</option>
          <option value="paid">Paid</option>
          <option value="partial">Partly paid</option>
          <option value="credit">Credit (unpaid)</option>
          <option value="due">Has a balance due</option>
        </select>
        <select className="input-field w-auto" value={applied.status} onChange={(e) => pick('status', e.target.value)} aria-label="Filter by status">
          <option value="">Status: active bills</option>
          <option value="completed">Completed</option>
          <option value="returned_any">Returned (full or part)</option>
          <option value="voided">Deleted</option>
        </select>
        <select className="input-field w-auto" value={applied.customerType} onChange={(e) => pick('customerType', e.target.value)} aria-label="Filter by customer type">
          <option value="">Customers: all</option>
          <option value="registered">Named customers</option>
          <option value="walkin">Walk-in</option>
        </select>
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
        <span className="text-slate-500">Show</span>
        {[['', 'All bills'], ['gst', 'GST invoices'], ['quick', 'Quick Bills (walk-in / unregistered)']].map(([v, l]) => (
          <button key={v} type="button" className={`rounded-full px-3 py-1 ${applied.series === v ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'}`}
            onClick={() => { setFilters((f) => ({ ...f, series: v })); setApplied((a) => ({ ...a, series: v })); }}>{l}</button>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatCard label="Invoices" value={data.total} compact />
        <StatCard label="Taxable (shown)" value={money(sum('taxableAmount'))} compact />
        <StatCard label="GST (shown)" value={money(sum('gstAmount'))} compact />
        <StatCard label="Net sales (shown)" value={money(sum('grandTotal'))} compact />
        <StatCard label="Due (shown)" value={money(sum('amountCredit'))} tone={sum('amountCredit') > 0 ? 'warning' : 'default'} compact />
      </div>

      {loading ? <LoadingState /> : rows.length === 0 ? (
        <EmptyPanel title="No invoices" description="Sales made on SAC-POS phones appear here once they sync." />
      ) : (
        <>
        {picked.length > 0 && (
          <BulkDocumentBar
            count={picked.length}
            noun="invoice"
            onClear={() => setSelected(new Set())}
            loadDocs={loadPicked}
            fileBase={`Invoices-${pickedName()}`}
            exports={[
              { label: '⬇ CSV', title: 'One row per ticked invoice', run: pickedCsv },
              { label: '⬇ Item-wise CSV', title: 'One row per item of the ticked invoices: firm, customer, HSN, rate, taxes', run: pickedItemsCsv },
            ]}
            remove={isOwner ? { label: '🗑 Delete', title: 'Delete the ticked bills (owner only); stock goes back', run: deletePicked } : null}
          />
        )}
        <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="w-10 py-3 pl-4">
                  <input type="checkbox" className="h-4 w-4 cursor-pointer" checked={allTicked} ref={(el) => { if (el) el.indeterminate = picked.length > 0 && !allTicked; }}
                    onChange={tickAll} aria-label={allTicked ? 'Untick all invoices' : 'Tick all invoices shown'} />
                </th>
                <SortTh col="invoice" sort={sort} setSort={setSort}>Invoice</SortTh>
                <SortTh col="date" sort={sort} setSort={setSort}>Date</SortTh>
                <SortTh col="customer" sort={sort} setSort={setSort} text>Customer</SortTh>
                <th className="px-4 py-3">Payment</th>
                <SortTh col="taxable" sort={sort} setSort={setSort} align="right">Taxable value</SortTh>
                <SortTh col="gst" sort={sort} setSort={setSort} align="right">GST</SortTh>
                <SortTh col="total" sort={sort} setSort={setSort} align="right">Net amount</SortTh>
                <SortTh col="due" sort={sort} setSort={setSort} align="right">Due</SortTh>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((s) => (
                <tr key={s.id} className={selected.has(s.id) ? 'bg-brand-50/60' : 'hover:bg-slate-50'}>
                  <td className="w-10 py-3 pl-4">
                    <input type="checkbox" className="h-4 w-4 cursor-pointer" checked={selected.has(s.id)} onChange={() => tick(s.id)} aria-label={`Tick invoice ${s.invoiceNumber}`} />
                  </td>
                  <td className="px-4 py-3 font-mono text-xs font-semibold">
                    {s.invoiceNumber}
                    {s.documentType === 'quick_bill' && <span className="ml-1 rounded-full bg-violet-50 px-1.5 py-0.5 font-sans text-[10px] font-semibold text-violet-700">Quick Bill</span>}
                    {s.customerPoNumber && (
                      <div className="font-sans text-[11px] font-normal text-slate-500">
                        PO {s.customerPoNumber}{s.customerPoDate ? ` · ${new Date(s.customerPoDate).toLocaleDateString('en-IN')}` : ''}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3 text-slate-500">{day(s.createdAt)}</td>
                  <td className="px-4 py-3">{s.customerIsWalkIn ? 'Walk-in' : s.customerName}</td>
                  <td className="px-4 py-3 capitalize text-slate-600">{(s.paymentStatus || '').replace(/_/g, ' ')}{s.status !== 'completed' ? ` · ${s.status.replace(/_/g, ' ')}` : ''}</td>
                  <td className="px-4 py-3 text-right text-slate-700">{money(s.taxableAmount)}</td>
                  <td className="px-4 py-3 text-right text-slate-700" title={s.igstAmount > 0 ? `IGST ${money(s.igstAmount)}` : `CGST ${money(s.cgstAmount)} + SGST ${money(s.sgstAmount)}`}>
                    {money(s.gstAmount)}
                    <div className="text-[11px] text-slate-400">{s.igstAmount > 0 ? 'IGST' : 'CGST + SGST'}</div>
                  </td>
                  <td className="px-4 py-3 text-right font-semibold">{money(s.grandTotal)}</td>
                  <td className={`px-4 py-3 text-right ${s.amountCredit > 0 ? 'text-amber-700' : 'text-slate-400'}`}>{s.amountCredit > 0 ? money(s.amountCredit) : '—'}</td>
                  <td className="px-4 py-3 text-right">
                    <div className="flex justify-end gap-2">
                      <button type="button" className="btn-secondary !min-h-0 whitespace-nowrap !px-3 !py-1.5 text-xs" onClick={() => setOpenId(s.id)}>Print / Share</button>
                      {canDescribe && s.status !== 'voided' && (
                        <button type="button" className="btn-secondary !min-h-0 whitespace-nowrap !px-3 !py-1.5 text-xs" onClick={() => { setMessage(''); setDescId(s.id); }}>Short description</button>
                      )}
                      {canReturn && ['completed', 'partially_returned'].includes(s.status) && (
                        <button type="button" className="btn-secondary !min-h-0 whitespace-nowrap !px-3 !py-1.5 text-xs" onClick={() => { setMessage(''); setReturnId(s.id); }}>Return</button>
                      )}
                      {isOwner && s.status === 'completed' && (
                        <>
                          <button type="button" className="btn-secondary !min-h-0 whitespace-nowrap !px-3 !py-1.5 text-xs" title="Admin only" onClick={() => { setMessage(''); setEditId(s.id); }}>✏ Edit bill</button>
                          {s.documentType === 'quick_bill' && (
                            <button type="button" className="btn-secondary !min-h-0 whitespace-nowrap !px-3 !py-1.5 text-xs !text-violet-700" title="Admin only: make a GST invoice of this Quick Bill" onClick={() => { setMessage(''); setConvertId(s.id); }} data-testid={`convert-qb-${s.id}`}>→ GST invoice</button>
                          )}
                          <button type="button" className="btn-secondary !min-h-0 !px-3 !py-1.5 text-xs !text-red-600" onClick={() => deleteInvoice(s)}>Delete</button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {data.total > rows.length && (
            <p className="border-t border-slate-100 px-4 py-2 text-xs text-slate-500">Showing the first {rows.length} of {data.total} in this order. Narrow the filters to see the rest; Export CSV includes all matches.</p>
          )}
        </div>
        </>
      )}

      {descId && (
        <ShortDescriptionDialog
          saleId={descId}
          onClose={() => setDescId(null)}
          onSaved={(saved) => { setDescId(null); setMessage(`Short description saved on ${saved.invoiceNumber}.`); }}
        />
      )}
      {convertId && (
        <ConvertQuickBillDialog
          saleId={convertId}
          onClose={() => setConvertId(null)}
          onSaved={(saved, from) => { setConvertId(null); setMessage(`Quick Bill ${from.invoiceNumber} converted to GST invoice ${saved.invoiceNumber}.`); load(true); }}
        />
      )}
      {editId && (
        <EditInvoiceDialog
          saleId={editId}
          onClose={() => setEditId(null)}
          onSaved={(saved) => { setEditId(null); setMessage(`Invoice ${saved.invoiceNumber} updated; stock adjusted.`); load(true); }}
        />
      )}
      {openId && (
        <DocumentDialog
          title="Invoice"
          load={() => loadInvoice(openId)}
          onClose={() => setOpenId(null)}
          action={isOwner && rows.find((r) => r.id === openId)?.status === 'completed' && (
            <>
              {rows.find((r) => r.id === openId)?.documentType === 'quick_bill' && (
                <button type="button" className="btn-secondary text-sm !text-violet-700" onClick={() => { setConvertId(openId); setOpenId(null); setMessage(''); }}>→ GST invoice</button>
              )}
              <button type="button" className="btn-secondary text-sm" onClick={() => { setEditId(openId); setOpenId(null); setMessage(''); }}>✏ Edit bill</button>
            </>
          )}
        />
      )}
      {returnId && (
        <CreditNoteDialog
          saleId={returnId}
          onClose={() => setReturnId(null)}
          onCreated={(note) => {
            setReturnId(null);
            setMessage(`Credit note ${note.noteNumber} issued for ${money(note.grandTotal)}.`);
            load(true);
            setNoteId(note.id);
          }}
        />
      )}
      {noteId && <DocumentDialog title="Credit Note" documentLabel="credit note" load={() => loadCreditNote(noteId)} onClose={() => setNoteId(null)} />}
    </div>
  );
}

/** Everything the document dialog needs for one sales invoice. */
async function loadInvoice(saleId) {
  const [sale, company, invoice] = await Promise.all([
    apiRequest(`/api/pos/sales/${saleId}`),
    apiRequest('/api/company').catch(() => null),
    apiRequest('/api/settings/invoice').catch(() => ({})),
  ]);
  const customer = sale.customerId && !sale.customerIsWalkIn
    ? await apiRequest(`/api/customers/${sale.customerId}`).catch(() => null)
    : null;
  const model = saleDocument(sale, customer);
  // a Quick Bill prints the Quick Bill bank and its UPI QR (Settings → Invoice printing)
  const printSettings = sale.documentType === 'quick_bill' && invoice.quickBank ? { ...invoice, bank: invoice.quickBank } : invoice;
  return {
    summary: [
      ['Invoice', sale.invoiceNumber],
      ...(sale.documentType === 'quick_bill' ? [['Bill type', 'Quick Bill (walk-in / unregistered)']] : []),
      ['Date', new Date(sale.createdAt).toLocaleString('en-IN')],
      ['Customer', sale.customerIsWalkIn ? 'Walk-in' : sale.customerName],
      ...(sale.customerPoNumber ? [['Customer PO', `${sale.customerPoNumber}${sale.customerPoDate ? ` · ${new Date(sale.customerPoDate).toLocaleDateString('en-IN')}` : ''}`]] : []),
      ['Total', money(sale.grandTotal)],
      ...(sale.notes ? [['Notes', sale.notes]] : []),
    ],
    html: (size, layout) => documentHtml(model, company, size, { layout, invoice: printSettings }),
    defaultLayout: invoice.layout,
    items: sale.items,
    csvName: sale.invoiceNumber,
    csvInfo: {
      firmName: company?.businessName || company?.legalName || '',
      firmGstin: company?.gstNumber || '',
      numberLabel: 'Invoice',
      number: sale.invoiceNumber,
      date: new Date(sale.createdAt).toLocaleDateString('en-IN'),
      partyLabel: 'Customer',
      party: sale.customerIsWalkIn ? 'Walk-in' : sale.customerName,
      partyGstin: (customer?.gstNumber || '').trim(),
      interstate: Number(sale.igstAmount || 0) > 0,
    },
    share: {
      number: sale.invoiceNumber,
      amount: sale.grandTotal,
      links: {
        status: () => apiRequest(`/api/pos/sales/${saleId}/share-link`),
        create: () => apiRequest(`/api/pos/sales/${saleId}/share-link`, { method: 'POST' }),
        revoke: () => apiRequest(`/api/pos/sales/${saleId}/share-links`, { method: 'DELETE' }),
      },
    },
  };
}
