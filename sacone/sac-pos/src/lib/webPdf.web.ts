/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Web only (Metro picks this file for the web build; webPdf.ts is the phone stub): draw a bill's
 * HTML into a real PDF file in the browser and download it — the same method as SACONE ERP
 * (html2canvas into jsPDF). Nothing is uploaded.
 */
const PAGE_MM: Record<string, [number, number]> = { A4: [210, 297], A5: [148, 210] };
const PX_PER_MM = 96 / 25.4;

async function loadPdfLibraries(): Promise<[any, any]> {
  return Promise.all([import('jspdf'), import('html2canvas')]) as Promise<[any, any]>;
}

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

/** True when a capture came out empty (foreignObject drawing is not supported everywhere). */
function isBlank(canvas: any) {
  try {
    const probe = document.createElement('canvas');
    probe.width = 64;
    probe.height = 64;
    const ctx = probe.getContext('2d')!;
    ctx.drawImage(canvas, 0, 0, 64, 64);
    const { data } = ctx.getImageData(0, 0, 64, 64);
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] < 200 || data[i + 1] < 200 || data[i + 2] < 200) return false;
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Draw one document's HTML (A4 / A5) onto a canvas, in a hidden frame. Nothing is uploaded.
 * contentW / contentH: the printable area in mm.
 */
async function captureCanvas(html: string, contentW: number, contentH: number, html2canvas: any): Promise<HTMLCanvasElement> {
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.setAttribute('sandbox', 'allow-same-origin');
  Object.assign(frame.style, {
    position: 'fixed', left: '-10000px', top: '0', border: '0',
    width: `${Math.round(contentW * PX_PER_MM)}px`, height: `${Math.round(contentH * PX_PER_MM)}px`,
  });
  document.body.appendChild(frame);
  try {
    const doc = frame.contentDocument!;
    doc.open();
    doc.write(html);
    doc.close();
    await doc.fonts?.ready;
    await Promise.all([...doc.images].map((img) => (img.complete ? null : new Promise((ok) => { img.onload = ok; img.onerror = ok; }))));
    await nextFrame();

    // Capture the whole document (a sheet a hair taller than the page must not lose its bottom
    // border), at 3x (~290 dpi) for crisp text and lines.
    const width = Math.ceil(Math.max(doc.documentElement.scrollWidth, doc.body.scrollWidth));
    const height = Math.ceil(Math.max(doc.documentElement.scrollHeight, doc.body.scrollHeight));
    frame.style.height = `${height}px`;
    await nextFrame();
    const options = { scale: 3, backgroundColor: '#ffffff', logging: false, useCORS: true, width, height, windowWidth: width, windowHeight: height, x: 0, y: 0, scrollX: 0, scrollY: 0 };
    try {
      // The browser's own layout: text sits in its rows exactly as on screen (html2canvas's own
      // text drawing puts it a little low, onto the cell borders).
      // html2canvas 1.4.1 draws this capture scale x scale image px right and down (it puts the
      // foreignObject at x=y=scale), which cut the sheet's right border off. Capture a little
      // larger and crop that offset away.
      const { scale } = options;
      const raw = await html2canvas(doc.documentElement, { ...options, width: width + scale, height: height + scale, foreignObjectRendering: true });
      if (isBlank(raw)) throw new Error('blank capture');
      const canvas = document.createElement('canvas');
      canvas.width = width * scale;
      canvas.height = height * scale;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(raw, scale * scale, scale * scale, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height);
      return canvas;
    } catch {
      return await html2canvas(doc.body, options);
    }
  } finally {
    frame.remove();
  }
}

/** Put one captured document onto the PDF, starting on a new page unless it is the first. */
function addDocument(pdf: any, canvas: HTMLCanvasElement, { pageW, margin, contentW, contentH }: { pageW: number; margin: number; contentW: number; contentH: number }, first: boolean) {
  let mmPerPx = contentW / canvas.width;
  const fullH = canvas.height * mmPerPx;
  // One page that came out up to 4% too tall (rounding, a long address) is shrunk onto the
  // page and centred, instead of spilling a sliver onto page 2.
  if (fullH > contentH && fullH <= contentH * 1.04) {
    if (!first) pdf.addPage();
    mmPerPx = contentH / canvas.height;
    const w = canvas.width * mmPerPx;
    pdf.addImage(canvas.toDataURL('image/png'), 'PNG', (pageW - w) / 2, margin, w, contentH, undefined, 'FAST');
    return;
  }
  if (fullH <= contentH) {
    // fits: centred across the page, top margin as set by the document
    if (!first) pdf.addPage();
    pdf.addImage(canvas.toDataURL('image/png'), 'PNG', margin, margin, contentW, fullH, undefined, 'FAST');
    return;
  }
  const pagePx = Math.floor(contentH / mmPerPx);
  const slice = document.createElement('canvas');
  slice.width = canvas.width;
  for (let y = 0, page = 0; y < canvas.height; y += pagePx, page += 1) {
    const h = Math.min(pagePx, canvas.height - y);
    if (page > 0 && h * mmPerPx < 2) break; // sub-2 mm sliver from layout rounding
    slice.height = h;
    const ctx = slice.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, slice.width, h);
    ctx.drawImage(canvas, 0, y, canvas.width, h, 0, 0, canvas.width, h);
    if (!first || page > 0) pdf.addPage();
    pdf.addImage(slice.toDataURL('image/png'), 'PNG', margin, margin, contentW, h * mmPerPx, undefined, 'FAST');
  }
}

/**
 * Render invoice HTML (A4 / A5) to a PDF Blob in the browser. Nothing is uploaded.
 * `html` may be a list: one PDF with each document starting on a new page.
 * onProgress(done, total) is called after each document.
 */
export async function renderPdf(html: string | string[], size = 'A4', { onProgress }: { onProgress?: (done: number, total: number) => void } = {}): Promise<Blob> {
  const list = Array.isArray(html) ? html : [html];
  if (!list.length) throw new Error('Nothing to put in the PDF');
  const [pageW, pageH] = PAGE_MM[size] || PAGE_MM.A4;
  const [{ jsPDF }, { default: html2canvas }] = await loadPdfLibraries();
  const pdf = new jsPDF({ unit: 'mm', format: size.toLowerCase(), orientation: 'portrait', compress: true });
  for (let i = 0; i < list.length; i += 1) {
    const margin = Number(/@page\s*\{[^}]*margin:\s*([\d.]+)mm/.exec(list[i])?.[1] ?? 8);
    const geom = { pageW, margin, contentW: pageW - 2 * margin, contentH: pageH - 2 * margin };
    const canvas = await captureCanvas(list[i], geom.contentW, geom.contentH, html2canvas);
    addDocument(pdf, canvas, geom, i === 0);
    onProgress?.(i + 1, list.length);
  }
  return pdf.output('blob');
}

export function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

let lastPdf: { html: string; size: string; blob: Blob } | null = null;

/** renderPdf, keeping the last one: sharing the same bill again (or by mail after WhatsApp) is instant. */
export async function renderPdfOnce(html: string, size = 'A4'): Promise<Blob> {
  if (lastPdf?.html === html && lastPdf.size === size) return lastPdf.blob;
  const blob = await renderPdf(html, size);
  lastPdf = { html, size, blob };
  return blob;
}

/** Can this browser hand a PDF to the computer's share window? Needs https or localhost. */
export function canShareFiles(): boolean {
  try {
    return Boolean(navigator.canShare?.({ files: [new File([new Blob(['%PDF'])], 'x.pdf', { type: 'application/pdf' })] }));
  } catch {
    return false;
  }
}

/** The computer's / phone's share window with the PDF attached. 'again' = press once more (the PDF took too long). */
export async function shareFile(blob: Blob, fileName: string, { title, text }: { title?: string; text?: string } = {}): Promise<'shared' | 'cancelled' | 'again'> {
  try {
    await navigator.share({ files: [new File([blob], fileName, { type: 'application/pdf' })], title, text });
    return 'shared';
  } catch (e) {
    if ((e as Error).name === 'AbortError') return 'cancelled';
    // too long after the press, or the page is not allowed to share
    if ((e as Error).name === 'NotAllowedError') return 'again';
    throw e;
  }
}
