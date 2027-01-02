import { apiRequest } from './api';

const BASE = '/api/owner-books';

/** Calls to the owner books API (its own database; nothing here touches the ERP). */
export const books = {
  get: (path, params) => {
    const q = params ? new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '')).toString() : '';
    return apiRequest(`${BASE}${path}${q ? `?${q}` : ''}`);
  },
  post: (path, body) => apiRequest(`${BASE}${path}`, { method: 'POST', body: JSON.stringify(body ?? {}) }),
  put: (path, body) => apiRequest(`${BASE}${path}`, { method: 'PUT', body: JSON.stringify(body ?? {}) }),
  del: (path) => apiRequest(`${BASE}${path}`, { method: 'DELETE' }),
};

const inrFmt = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2, minimumFractionDigits: 2 });
const inrWhole = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });

/** ₹ 1,23,456.00 */
export const inr = (n) => `₹ ${inrFmt.format(Number(n) || 0)}`;
/** Short ₹ for chart axes: 1.2 L, 3.4 Cr */
export function inrShort(n) {
  const v = Number(n) || 0;
  const a = Math.abs(v);
  if (a >= 1e7) return `${(v / 1e7).toFixed(1)} Cr`;
  if (a >= 1e5) return `${(v / 1e5).toFixed(1)} L`;
  if (a >= 1e3) return `${(v / 1e3).toFixed(0)}k`;
  return inrWhole.format(v);
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** 2026-04-05 → 05 Apr 2026 */
export function showDate(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return `${d} ${MONTHS[Number(m) - 1]} ${y}`;
}
/** 2026-04 → Apr 26 */
export const showMonth = (ym) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(2, 4)}`;

const pad = (n) => String(n).padStart(2, '0');
const iso = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
const lastDay = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
export const today = () => {
  const d = new Date();
  return iso(d.getFullYear(), d.getMonth() + 1, d.getDate());
};

/** Indian financial year (April–March) that a date falls in: the year it starts. */
export const fyStart = (isoDate) => {
  const y = Number(isoDate.slice(0, 4));
  return Number(isoDate.slice(5, 7)) >= 4 ? y : y - 1;
};
export const fyLabel = (y) => `FY ${y}-${String((y + 1) % 100).padStart(2, '0')}`;

/** A period picked on the P&L page: { kind, year, part } → { from, to, label } */
export function periodRange({ kind, year, part, from, to }) {
  if (kind === 'fy') return { from: iso(year, 4, 1), to: iso(year + 1, 3, 31), label: fyLabel(year) };
  if (kind === 'quarter') {
    // Q1 = Apr–Jun of the financial year
    const startMonth = 4 + (part - 1) * 3;
    const y = startMonth > 12 ? year + 1 : year;
    const m = ((startMonth - 1) % 12) + 1;
    return { from: iso(y, m, 1), to: iso(y, m + 2, lastDay(y, m + 2)), label: `Q${part} ${fyLabel(year)}` };
  }
  if (kind === 'month') {
    const m = part;
    const y = m >= 4 ? year : year + 1;
    return { from: iso(y, m, 1), to: iso(y, m, lastDay(y, m)), label: `${MONTHS[m - 1]} ${y}` };
  }
  return { from, to, label: from && to ? `${showDate(from)} – ${showDate(to)}` : 'Custom' };
}

/** The months of a financial year in order: Apr … Mar */
export const FY_MONTHS = [4, 5, 6, 7, 8, 9, 10, 11, 12, 1, 2, 3].map((m) => ({ value: m, label: MONTHS[m - 1] }));

/** Save JSON as a file. */
export function downloadJson(data, filename) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
