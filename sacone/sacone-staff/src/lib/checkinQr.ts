/**
 * The check-in QR shown in ERP → Employees & Payroll (next to the live code):
 * saconestaff://checkin?code=123456. Scanned in the app (Today → Scan QR) or with the phone
 * camera, which opens the app on /checkin. A bare 6-digit code is accepted too.
 */
export function parseCheckinQr(text: string): string {
  const raw = String(text || '').trim();
  if (/^\d{6}$/.test(raw)) return raw;
  const m = /^saconestaff:\/\/checkin\?(?:.*&)?code=(\d{6})(?:&|$)/i.exec(raw);
  if (m) return m[1];
  throw new Error('This is not the SACONE check-in QR. Scan the QR next to the check-in code in the ERP.');
}

/** A scanned code waiting for the Today screen (which checks in with it). */
let pending: { code: string; at: number } | null = null;

export function setPendingCode(code: string) {
  pending = { code, at: Date.now() };
}

/** The scanned code, once, if it is less than 2 minutes old. */
export function takePendingCode(): string | null {
  const p = pending;
  pending = null;
  return p && Date.now() - p.at < 2 * 60 * 1000 ? p.code : null;
}
