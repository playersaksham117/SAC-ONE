'use client';

import { useEffect, useState } from 'react';
import { LAYOUTS, PDF_SIZES, PRINT_SIZES, printHtml } from '../../lib/bill-document';
import { downloadCsv, toCsv } from '../../lib/csv';
import { Alert, LoadingState, Modal } from '../ui';
import ShareSection from './ShareSection';
import { downloadBlob, renderPdf, shareFileName } from '../../lib/document-share';

const titleCase = (s) => String(s || '').replace(/\b\w/g, (c) => c.toUpperCase()).replace(/\s+/g, '');

/** Per-browser remembered choice (paper size), guarded because storage can be unavailable. */
function useStoredChoice(key, fallback, allowed) {
  const [value, setValue] = useState(fallback);
  useEffect(() => {
    try {
      const saved = localStorage.getItem(key);
      if (saved && allowed.includes(saved)) setValue(saved);
    } catch { /* storage unavailable */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const update = (next) => {
    setValue(next);
    try { localStorage.setItem(key, next); } catch { /* storage unavailable */ }
  };
  return [value, update];
}

export const ITEM_CSV_COLUMNS = [
  { label: '#', value: (l) => l.index },
  { label: 'Item', value: (l) => l.productName },
  { label: 'SKU', value: (l) => l.sku },
  { label: 'HSN', value: (l) => l.hsnCode },
  { label: 'Qty', value: (l) => l.quantity },
  { label: 'Rate', value: (l) => l.unitPrice },
  { label: 'Discount', value: (l) => l.discountAmount ?? (l.discountPercent ? `${l.discountPercent}%` : '') },
  { label: 'Taxable', value: (l) => l.taxableAmount },
  { label: 'GST %', value: (l) => l.gstPercentage },
  { label: 'GST', value: (l) => l.gstAmount },
  { label: 'Amount', value: (l) => l.lineTotal },
];

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/**
 * Item CSV of one bill with the firm, the bill and the party on every row and GST split into
 * CGST / SGST (same state) or IGST. info: { firmName, firmGstin, numberLabel, number, date,
 * partyLabel, party, partyGstin, interstate }.
 */
function withBillInfo(info) {
  const tax = (l, part) => {
    const own = l[`${part}Amount`];
    if (own !== undefined && own !== null && (Number(l.cgstAmount) || Number(l.sgstAmount) || Number(l.igstAmount))) return r2(own);
    const gst = r2(l.gstAmount);
    if (info.interstate) return part === 'igst' ? gst : 0;
    if (part === 'igst') return 0;
    const half = r2(gst / 2);
    return part === 'cgst' ? half : r2(gst - half);
  };
  const cols = ITEM_CSV_COLUMNS.filter((c) => c.label !== 'Amount');
  const at = cols.findIndex((c) => c.label === 'GST');
  return [
    { label: 'Firm', value: () => info.firmName },
    { label: 'Firm GSTIN', value: () => info.firmGstin },
    { label: info.numberLabel || 'Invoice', value: () => info.number },
    { label: 'Date', value: () => info.date },
    { label: info.partyLabel || 'Party', value: () => info.party },
    { label: `${info.partyLabel || 'Party'} GSTIN`, value: () => info.partyGstin },
    ...cols.slice(0, at),
    { label: 'CGST', value: (l) => tax(l, 'cgst') },
    { label: 'SGST', value: (l) => tax(l, 'sgst') },
    { label: 'IGST', value: (l) => tax(l, 'igst') },
    { label: 'Total GST', value: (l) => l.gstAmount },
    { label: 'Amount', value: (l) => l.lineTotal },
  ];
}

/**
 * Print (58mm / 80mm / A5 / A4), Save PDF (A5 / A4: downloads the file, named by the document
 * number) and line-item CSV for one document.
 *   load(): Promise<{ summary: [[label, value]], html: (size, layout) => string, items: [], csvName, defaultLayout?, share? }>
 *   share: { number, amount, links? } adds the Share invoice section (see ShareSection).
 * A5 / A4 come in two layouts: 1 · GST classic (boxed tax-invoice grid) and 2 · Modern.
 */
export default function DocumentDialog({ title, load, onClose, documentLabel = 'invoice', action = null }) {
  const [doc, setDoc] = useState(null);
  const [error, setError] = useState('');
  const [printSize, setPrintSize] = useStoredChoice('sacone.printSize', 'A4', PRINT_SIZES.map((p) => p.value));
  const [pdfSize, setPdfSize] = useStoredChoice('sacone.pdfSize', 'A4', PDF_SIZES.map((p) => p.value));
  // '' = follow System Settings → Invoice printing; otherwise this browser's own choice.
  const [layoutChoice, setLayout] = useStoredChoice('sacone.invoiceLayout', '', LAYOUTS.map((l) => l.value));
  const layout = layoutChoice || doc?.defaultLayout || 'classic';
  const html = (size) => doc.html(size, layout);
  const [saving, setSaving] = useState(false);
  const [pdfError, setPdfError] = useState('');
  // "Invoice-SE-0123-26-27.pdf", "Quotation-…", "CreditNote-…", "PurchaseBill-…"
  const pdfName = () => shareFileName(doc.share?.number || doc.csvName, (doc.share?.label || titleCase(documentLabel)).replace(/\s+/g, ''));
  const savePdf = async () => {
    setSaving(true);
    setPdfError('');
    try {
      downloadBlob(await renderPdf(html(pdfSize), pdfSize), pdfName());
    } catch (e) {
      setPdfError(e.message || 'Could not make the PDF');
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    load().then((d) => { if (!cancelled) setDoc(d); }).catch((e) => { if (!cancelled) setError(e.message); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const itemsCsv = () => downloadCsv(
    `${doc.csvName}-items.csv`,
    toCsv((doc.items || []).map((l, i) => ({ ...l, index: i + 1 })), doc.csvInfo ? withBillInfo(doc.csvInfo) : ITEM_CSV_COLUMNS),
  );

  return (
    <Modal open title={title} onClose={onClose} size="lg">
      <Alert message={error} />
      {!doc ? (!error && <LoadingState />) : (
        <div className="space-y-5">
          {action && <div className="flex justify-end">{action}</div>}
          <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            {doc.summary.map(([label, value]) => (
              <div key={label}><div className="text-xs text-slate-500">{label}</div><div className="font-medium">{value}</div></div>
            ))}
          </div>

          <section className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 p-4">
            <h4 className="mr-1 text-xs font-bold uppercase tracking-wide text-slate-500">A5 / A4 layout</h4>
            <div className="inline-flex rounded-lg bg-slate-100 p-1">
              {LAYOUTS.map((l) => (
                <button
                  key={l.value}
                  type="button"
                  onClick={() => setLayout(l.value)}
                  className={`rounded-md px-3 py-1.5 text-sm font-medium ${layout === l.value ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'}`}
                >
                  {l.label}
                </button>
              ))}
            </div>
          </section>

          <section className="rounded-xl border border-slate-200 p-4">
            <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">Print</h4>
            <div className="flex flex-wrap gap-2">
              {PRINT_SIZES.map((p) => (
                <button
                  key={p.value}
                  type="button"
                  onClick={() => setPrintSize(p.value)}
                  className={`rounded-lg px-3 py-2 text-sm font-medium ring-1 transition ${printSize === p.value ? 'bg-brand-600 text-white ring-brand-600' : 'bg-white text-slate-700 ring-slate-300 hover:bg-slate-50'}`}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <button type="button" className="btn-primary mt-3 w-full sm:w-auto" onClick={() => printHtml(html(printSize))}>
              🖨 Print {PRINT_SIZES.find((p) => p.value === printSize)?.label} {printSize.endsWith('mm') ? 'receipt' : documentLabel}
            </button>
            {printSize.endsWith('mm') && (
              <p className="mt-2 text-xs text-slate-500">Choose your thermal printer and its {printSize} paper in the print dialog.</p>
            )}
          </section>

          <section className="rounded-xl border border-slate-200 p-4">
            <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-500">PDF</h4>
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg bg-slate-100 p-1">
                {PDF_SIZES.map((p) => (
                  <button
                    key={p.value}
                    type="button"
                    onClick={() => setPdfSize(p.value)}
                    className={`rounded-md px-4 py-1.5 text-sm font-medium ${pdfSize === p.value ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500'}`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <button type="button" className="btn-secondary" onClick={savePdf} disabled={saving}>{saving ? 'Preparing PDF…' : '📄 Save PDF'}</button>
            </div>
            <p className="mt-2 text-xs text-slate-500">Downloads <b>{pdfName()}</b></p>
            {pdfError && <p className="mt-1 text-xs text-red-600">{pdfError}</p>}
          </section>

          {doc.share && <ShareSection pdf={() => ({ html: html(pdfSize), size: pdfSize })} share={doc.share} />}

          <section className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 p-4">
            <div>
              <h4 className="text-xs font-bold uppercase tracking-wide text-slate-500">CSV</h4>
              <p className="text-xs text-slate-500">Line items with HSN, quantity, rate, discount and GST.</p>
            </div>
            <button type="button" className="btn-secondary" onClick={itemsCsv}>⬇ Items CSV</button>
          </section>
        </div>
      )}
    </Modal>
  );
}
