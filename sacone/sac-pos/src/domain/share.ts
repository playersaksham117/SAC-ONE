import { formatMoney } from './money';

/** Shared PDFs live in app-private cache only this long; older files are deleted on the next sweep. */
export const SHARE_FILE_TTL_MS = 30 * 60 * 1000;

const MAX_NAME = 60;

/** Strip control characters and collapse whitespace so user data can't break the share text or file name. */
export function cleanText(value: unknown, max = 80): string {
  return String(value ?? '')
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

/** "INV/24-25/1025" → "Invoice-INV-24-25-1025.pdf". Only [A-Za-z0-9._-], never a path. */
export function shareFileName(documentNumber: string, prefix = 'Invoice'): string {
  const safe = cleanText(documentNumber, MAX_NAME)
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .replace(/\.{2,}/g, '.');
  return `${prefix}-${safe || 'document'}.pdf`;
}

/**
 * Short, non-sensitive caption: document number, amount and a thank-you.
 * Never includes customer details, links, tokens or server addresses.
 */
export function invoiceShareMessage(documentNumber: string, amount: number, label = 'Invoice'): string {
  return `${label} ${cleanText(documentNumber, 40)} | Amount ${formatMoney(amount)} | Thank you for your business.`;
}

export function isExpiredShareFile(modifiedAtMs: number | null | undefined, nowMs = Date.now(), ttlMs = SHARE_FILE_TTL_MS): boolean {
  return !modifiedAtMs || nowMs - modifiedAtMs > ttlMs;
}

/** Bill date as dd-Mmm-yyyy in India time, e.g. 07-Nov-2026. */
function billDateText(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }).replace(/ /g, '-');
}

const qtyText = (n: number) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 1000) / 1000));

export interface WhatsAppBill {
  number: string;
  createdAt: string;
  customer: { name?: string | null } | null;
  totals: { lines: { name: string; sku?: string | null; skuOnly?: boolean; quantity: number; unit?: string | null; lineTotal: number }[]; grandTotal: number };
  amountPaid?: number;
  amountDue?: number;
}

/**
 * The bill as a WhatsApp message (SAC-POS phone app): shop, invoice number, date, customer, each
 * product with its quantity and amount (GST included), and the total. *…* is bold in WhatsApp.
 */
export function invoiceWhatsAppText(
  bill: WhatsAppBill, shopName?: string | null, { label = 'Invoice', maxLines = Infinity }: { label?: string; maxLines?: number } = {},
): string {
  const more = bill.totals.lines.length - maxLines;
  const lines = bill.totals.lines.slice(0, maxLines).map((l, i) =>
    `${i + 1}. ${cleanText(l.skuOnly && l.sku?.trim() ? l.sku : l.name, 60)}\n    Qty ${qtyText(l.quantity)}${l.unit ? ` ${cleanText(l.unit, 10)}` : ''} | Amt ${formatMoney(l.lineTotal)}`);
  const due = Number(bill.amountDue) || 0;
  return [
    shopName ? `*${cleanText(shopName, 60)}*` : null,
    `${label}: *${cleanText(bill.number, 40)}*`,
    `Date: ${billDateText(bill.createdAt)}`,
    `Customer: ${cleanText(bill.customer?.name, 60) || 'Walk-in customer'}`,
    '',
    ...lines,
    more > 0 ? `…and ${more} more item${more === 1 ? '' : 's'}` : null,
    '',
    `*Total: ${formatMoney(bill.totals.grandTotal)}*`,
    due > 0.009 ? `Paid: ${formatMoney(Number(bill.amountPaid) || 0)} | Due: ${formatMoney(due)}` : null,
    '',
    'Thank you for your business.',
  ].filter((x) => x !== null).join('\n');
}

/** WhatsApp link: to the customer's mobile (India) when known, otherwise WhatsApp asks for the chat. */
export function whatsAppUrl(text: string, mobile10?: string | null): string {
  return `whatsapp://send?${mobile10 ? `phone=91${mobile10}&` : ''}text=${encodeURIComponent(text)}`;
}

/** A delivery challan as a WhatsApp message: goods and quantities, no amount to pay. */
export function challanWhatsAppText(
  ch: { challanNumber: string; challanDate: string; purposeLabel: string; partyName: string; totalValue: number; items: { productName: string; quantity: number; unit?: string | null }[] },
  shopName?: string | null, maxLines = Infinity,
): string {
  const more = ch.items.length - maxLines;
  return [
    shopName ? `*${cleanText(shopName, 60)}*` : null,
    `Delivery challan: *${cleanText(ch.challanNumber, 40)}*`,
    `Date: ${billDateText(ch.challanDate)}`,
    `To: ${cleanText(ch.partyName, 60)}`,
    `Purpose: ${cleanText(ch.purposeLabel, 60)} (not a sale)`,
    '',
    ...ch.items.slice(0, maxLines).map((i, n) => `${n + 1}. ${cleanText(i.productName, 60)} | Qty ${qtyText(i.quantity)}${i.unit ? ` ${cleanText(i.unit, 10)}` : ''}`),
    more > 0 ? `…and ${more} more item${more === 1 ? '' : 's'}` : null,
    '',
    `Value of goods: ${formatMoney(ch.totalValue)}`,
  ].filter((x) => x !== null).join('\n');
}

/** SAC-POS web: a long bill's text would make the link too long, so only this many items are listed. */
export const WEB_TEXT_MAX_LINES = 30;

/** WhatsApp in the browser (opens the app or WhatsApp Web). A link can carry text only, never a file. */
export function webWhatsAppUrl(text: string, mobile10?: string | null): string {
  return `https://wa.me/${mobile10 ? `91${mobile10}` : ''}?text=${encodeURIComponent(text)}`;
}

export interface MailDraft { to?: string | null; subject: string; body: string }

/** Short email for a document sent as a PDF attachment. Kept short: mail links have a small size limit. */
export function documentMail(input: {
  label: string; number: string; date?: string | null; amount: number; amountLabel?: string; due?: number;
  customerName?: string | null; to?: string | null; shopName?: string | null;
}): MailDraft {
  const number = cleanText(input.number, 40);
  const shop = cleanText(input.shopName, 60);
  const date = input.date ? billDateText(input.date) : '';
  return {
    to: input.to?.trim() || null,
    subject: `${input.label} ${number}${shop ? ` from ${shop}` : ''}`,
    body: [
      `Dear ${cleanText(input.customerName, 60) || 'Customer'},`,
      '',
      `Please find attached ${input.label.toLowerCase()} ${number}${date ? ` dated ${date}` : ''}.`,
      `${input.amountLabel ?? 'Amount'}: ${formatMoney(input.amount)}`,
      (input.due ?? 0) > 0.009 ? `Balance due: ${formatMoney(input.due ?? 0)}` : null,
      '',
      'Thank you for your business.',
      shop || null,
    ].filter((x) => x !== null).join('\n'),
  };
}

/** New message in Gmail (browser), filled in. */
export function gmailUrl(m: MailDraft): string {
  return `https://mail.google.com/mail/?view=cm&fs=1${m.to ? `&to=${encodeURIComponent(m.to)}` : ''}&su=${encodeURIComponent(m.subject)}&body=${encodeURIComponent(m.body)}`;
}

/** New message in the computer's own mail app (Outlook, Mail …), filled in. */
export function mailtoUrl(m: MailDraft): string {
  return `mailto:${encodeURIComponent(m.to ?? '').replace(/%40/g, '@')}?subject=${encodeURIComponent(m.subject)}&body=${encodeURIComponent(m.body.replace(/\n/g, '\r\n'))}`;
}

export interface ReminderBill {
  number: string;
  createdAt: string;
  amountDue: number;
  /** 'YYYY-MM-DD' the bill should be paid by, when set. */
  dueDate?: string | null;
}

/** Whole days from date a to date b ('YYYY-MM-DD'). */
function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
}

/**
 * Payment reminder as a WhatsApp message (SAC-POS phone app): the customer's balance due and,
 * when the phone's bills add up to no more than that balance, the unpaid bills (oldest first)
 * with how many days each is overdue, plus the shop's UPI ID to pay to.
 * The balance is the ERP's figure; bill-wise dues on the phone can be out of date, so the
 * list is left out when it would claim more than the balance.
 */
export function paymentReminderText(input: {
  customerName: string;
  outstanding: number;
  bills?: ReminderBill[];
  shopName?: string | null;
  upiId?: string | null;
  /** 'YYYY-MM-DD' (India date) to count overdue days from. */
  today: string;
  /** Days a credit bill may stay unpaid when the bill has no due date. */
  creditDays?: number | null;
}): string {
  const outstanding = Math.max(Number(input.outstanding) || 0, 0);
  const open = (input.bills ?? [])
    .filter((b) => (Number(b.amountDue) || 0) > 0.009)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const listed = open.reduce((s, b) => s + b.amountDue, 0);
  const showBills = open.length > 0 && listed <= outstanding + 1;
  const shown = open.slice(0, 10);
  const billLines = showBills ? shown.map((b, i) => {
    const billDate = billDateText(b.createdAt);
    const due = b.dueDate || (input.creditDays ? new Date(Date.parse(b.createdAt) + 330 * 60000 + input.creditDays * 86400000).toISOString().slice(0, 10) : null);
    const late = due ? daysBetween(due, input.today) : 0;
    return `${i + 1}. ${cleanText(b.number, 40)} | ${billDate} | Due ${formatMoney(b.amountDue)}${late > 0 ? ` (${late} day${late === 1 ? '' : 's'} overdue)` : ''}`;
  }) : [];
  return [
    input.shopName ? `*${cleanText(input.shopName, 60)}*` : null,
    '*Payment reminder*',
    '',
    `Dear ${cleanText(input.customerName, 60) || 'Customer'},`,
    `Your balance due with us is *${formatMoney(outstanding)}*.`,
    ...(billLines.length ? ['', 'Pending bills:', ...billLines, open.length > shown.length ? `…and ${open.length - shown.length} more` : null] : []),
    '',
    input.upiId ? `Pay by UPI: ${cleanText(input.upiId, 80)}` : null,
    'Please ignore this if you have already paid. Thank you.',
  ].filter((x) => x !== null).join('\n');
}

/** A bill as the server ages it (for the reminder text). */
export interface AgedBill { number: string; date: string; due: number; daysOverdue: number }

const dmy = (d: string) => new Date(`${String(d).slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });

/**
 * Payment reminder from the server's ageing (same figures as the ERP statement): a tone (friendly /
 * firm / final notice), the overdue amount or the whole balance, the open bills with days overdue,
 * and the shop's UPI ID.
 */
export function agedReminderText(input: {
  customerName: string;
  shopName?: string | null;
  upiId?: string | null;
  asOf: string;
  total: number;
  overdue: number;
  oldestDaysOverdue: number;
  bills: AgedBill[];
  tone: 'friendly' | 'firm' | 'final';
  overdueOnly: boolean;
}): string {
  const onlyLate = input.overdueOnly && input.overdue > 0.009;
  const amount = onlyLate ? input.overdue : input.total;
  const word = onlyLate ? 'overdue' : 'due';
  const bills = input.bills.filter((b) => b.due > 0.009 && (!onlyLate || b.daysOverdue > 0))
    .sort((a, b) => b.daysOverdue - a.daysOverdue);
  const shown = bills.slice(0, 10);
  const lead = {
    friendly: `This is a gentle reminder that *${formatMoney(amount)}* is ${word} on your account as on ${dmy(input.asOf)}.`,
    firm: `Our records show *${formatMoney(amount)}* ${word} on your account as on ${dmy(input.asOf)}${input.oldestDaysOverdue > 0 ? `, the oldest bill being ${input.oldestDaysOverdue} days past due` : ''}. Please clear the payment at the earliest.`,
    final: `Despite earlier reminders, *${formatMoney(amount)}* remains ${word} on your account as on ${dmy(input.asOf)}. Please clear it within 7 days.`,
  }[input.tone];
  return [
    input.shopName ? `*${cleanText(input.shopName, 60)}*` : null,
    input.tone === 'final' ? '*Final payment notice*' : '*Payment reminder*',
    '',
    `Dear ${cleanText(input.customerName, 60) || 'Customer'},`,
    lead,
    ...(shown.length ? ['', 'Pending bills:', ...shown.map((b, i) => `${i + 1}. ${cleanText(b.number, 40)} | ${dmy(b.date)} | ${formatMoney(b.due)}${b.daysOverdue > 0 ? ` (${b.daysOverdue} day${b.daysOverdue === 1 ? '' : 's'} overdue)` : ''}`), bills.length > shown.length ? `…and ${bills.length - shown.length} more` : null] : []),
    '',
    input.upiId ? `Pay by UPI: ${cleanText(input.upiId, 80)}` : null,
    'If already paid, please share the payment details and ignore this message. Thank you.',
  ].filter((x) => x !== null).join('\n');
}

/** SMS app link with the text filled in (Android and iPhone differ in the separator). */
export function smsUrl(text: string, mobile10: string | null | undefined, ios: boolean): string {
  return `sms:${mobile10 ? `+91${mobile10}` : ''}${ios ? '&' : '?'}body=${encodeURIComponent(text)}`;
}
