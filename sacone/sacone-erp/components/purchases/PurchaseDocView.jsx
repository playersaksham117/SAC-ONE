'use client';

import { useEffect, useState } from 'react';
import { apiRequest } from '../../lib/api';
import { LoadingState, Modal } from '../ui';

const money = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const qtyText = (n) => Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 3 });
const day = (d) => (d ? new Date(d).toLocaleDateString('en-IN') : '—');
const r2 = (n) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;

const KINDS = {
  bill: { path: 'bills', title: 'Purchase bill', number: (d) => d.billNumber },
  order: { path: 'orders', title: 'Purchase order', number: (d) => d.poNumber },
  return: { path: 'returns', title: 'Debit note', number: (d) => d.noteNumber || d.returnNumber },
};

function Field({ label, children }) {
  return (
    <div>
      <div className="text-[11px] font-medium uppercase tracking-wide text-slate-400">{label}</div>
      <div className="mt-0.5 text-sm text-slate-800">{children || '—'}</div>
    </div>
  );
}

function headerFields(kind, d) {
  if (kind === 'bill') {
    return [
      ['Supplier', d.supplierName], ['Supplier invoice', d.supplierInvoiceNumber],
      ['Bill date', day(d.billDate)], ['Due date', d.dueDate ? day(d.dueDate) : null],
      ['Warehouse', d.warehouseName], ['Against PO', d.poNumber],
      ['GST', d.isUnregistered ? 'Unregistered supplier (no GST)' : d.igstAmount > 0 ? 'IGST' : 'CGST + SGST'],
      ['Stock', d.stockPosted === false ? 'Not posted' : 'Received into stock'],
      ['Status', <span className="capitalize">{d.status}</span>],
    ];
  }
  if (kind === 'order') {
    return [
      ['Supplier', d.supplierName], ['Order date', day(d.orderDate)], ['Expected', d.expectedDate ? day(d.expectedDate) : null],
      ['Warehouse', d.warehouseName], ['GST', d.igstAmount > 0 ? 'IGST' : 'CGST + SGST'],
      ['Status', <span className="capitalize">{d.status}</span>],
    ];
  }
  return [
    ['Supplier', d.supplierName], ['Date', day(d.returnDate)],
    ['Against bill', d.billNumber ? `${d.billNumber}${d.supplierInvoiceNumber ? ` (inv. ${d.supplierInvoiceNumber})` : ''}` : 'Direct return'],
    ['Warehouse', d.warehouseName], ['Reason', d.reason], ['Status', <span className="capitalize">{d.status}</span>],
  ];
}

/**
 * Read-only view of a purchase bill, purchase order or debit note: header, every line
 * (batch, rate, discount, net rate, GST) and the totals, with the row's actions in the footer.
 * `actions(doc)` returns the footer buttons once the document has loaded.
 */
export default function PurchaseDocView({ kind, id, onClose, actions }) {
  const spec = KINDS[kind];
  const [doc, setDoc] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    apiRequest(`/api/purchases/${spec.path}/${id}`)
      .then((d) => { if (live) setDoc(d); })
      .catch((e) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [spec.path, id]);

  const items = doc?.items || [];
  const hasBatch = items.some((i) => i.batchNumber);
  const hasDisc = items.some((i) => Number(i.discountPercent) > 0);
  const totals = doc ? [
    ['Taxable value', doc.taxableAmount ?? doc.subtotal],
    ...(doc.isUnregistered ? [] : doc.igstAmount > 0
      ? [['IGST', doc.igstAmount]]
      : [['CGST', doc.cgstAmount], ['SGST', doc.sgstAmount]]),
  ] : [];

  return (
    <Modal
      open
      size="xl"
      title={doc ? `${spec.title} ${spec.number(doc)}` : spec.title}
      onClose={onClose}
      footer={(
        <>
          {doc && actions ? actions(doc) : null}
          <button type="button" className="btn-secondary" onClick={onClose}>Close</button>
        </>
      )}
    >
      {error ? <p className="text-sm text-red-600">{error}</p> : !doc ? <LoadingState /> : (
        <div className="space-y-5" data-testid="purchase-doc-view">
          <div className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
            {headerFields(kind, doc).map(([label, value]) => <Field key={label} label={label}>{value}</Field>)}
          </div>

          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-50 text-xs text-slate-500">
                <tr>
                  <th className="px-3 py-2 text-left">#</th>
                  <th className="px-3 py-2 text-left">Item</th>
                  {hasBatch && <th className="px-3 py-2 text-left">Batch</th>}
                  <th className="px-3 py-2 text-right">Qty</th>
                  {kind === 'order' && <th className="px-3 py-2 text-right">Received</th>}
                  <th className="px-3 py-2 text-right">Rate</th>
                  {hasDisc && <th className="px-3 py-2 text-right">Disc %</th>}
                  {hasDisc && <th className="px-3 py-2 text-right">Net rate</th>}
                  <th className="px-3 py-2 text-right">GST %</th>
                  <th className="px-3 py-2 text-right">Taxable</th>
                  <th className="px-3 py-2 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((l, idx) => (
                  <tr key={l.id || idx}>
                    <td className="px-3 py-2 text-slate-400">{idx + 1}</td>
                    <td className="px-3 py-2">
                      <div className="font-medium text-slate-800">{l.productName}</div>
                      <div className="text-[11px] text-slate-400">
                        {[l.sku, l.hsnCode ? `HSN ${l.hsnCode}` : null].filter(Boolean).join(' · ')}
                      </div>
                      {l.serials?.length > 0 && (
                        <div className="mt-1 font-mono text-[11px] text-slate-600" data-testid={`doc-serials-${idx}`}>
                          S/N: {l.serials.join(', ')}
                        </div>
                      )}
                    </td>
                    {hasBatch && <td className="px-3 py-2 font-mono text-xs">{l.batchNumber || '—'}</td>}
                    <td className="px-3 py-2 text-right">{qtyText(l.quantity)}{l.unit ? <span className="text-xs text-slate-400"> {l.unit}</span> : null}</td>
                    {kind === 'order' && <td className="px-3 py-2 text-right">{qtyText(l.receivedQty)}</td>}
                    <td className="px-3 py-2 text-right">{money(l.unitPrice)}</td>
                    {hasDisc && <td className="px-3 py-2 text-right">{Number(l.discountPercent) ? `${Number(l.discountPercent)}%` : '—'}</td>}
                    {hasDisc && <td className="px-3 py-2 text-right">{money(r2(Number(l.unitPrice) * (1 - Number(l.discountPercent || 0) / 100)))}</td>}
                    <td className="px-3 py-2 text-right">{doc.isUnregistered ? '—' : `${Number(l.gstPercentage || 0)}%`}</td>
                    <td className="px-3 py-2 text-right">{money(l.taxableAmount ?? r2(Number(l.quantity) * Number(l.unitPrice) * (1 - Number(l.discountPercent || 0) / 100)))}</td>
                    <td className="px-3 py-2 text-right font-medium">{money(l.lineTotal)}</td>
                  </tr>
                ))}
                {!items.length && <tr><td colSpan={11} className="px-3 py-6 text-center text-slate-400">No lines</td></tr>}
              </tbody>
            </table>
          </div>

          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="text-sm text-slate-600">
              {doc.notes ? <><div className="text-[11px] font-medium uppercase tracking-wide text-slate-400">Notes</div><p className="mt-0.5 whitespace-pre-wrap">{doc.notes}</p></> : null}
            </div>
            <div className="w-full space-y-1 text-sm sm:w-72">
              {totals.map(([label, v]) => (
                <div key={label} className="flex justify-between text-slate-600"><span>{label}</span><span>{money(v)}</span></div>
              ))}
              <div className="flex justify-between border-t border-slate-200 pt-1 text-base font-semibold text-slate-900"><span>Total</span><span>{money(doc.grandTotal)}</span></div>
              {kind === 'bill' && (
                <>
                  <div className="flex justify-between text-slate-600"><span>Paid</span><span>{money(doc.amountPaid)}</span></div>
                  {Number(doc.returnedAmount) > 0 && <div className="flex justify-between text-slate-600"><span>Debit notes</span><span>− {money(doc.returnedAmount)}</span></div>}
                  <div className="flex justify-between font-semibold text-slate-900"><span>Balance due</span><span>{money(doc.amountPayable)}</span></div>
                </>
              )}
              {kind === 'return' && Number(doc.adjustedAmount) > 0 && (
                <div className="flex justify-between text-slate-600"><span>Set against bill</span><span>{money(doc.adjustedAmount)}</span></div>
              )}
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}
