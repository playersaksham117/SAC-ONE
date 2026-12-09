import { amountInWords } from '../core/amount-words.js';

/**
 * Payslip as a self-contained A4 HTML page. The ERP turns it into a PDF in the browser
 * (lib/document-share.js renderPdf) and the staff app prints it to PDF on the phone, so the
 * layout and figures are the same everywhere.
 */

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const num = (n) => (Number.isInteger(Number(n)) ? String(Number(n)) : Number(n || 0).toFixed(1));
const monthLabel = (month) => {
  const [y, m] = String(month).split('-').map(Number);
  return `${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][m - 1] || ''} ${y || ''}`;
};
const dateLabel = (d) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '—');

function words(amount) {
  try { return amountInWords(amount); } catch { return ''; }
}

export function payslipHtml({ line, company, employee }) {
  const c = company || {};
  const address = [c.addressLine1, c.addressLine2, [c.city, c.state, c.postalCode].filter(Boolean).join(', ')].filter(Boolean).join(', ');
  const status = line.runStatus === 'paid' ? `Paid on ${dateLabel(line.paymentDate)}` : line.runStatus === 'approved' ? 'Approved — payment pending' : 'Draft — not final';
  const rateLabel = line.payType === 'monthly' ? `${inr(line.rate)} / month` : `${inr(line.rate)} / day`;
  const earnings = [
    [line.payType === 'monthly' ? `Salary (${num(line.paidDays)} of ${line.monthDays} days)` : `Wages (${num(line.paidDays)} days × ${inr(line.rate)})`, line.basePay],
    line.overtimePay ? [`Overtime (${num(line.overtimeHours)} h × ${inr(line.overtimeRate)})`, line.overtimePay] : null,
    line.bonus ? ['Bonus / incentive', line.bonus] : null,
  ].filter(Boolean);
  const deductions = [
    line.advanceRecovery ? ['Advance recovery', line.advanceRecovery] : null,
    line.deduction ? ['Other deduction', line.deduction] : null,
  ].filter(Boolean);
  const rows = Math.max(earnings.length, deductions.length, 1);
  const cell = (pair) => (pair ? `<td>${esc(pair[0])}</td><td class="r">${inr(pair[1])}</td>` : '<td></td><td></td>');
  const days = [
    ['Present', line.presentDays], ['Half days', line.halfDays], ['Paid leave', line.paidLeaveDays], ['Holidays', line.holidayDays],
    ['Week offs', line.weekOffDays], ['Unpaid leave', line.unpaidLeaveDays], ['Absent', line.absentDays], ['Not marked', line.notMarkedDays],
  ];
  const bank = employee?.accountNumber
    ? `${esc(employee.bankName || 'Bank')} ••••${esc(String(employee.accountNumber).slice(-4))}${employee.ifsc ? ` · ${esc(employee.ifsc)}` : ''}`
    : employee?.upiId ? `UPI ${esc(employee.upiId)}` : '—';

  return `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>Payslip ${esc(line.employeeCode)} ${esc(line.month)}</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  @page { size: A4; margin: 12mm; }
  * { box-sizing: border-box; }
  body { font-family: 'Segoe UI', Roboto, Arial, sans-serif; color: #0f172a; font-size: 12px; margin: 0; background: #fff; }
  .page { max-width: 186mm; margin: 0 auto; }
  .head { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0f172a; padding-bottom: 8px; }
  .firm { font-size: 18px; font-weight: 700; }
  .muted { color: #64748b; }
  .title { text-align: right; }
  .title h1 { margin: 0; font-size: 16px; letter-spacing: .08em; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 24px; margin: 12px 0; }
  .grid div span { display: inline-block; min-width: 92px; color: #64748b; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; }
  th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; }
  th { background: #f1f5f9; font-size: 11px; text-transform: uppercase; letter-spacing: .04em; }
  .r { text-align: right; white-space: nowrap; }
  .days td { text-align: center; }
  .days th { text-align: center; }
  .total td { font-weight: 700; background: #f8fafc; }
  .net { margin-top: 12px; border: 2px solid #0f172a; padding: 10px 12px; display: flex; justify-content: space-between; align-items: center; }
  .net b { font-size: 18px; }
  .note { margin-top: 8px; }
  .foot { margin-top: 28px; display: flex; justify-content: space-between; color: #64748b; font-size: 10px; }
</style></head>
<body><div class="page">
  <div class="head">
    <div>
      <div class="firm">${esc(c.businessName || 'Company')}</div>
      ${address ? `<div class="muted">${esc(address)}</div>` : ''}
      ${c.gstNumber ? `<div class="muted">GSTIN ${esc(c.gstNumber)}</div>` : ''}
    </div>
    <div class="title"><h1>PAYSLIP</h1><div>${esc(monthLabel(line.month))}</div><div class="muted">${esc(line.runNumber || '')}</div></div>
  </div>
  <div class="grid">
    <div><span>Employee</span><b>${esc(line.employeeName)}</b></div>
    <div><span>Code</span>${esc(line.employeeCode)}</div>
    <div><span>Designation</span>${esc(line.designation || '—')}</div>
    <div><span>Department</span>${esc(line.department || '—')}</div>
    <div><span>Pay</span>${esc(rateLabel)}</div>
    <div><span>Paid to</span>${bank}</div>
    <div><span>Status</span>${esc(status)}</div>
    <div><span>Paid days</span>${num(line.paidDays)} of ${line.monthDays}</div>
  </div>
  <table class="days"><tr>${days.map(([k]) => `<th>${k}</th>`).join('')}</tr><tr>${days.map(([, v]) => `<td>${num(v)}</td>`).join('')}</tr></table>
  <table>
    <tr><th>Earnings</th><th class="r">Amount</th><th>Deductions</th><th class="r">Amount</th></tr>
    ${Array.from({ length: rows }, (_, i) => `<tr>${cell(earnings[i])}${cell(deductions[i])}</tr>`).join('')}
    <tr class="total"><td>Gross pay</td><td class="r">${inr(line.grossPay)}</td><td>Total deductions</td><td class="r">${inr(Number(line.deduction) + Number(line.advanceRecovery))}</td></tr>
  </table>
  <div class="net"><div>Net pay<div class="muted">${esc(words(line.netPay))}</div></div><b>${inr(line.netPay)}</b></div>
  ${line.note ? `<div class="note muted">Note: ${esc(line.note)}</div>` : ''}
  <div class="foot"><div>Computer-generated payslip; no signature needed.</div><div>Generated ${esc(new Date().toISOString().slice(0, 10))}</div></div>
</div></body></html>`;
}
