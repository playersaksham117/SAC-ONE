'use client';

import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../../lib/api';
import { useLiveRefresh } from '../../lib/live';
import { documentHtml, money as moneyFmt, quotationDocument } from '../../lib/bill-document';
import DocumentDialog from '../documents/DocumentDialog';
import BulkDocumentBar from '../documents/BulkDocumentBar';
import { runEach } from '../../lib/bulk-documents';
import { shareFileName } from '../../lib/document-share';
import EditQuotationDialog from './EditQuotationDialog';
import ShortDescriptionDialog from './ShortDescriptionDialog';
import { useAuth } from '../../lib/auth-context';
import { downloadCsv, toCsv } from '../../lib/csv';
import { Alert, LoadingState } from '../ui';
import { EmptyPanel } from '../module-ui';

const money = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (d) => (d ? new Date(d).toLocaleDateString('en-IN') : '—');
const STATUS = {
  draft: 'bg-slate-100 text-slate-600', sent: 'bg-blue-50 text-blue-700', accepted: 'bg-indigo-50 text-indigo-700',
  converted: 'bg-emerald-50 text-emerald-700', cancelled: 'bg-slate-100 text-slate-400', expired: 'bg-amber-50 text-amber-700',
};
const CSV_COLUMNS = [
  { label: 'Quotation', value: (q) => q.quotationNumber },
  { label: 'Date', value: (q) => q.quotationDate },
  { label: 'Valid until', value: (q) => q.validUntil },
  { label: 'Customer', value: (q) => q.customerSnapshot?.name || q.customerName },
  { label: 'Customer PO', value: (q) => q.customerPoNumber },
  { label: 'Status', value: (q) => q.status },
  { label: 'Taxable value', value: (q) => q.taxableAmount },
  { label: 'CGST', value: (q) => q.cgstAmount },
  { label: 'SGST', value: (q) => q.sgstAmount },
  { label: 'IGST', value: (q) => q.igstAmount },
  { label: 'GST', value: (q) => q.gstAmount },
  { label: 'Net amount', value: (q) => q.grandTotal },
  { label: 'Invoice', value: (q) => q.convertedInvoiceNumber },
];

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
/** One row per quotation line; GST split CGST / SGST (same state) or IGST. */
function quotationItemRows(q) {
  const snap = q.customerSnapshot || {};
  const inter = Number(q.igstAmount || 0) > 0;
  return (q.items || []).map((l, i) => {
    const gst = r2(l.gstAmount);
    const half = r2(gst / 2);
    return {
      quotation: q.quotationNumber, date: day(q.quotationDate || q.createdAt), customer: snap.name || q.customerName || 'Walk-in',
      gstin: (snap.gstNumber || '').trim(), status: q.status, line: i + 1, item: l.productName, sku: l.sku, hsn: l.hsnCode,
      quantity: l.quantity, unit: l.unitAbbreviation, rate: l.unitPrice, discount: l.discountAmount, taxable: l.taxableAmount,
      gstPercent: l.gstPercentage, cgst: inter ? 0 : half, sgst: inter ? 0 : r2(gst - half), igst: inter ? gst : 0, gst, amount: l.lineTotal,
    };
  });
}
const ITEM_COLUMNS = [
  ['Quotation', 'quotation'], ['Date', 'date'], ['Customer', 'customer'], ['Customer GSTIN', 'gstin'], ['Status', 'status'], ['#', 'line'],
  ['Item', 'item'], ['SKU', 'sku'], ['HSN', 'hsn'], ['Qty', 'quantity'], ['Unit', 'unit'], ['Rate', 'rate'], ['Discount', 'discount'],
  ['Taxable', 'taxable'], ['GST %', 'gstPercent'], ['CGST', 'cgst'], ['SGST', 'sgst'], ['IGST', 'igst'], ['Total GST', 'gst'], ['Amount', 'amount'],
].map(([label, key]) => ({ label, value: (row) => row[key] }));

/** Quotations (made on SAC-POS with the Sale / Quotation toggle, or in the ERP): search, print, CSV. */
export default function SalesQuotations() {
  const [search, setSearch] = useState('');
  const [applied, setApplied] = useState('');
  const [status, setStatus] = useState('');
  const [data, setData] = useState({ items: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [editId, setEditId] = useState(null);
  const [descId, setDescId] = useState(null);
  const { checkPermission } = useAuth();
  const canEdit = checkPermission('pos.quotations.edit');
  const canCancel = checkPermission('pos.quotations.delete');

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const q = new URLSearchParams({ limit: '500' });
      if (applied) q.set('search', applied);
      if (status) q.set('status', status);
      setData(await apiRequest(`/api/pos/quotations?${q}`));
      setError('');
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [applied, status]);

  useEffect(() => { load(); }, [load]);
  useLiveRefresh(() => load(true), { tables: ['pos_quotations'] });

  const rows = data.items || [];
  const [openId, setOpenId] = useState(null);

  // Ticked rows for Print / PDF / CSV / Delete together; a new search starts afresh.
  const [selected, setSelected] = useState(() => new Set());
  useEffect(() => { setSelected(new Set()); }, [applied, status]);
  const picked = rows.filter((r) => selected.has(r.id));
  const allTicked = rows.length > 0 && picked.length === rows.length;
  const tick = (id) => setSelected((cur) => { const next = new Set(cur); if (next.has(id)) next.delete(id); else next.add(id); return next; });
  const tickAll = () => setSelected(allTicked ? new Set() : new Set(rows.map((r) => r.id)));
  const stamp = new Date().toISOString().slice(0, 10);
  const pickedName = () => (picked.length === 1 ? picked[0].quotationNumber.replace(/[^A-Za-z0-9-]+/g, '-') : `${picked.length}-quotations-${stamp}`);

  const loadPicked = async (onProgress) => {
    const docs = [];
    for (let i = 0; i < picked.length; i += 1) {
      const doc = await loadQuotation(picked[i].id);
      doc.fileName = shareFileName(picked[i].quotationNumber, 'Quotation');
      docs.push(doc);
      onProgress(i + 1, picked.length);
    }
    return docs;
  };
  const pickedItemsCsv = async () => {
    const lines = [];
    for (const q of picked) lines.push(...quotationItemRows(await apiRequest(`/api/pos/quotations/${q.id}`)));
    downloadCsv(`quotation-items-${pickedName()}.csv`, toCsv(lines, ITEM_COLUMNS));
  };
  const cancelPicked = async () => {
    const can = picked.filter((q) => !['converted', 'cancelled'].includes(q.status));
    const skip = picked.length - can.length;
    if (!can.length) throw new Error('None of the ticked quotations can be deleted (converted to an invoice, or deleted already).');
    const ok = window.confirm(`Delete ${can.length} quotation${can.length === 1 ? '' : 's'}?
${can.slice(0, 8).map((q) => q.quotationNumber).join(', ')}${can.length > 8 ? ` and ${can.length - 8} more` : ''}${skip ? `
${skip} ticked quotation${skip === 1 ? ' is' : 's are'} converted or deleted already and will be left as ${skip === 1 ? 'it is' : 'they are'}.` : ''}
${can.length === 1 ? 'It is' : 'They are'} marked Cancelled and stay${can.length === 1 ? 's' : ''} in the list under that status.`);
    if (!ok) return;
    const { done, failed } = await runEach(can, (q) => apiRequest(`/api/pos/quotations/${q.id}/cancel`, { method: 'POST' }));
    setSelected(new Set());
    setMessage(done ? `${done} quotation${done === 1 ? '' : 's'} cancelled.` : '');
    setError(failed.length ? `Not cancelled: ${failed.map((f) => `${f.item.quotationNumber} (${f.error})`).join('; ')}` : '');
    load(true);
  };

  return (
    <div className="space-y-4">
      <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); setApplied(search.trim()); }}>
        <input className="input-field max-w-md flex-1" placeholder="Quotation no., customer, phone or PO no." value={search} onChange={(e) => setSearch(e.target.value)} />
        <select className="input-field max-w-[11rem]" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
          <option value="">All statuses</option>
          {['sent', 'draft', 'accepted', 'converted', 'cancelled'].map((s) => <option key={s} value={s} className="capitalize">{s}</option>)}
        </select>
        <button type="submit" className="btn-secondary">Search</button>
        <button type="button" className="btn-secondary" disabled={!rows.length} onClick={() => downloadCsv('quotations.csv', toCsv(rows, CSV_COLUMNS))}>⬇ CSV</button>
      </form>
      <Alert message={error} />
      <Alert type="success" message={message} />
      {loading ? <LoadingState /> : rows.length === 0 ? (
        <EmptyPanel title="No quotations" description="On SAC-POS, switch the Sell screen to Quotation, add items and save. Quotations sync here." />
      ) : (
        <>
        {picked.length > 0 && (
          <BulkDocumentBar
            count={picked.length}
            noun="quotation"
            onClear={() => setSelected(new Set())}
            loadDocs={loadPicked}
            fileBase={`Quotations-${pickedName()}`}
            exports={[
              { label: '⬇ CSV', title: 'One row per ticked quotation', run: () => downloadCsv(`quotations-${pickedName()}.csv`, toCsv(picked, CSV_COLUMNS)) },
              { label: '⬇ Item-wise CSV', title: 'One row per item of the ticked quotations: customer, HSN, rate, taxes', run: pickedItemsCsv },
            ]}
            remove={canCancel ? { label: '🗑 Delete', title: 'Cancel the ticked quotations (kept under Cancelled)', run: cancelPicked } : null}
          />
        )}
        <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="w-10 py-3 pl-4">
                  <input type="checkbox" className="h-4 w-4 cursor-pointer" checked={allTicked} ref={(el) => { if (el) el.indeterminate = picked.length > 0 && !allTicked; }}
                    onChange={tickAll} aria-label={allTicked ? 'Untick all quotations' : 'Tick all quotations shown'} />
                </th>
                <th className="px-4 py-3">Quotation</th>
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Customer</th>
                <th className="px-4 py-3">Valid until</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 text-right">Taxable value</th>
                <th className="px-4 py-3 text-right">GST</th>
                <th className="px-4 py-3 text-right">Net amount</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((q) => (
                <tr key={q.id} className={selected.has(q.id) ? 'bg-brand-50/60' : 'hover:bg-slate-50'}>
                  <td className="w-10 py-3 pl-4">
                    <input type="checkbox" className="h-4 w-4 cursor-pointer" checked={selected.has(q.id)} onChange={() => tick(q.id)} aria-label={`Tick quotation ${q.quotationNumber}`} />
                  </td>
                  <td className="px-4 py-3 font-mono text-xs font-semibold">
                    {q.quotationNumber}
                    {q.customerPoNumber && <div className="font-sans text-[11px] font-normal text-slate-500">PO {q.customerPoNumber}</div>}
                  </td>
                  <td className="px-4 py-3 text-slate-500">{day(q.quotationDate || q.createdAt)}</td>
                  <td className="px-4 py-3">{q.customerSnapshot?.name || q.customerName || 'Walk-in'}</td>
                  <td className="px-4 py-3 text-slate-500">{day(q.validUntil)}</td>
                  <td className="px-4 py-3">
                    <span className={`rounded-full px-2 py-0.5 text-xs font-medium capitalize ${STATUS[q.status] || STATUS.draft}`}>{q.status}</span>
                    {q.convertedInvoiceNumber && <div className="mt-1 font-mono text-[11px] text-slate-500">{q.convertedInvoiceNumber}</div>}
                  </td>
                  <td className="px-4 py-3 text-right text-slate-700">{money(q.taxableAmount)}</td>
                  <td className="px-4 py-3 text-right text-slate-700" title={q.igstAmount > 0 ? `IGST ${money(q.igstAmount)}` : `CGST ${money(q.cgstAmount)} + SGST ${money(q.sgstAmount)}`}>
                    {money(q.gstAmount)}
                    <div className="text-[11px] text-slate-400">{q.igstAmount > 0 ? 'IGST' : 'CGST + SGST'}</div>
                  </td>
                  <td className="px-4 py-3 text-right font-semibold">{money(q.grandTotal)}</td>
                  <td className="px-4 py-3 text-right">
                    {canEdit && ['draft', 'sent'].includes(q.status) && (
                      <button type="button" className="btn-secondary !min-h-0 mr-2 whitespace-nowrap !px-3 !py-1.5 text-xs" onClick={() => { setMessage(''); setEditId(q.id); }}>✏ Edit</button>
                    )}
                    {canEdit && q.status !== 'cancelled' && (
                      <button type="button" className="btn-secondary !min-h-0 mr-2 whitespace-nowrap !px-3 !py-1.5 text-xs" onClick={() => { setMessage(''); setDescId(q.id); }}>Short description</button>
                    )}
                    <button type="button" className="btn-secondary !min-h-0 whitespace-nowrap !px-3 !py-1.5 text-xs" onClick={() => setOpenId(q.id)}>Print / Share</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </>
      )}
      {descId && (
        <ShortDescriptionDialog
          quotationId={descId}
          onClose={() => setDescId(null)}
          onSaved={(q) => { setDescId(null); setMessage(`Short description saved on ${q.quotationNumber}.`); load(true); }}
        />
      )}
      {editId && (
        <EditQuotationDialog
          quotationId={editId}
          onClose={() => setEditId(null)}
          onSaved={(q) => { setEditId(null); setMessage(`Quotation ${q.quotationNumber} updated.`); load(true); }}
        />
      )}
      {openId && <DocumentDialog title="Quotation" documentLabel="quotation" load={() => loadQuotation(openId)} onClose={() => setOpenId(null)} />}
    </div>
  );
}

async function loadQuotation(id) {
  const [quote, company, invoice] = await Promise.all([
    apiRequest(`/api/pos/quotations/${id}`),
    apiRequest('/api/company').catch(() => null),
    apiRequest('/api/settings/invoice').catch(() => ({})),
  ]);
  const model = quotationDocument(quote, invoice);
  return {
    summary: [
      ['Quotation', quote.quotationNumber],
      ['Date', new Date(quote.quotationDate || quote.createdAt).toLocaleDateString('en-IN')],
      ['Customer', quote.customerSnapshot?.name || 'Walk-in'],
      ...(quote.validUntil ? [['Valid until', new Date(quote.validUntil).toLocaleDateString('en-IN')]] : []),
      ...(quote.customerPoNumber ? [['Customer PO', quote.customerPoNumber]] : []),
      ['Total', moneyFmt(quote.grandTotal)],
    ],
    html: (size, layout) => documentHtml(model, company, size, { layout, invoice }),
    defaultLayout: invoice.layout,
    items: quote.items,
    csvName: quote.quotationNumber,
    share: { number: quote.quotationNumber, amount: quote.grandTotal, label: 'Quotation' },
  };
}
