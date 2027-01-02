import { apiRequest } from './api';
import { downloadBlob, renderPdf, shareFileName } from './document-share';
import { printHtml } from './bill-document';

/**
 * Payslips: the API renders the payslip page (same one the staff app uses); here it becomes a
 * PDF in the browser (nothing uploaded) or goes to the print dialog.
 *   manager: /api/hr/payroll/:runId/lines/:lineId/payslip   (any line, drafts as a preview)
 *   self:    /api/me/payslips/:lineId/document              (own, approved / paid only)
 */
export const payslipPath = {
  manager: (runId, lineId) => `/api/hr/payroll/${runId}/lines/${lineId}/payslip`,
  self: (lineId) => `/api/me/payslips/${lineId}/document`,
};

export const payslipFileName = (line) => shareFileName(`${line.employeeCode || 'EMP'}-${line.month || ''}`, 'Payslip');

async function html(path) {
  return (await apiRequest(path)).html;
}

export async function downloadPayslip(path, line) {
  const blob = await renderPdf(await html(path), 'A4');
  downloadBlob(blob, payslipFileName(line));
}

export async function printPayslip(path) {
  printHtml(await html(path));
}

/** Several payslips in one PDF (one page each). */
export async function downloadPayslips(paths, fileName, onProgress) {
  const pages = [];
  for (const p of paths) pages.push(await html(p));
  const blob = await renderPdf(pages, 'A4', { onProgress });
  downloadBlob(blob, fileName);
}
