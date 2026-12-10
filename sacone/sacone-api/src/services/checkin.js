import crypto from 'node:crypto';
import { AppError } from '../core/http.js';
import { currentFirmId } from '../database/context.js';
import { getDatabase } from '../database/connection.js';
import { repos } from '../repositories/index.js';

/**
 * How an employee may check in (employees.checkin_method) and the live check-in code.
 *
 *   app             Staff app, no extra check (ERP My Work and SAC-POS also allowed)
 *   biometric       Staff app + the phone's fingerprint / face (check-in and check-out)
 *   code            Staff app + the live code a manager / admin reads in the ERP (check-in)
 *   biometric_code  both
 *   machine         fingerprint attendance machine only
 *
 * The phone's fingerprint is checked by the phone itself (Android / iOS); the server only sees that
 * the Staff app asked for it. The code is checked here: a 6-digit number from a firm secret and the
 * current 2-minute window (the previous window still counts, so a code read out just before it
 * changes works), like an authenticator app.
 */

export const CHECKIN_METHODS = ['app', 'biometric', 'code', 'biometric_code', 'machine'];
export const CHECKIN_METHOD_LABELS = {
  app: 'Staff app',
  biometric: 'Staff app + fingerprint / face',
  code: 'Staff app + manager code',
  biometric_code: 'Staff app + fingerprint + manager code',
  machine: 'Attendance machine only',
};

const CODE_PERIOD_SECONDS = 120;
const SECRET_KEY = 'attendance.checkin_code_secret';
const MAX_WRONG = 5;
const LOCK_MS = 10 * 60 * 1000;
const wrong = new Map(); // `${firmId}:${userId}` -> { count, until }

const needsBiometric = (m) => m === 'biometric' || m === 'biometric_code';
const needsCode = (m) => m === 'code' || m === 'biometric_code';

function secret() {
  const settings = repos.systemSettings;
  let value = settings.get(SECRET_KEY)?.value;
  if (!value || String(value).length < 32) {
    value = crypto.randomBytes(32).toString('hex');
    settings.upsert(SECRET_KEY, value, 'Secret for the live attendance check-in code (do not share)', null);
  }
  return String(value);
}

function codeFor(window) {
  const mac = crypto.createHmac('sha256', secret()).update(`${currentFirmId() || ''}:${window}`).digest();
  return String(mac.readUInt32BE(mac[mac.length - 1] & 0x0f) % 1_000_000).padStart(6, '0');
}

const windowOf = (ms) => Math.floor(ms / 1000 / CODE_PERIOD_SECONDS);

/** The code to read out now, and when it changes. */
export function currentCheckinCode(now = Date.now()) {
  const w = windowOf(now);
  return {
    code: codeFor(w),
    periodSeconds: CODE_PERIOD_SECONDS,
    changesAt: new Date((w + 1) * CODE_PERIOD_SECONDS * 1000).toISOString(),
  };
}

export function isValidCheckinCode(code, now = Date.now()) {
  const given = String(code ?? '').replace(/\D/g, '');
  if (given.length !== 6) return false;
  const w = windowOf(now);
  return [w, w - 1].some((x) => crypto.timingSafeEqual(Buffer.from(codeFor(x)), Buffer.from(given)));
}

/** The check-in method of a user's employee profile ('app' when they have none). */
export function checkinMethodOf(userId) {
  const row = getDatabase().prepare('SELECT checkin_method FROM employees WHERE user_id = ? AND is_active = 1').get(userId);
  return CHECKIN_METHODS.includes(row?.checkin_method) ? row.checkin_method : 'app';
}

/**
 * Throws unless this check-in / check-out meets the employee's method. Returns how it was verified
 * ('app', 'biometric', 'code', 'biometric+code', 'erp', 'pos') for the attendance row.
 *   source: 'app' (Staff app) | 'erp' (ERP My Work) | 'pos' (SAC-POS terminal)
 *   proof:  { biometric?: true, code?: '123456' } from the Staff app
 */
export function checkinGuard(userId, action, source, proof = {}) {
  const method = checkinMethodOf(userId);
  if (method === 'app') return source;
  if (method === 'machine') {
    throw new AppError('Your attendance is marked on the fingerprint machine. Punch there.', 403, 'MACHINE_ONLY');
  }
  if (source !== 'app') {
    throw new AppError('Check in and out from the SACONE Staff app on your phone.', 403, 'STAFF_APP_ONLY');
  }
  const parts = [];
  if (needsBiometric(method)) {
    if (proof.biometric !== true) throw new AppError('Confirm with your fingerprint or face first.', 400, 'BIOMETRIC_REQUIRED');
    parts.push('biometric');
  }
  if (needsCode(method) && action === 'in') {
    const key = `${currentFirmId()}:${userId}`;
    const state = wrong.get(key);
    if (state?.until > Date.now()) {
      throw new AppError('Too many wrong codes. Try again in 10 minutes or ask your manager.', 429, 'CODE_LOCKED');
    }
    if (!String(proof.code ?? '').trim()) throw new AppError('Enter the check-in code from your manager.', 400, 'CODE_REQUIRED');
    if (!isValidCheckinCode(proof.code)) {
      const count = (state?.until && state.until <= Date.now() ? 0 : state?.count || 0) + 1;
      wrong.set(key, { count, until: count >= MAX_WRONG ? Date.now() + LOCK_MS : 0 });
      throw new AppError('That code is wrong or has expired. Ask your manager for the current code.', 403, 'BAD_CODE');
    }
    wrong.delete(key);
    parts.push('code');
  }
  return parts.join('+') || 'app';
}

/** Tests only. */
export function resetCheckinThrottle() {
  wrong.clear();
}
