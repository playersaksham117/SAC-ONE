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
