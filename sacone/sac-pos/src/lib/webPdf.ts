/**
 * Phone build stub: PDFs on the phone are made by expo-print (see services/documentShare).
 * The web build uses webPdf.web.ts instead.
 */
export async function renderPdf(_html: string | string[], _size = 'A4'): Promise<Blob> {
  throw new Error('Not available on this device');
}

export function downloadBlob(_blob: Blob, _fileName: string): void {
  throw new Error('Not available on this device');
}

export async function renderPdfOnce(_html: string, _size = 'A4'): Promise<Blob> {
  throw new Error('Not available on this device');
}

export function canShareFiles(): boolean {
  return false;
}

export async function shareFile(_blob: Blob, _fileName: string, _options: { title?: string; text?: string } = {}): Promise<'shared' | 'cancelled' | 'again'> {
  throw new Error('Not available on this device');
}
