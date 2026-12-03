import { AppError } from './http.js';
import { rateLimit } from './rate-limit.js';

/**
 * Brute-force protection for sign-in.
 * - Per address: at most 20 sign-in tries every 5 minutes (password, owner key, SAC-POS PIN).
 * - Per account: 5 wrong passwords in 15 minutes lock that account's password sign-in for 15 minutes.
 * Kept in memory (one API process); a restart clears it.
 */
export const signInLimit = rateLimit({ name: 'sign-in', windowMs: 5 * 60_000, max: 20, key: (req) => req.ip });

const MAX_FAILS = 5;
const WINDOW_MS = 15 * 60_000;
const LOCK_MS = 15 * 60_000;
const fails = new Map(); // email → { count, firstAt, lockedUntil }

const keyOf = (email) => String(email || '').trim().toLowerCase();

export function assertNotLocked(email) {
  const entry = fails.get(keyOf(email));
  if (entry?.lockedUntil && entry.lockedUntil > Date.now()) {
    const mins = Math.ceil((entry.lockedUntil - Date.now()) / 60_000);
    throw new AppError(`Too many wrong passwords. Try again in ${mins} minute${mins === 1 ? '' : 's'}.`, 429, 'LOGIN_LOCKED');
  }
}

export function recordFailure(email) {
  const k = keyOf(email);
  const now = Date.now();
  let entry = fails.get(k);
  if (!entry || now - entry.firstAt > WINDOW_MS || (entry.lockedUntil && entry.lockedUntil <= now)) {
    entry = { count: 0, firstAt: now, lockedUntil: 0 };
  }
  entry.count += 1;
  if (entry.count >= MAX_FAILS) entry.lockedUntil = now + LOCK_MS;
  fails.set(k, entry);
}

export function clearFailures(email) {
  fails.delete(keyOf(email));
}

const sweep = setInterval(() => {
  const now = Date.now();
  for (const [k, v] of fails) if (now - v.firstAt > WINDOW_MS && !(v.lockedUntil > now)) fails.delete(k);
}, WINDOW_MS);
sweep.unref?.();

/** Users who signed in with the published default password must choose a new one before anything else. */
const mustChange = new Set();
export const passwordChangeRequired = (userId) => mustChange.has(userId);
export const requirePasswordChange = (userId) => mustChange.add(userId);
export const passwordChanged = (userId) => mustChange.delete(userId);
