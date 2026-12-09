'use client';

import { useEffect, useState } from 'react';
import { LAYOUTS, printHtml } from '../../lib/bill-document';
import { combineHtml } from '../../lib/bulk-documents';
import { downloadBlob, renderPdf } from '../../lib/document-share';

const PAPERS = [
  { value: 'A4', label: 'A4', pdf: true },
  { value: 'A5', label: 'A5', pdf: true },
  { value: '80mm', label: '80 mm', pdf: false },
  { value: '58mm', label: '58 mm', pdf: false },
];
/** Print / PDF of many at once is slow past this many (each is drawn in the browser). */
export const BULK_DOC_LIMIT = 100;

function stored(key, fallback, allowed) {
  try {
    const v = localStorage.getItem(key);
    return v && allowed.includes(v) ? v : fallback;
  } catch {
    return fallback;
  }
}

/**
 * Actions for the ticked rows of a document list: Print and PDF (one job / one file, each
 * document on its own page), CSV exports and Delete.
 *   count, noun ('invoice'), onClear()
 *   loadDocs(onProgress): Promise<[{ html(size, layout), defaultLayout? }]> for the ticked rows, in order
 *   fileBase: PDF file name without .pdf
 *   exports: [{ label, title?, run() }]   remove: { label, title?, run() } | null
 */
export default function BulkDocumentBar({ count, noun, onClear, loadDocs, fileBase, exports = [], remove = null }) {
  const [paper, setPaper] = useState('A4');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  useEffect(() => { setPaper(stored('sacone.bulkPaper', 'A4', PAPERS.map((p) => p.value))); }, []);
  const choosePaper = (v) => {
    setPaper(v);
    try { localStorage.setItem('sacone.bulkPaper', v); } catch { /* storage unavailable */ }
  };
  const pdfOk = PAPERS.find((p) => p.value === paper)?.pdf;
  const plural = `${count} ${noun}${count === 1 ? '' : 's'}`;
  const tooMany = count > BULK_DOC_LIMIT;

  const run = async (name, fn) => {
    setBusy(name);
    setError('');
    try {
      await fn();
    } catch (e) {
      setError(e.message || String(e));
    } finally {
      setBusy('');
    }
  };

  /** The ticked documents as HTML for the chosen paper, in the layout the document dialog uses. */
  const pages = async (label) => {
    setBusy(`${label}: loading 0 / ${count}…`);
    const docs = await loadDocs((done, total) => setBusy(`${label}: loading ${done} / ${total}…`));
    const chosen = stored('sacone.invoiceLayout', '', LAYOUTS.map((l) => l.value));
    return docs.map((d) => d.html(paper, chosen || d.defaultLayout || 'classic'));
  };

  const print = () => run('print', async () => printHtml(combineHtml(await pages('Print'))));
  const pdf = () => run('pdf', async () => {
    const list = await pages('PDF');
    setBusy(`PDF: drawing 0 / ${list.length}…`);
    const blob = await renderPdf(list, paper, { onProgress: (done, total) => setBusy(`PDF: drawing ${done} / ${total}…`) });
    downloadBlob(blob, `${fileBase}.pdf`);
  });

  const btn = 'btn-secondary !min-h-0 whitespace-nowrap !px-3 !py-1.5 text-xs';
  return (
    <div className="sticky top-0 z-20 rounded-xl border border-brand-200 bg-brand-50 px-3 py-2 shadow-sm" data-testid="bulk-bar">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="font-semibold text-brand-800">{plural} selected</span>
        <button type="button" className="text-xs text-brand-700 underline" onClick={onClear} disabled={Boolean(busy)}>Clear</button>
        <span className="mx-1 h-5 w-px bg-brand-200" aria-hidden />
        <label className="flex items-center gap-1 text-xs text-slate-600">
          Paper
          <select className="input-field !min-h-0 w-auto !py-1 text-xs" value={paper} onChange={(e) => choosePaper(e.target.value)} disabled={Boolean(busy)}>
            {PAPERS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
          </select>
        </label>
        <button type="button" className={btn} onClick={print} disabled={Boolean(busy) || tooMany} title="One print job, each on its own page">🖨 Print</button>
        <button type="button" className={btn} onClick={pdf} disabled={Boolean(busy) || tooMany || !pdfOk}
          title={pdfOk ? 'One PDF file, each on its own page' : 'PDF is A4 or A5; 58 / 80 mm is for receipt printers'}>📄 Download PDF</button>
        {exports.map((x) => (
          <button key={x.label} type="button" className={btn} title={x.title} disabled={Boolean(busy)} onClick={() => run('csv', x.run)}>{x.label}</button>
        ))}
        {remove && (
          <button type="button" className={`${btn} !text-red-600`} title={remove.title} disabled={Boolean(busy)} onClick={() => run('delete', remove.run)}>{remove.label}</button>
        )}
        {busy && busy.includes(':') && <span className="text-xs text-slate-600">{busy}</span>}
      </div>
      {tooMany && <p className="mt-1 text-xs text-amber-700">Print and PDF take up to {BULK_DOC_LIMIT} at a time; tick fewer for those. CSV and delete work on all {count}.</p>}
      {error && <p className="mt-1 text-xs font-medium text-red-600">{error}</p>}
    </div>
  );
}
