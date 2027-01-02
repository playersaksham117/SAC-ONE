/**
 * Database upkeep for the SQLite books (main file + one file per extra firm):
 *
 *  - Daily backup: once a day each book is copied with SQLite's online backup (safe while the
 *    server is in use) and gzip-compressed to data/backups/auto/<book>-<YYYY-MM-DD>.db.gz.
 *    Kept: the last 14 days, plus the first backup of each of the last 12 months.
 *  - Health check: PRAGMA quick_check on each book; a problem is logged loudly.
 *  - Audit log slimming: product / stock audit entries older than 90 days keep who, what and
 *    when, but their before/after copies shrink to the fields that changed (updates) or the
 *    record's own simple fields (adds / deletes). Bill and payment entries are never touched
 *    (customer timelines read them). Freed pages go back to the disk.
 *
 * Runs a few minutes after start-up and then every 6 hours. AUTO_MAINTENANCE=off disables it.
 * Restore a backup: stop the server, gunzip the .db.gz and put it in place of the book file.
 */
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { pipeline } from 'stream/promises';
import { getOwnerBooks, ownerBooksPath } from '../owner-books/db.js';
import { firmDatabasePath, getCoreDatabase, getFirmDatabase } from './connection.js';

const DAY = 24 * 60 * 60 * 1000;
const KEEP_DAILY = 14;
const KEEP_MONTHLY = 12;
export const AUDIT_SLIM_DAYS = 90;
/** Audit entries the slimming may touch (everything else keeps its full copies). */
const SLIM_RECORD_TYPES = ['product', 'stock_movement', 'inventory_movement', 'movement'];
const SLIM_MODULES = ['products', 'inventory'];
const DROP_KEYS = new Set(['createdAt', 'updatedAt', 'createdBy', 'attributes', 'imageUrl']);

const isPlain = (v) => v === null || ['string', 'number', 'boolean'].includes(typeof v);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** The simple (non-nested) fields of a record, without timestamps and empty values. */
export function simpleFields(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (DROP_KEYS.has(k) || !isPlain(v) || v === null || v === '') continue;
    out[k] = v;
  }
  return out;
}

/** Before/after of an update reduced to the fields that changed (+ name / sku to tell it apart). */
export function changedFields(prev, next) {
  if (!prev || !next || typeof prev !== 'object' || typeof next !== 'object') return { prev, next };
  const p = {};
  const n = {};
  for (const k of new Set([...Object.keys(prev), ...Object.keys(next)])) {
    if (DROP_KEYS.has(k) || k === 'updatedAt') continue;
    if (!same(prev[k], next[k])) { p[k] = prev[k] ?? null; n[k] = next[k] ?? null; }
  }
  for (const k of ['name', 'sku', 'invoiceNumber']) {
    if (next[k] !== undefined && n[k] === undefined) n[k] = next[k];
  }
  return { prev: p, next: n };
}

const parse = (s) => { try { return s ? JSON.parse(s) : null; } catch { return null; } };

/** Slim old product / stock audit entries in one book. Returns how many were slimmed. */
export function slimOldAudits(db, days = AUDIT_SLIM_DAYS) {
  const cutoff = new Date(Date.now() - days * DAY).toISOString();
  const rows = db.prepare(`
    SELECT id, action, previous_value, new_value FROM audit_logs
    WHERE created_at < ?
      AND (module IN (${SLIM_MODULES.map(() => '?').join(',')}) OR record_type IN (${SLIM_RECORD_TYPES.map(() => '?').join(',')}))
      AND (LENGTH(COALESCE(previous_value, '')) + LENGTH(COALESCE(new_value, ''))) > 400
  `).all(cutoff, ...SLIM_MODULES, ...SLIM_RECORD_TYPES);
  if (!rows.length) return 0;
  const upd = db.prepare('UPDATE audit_logs SET previous_value = ?, new_value = ? WHERE id = ?');
  const json = (v) => (v && Object.keys(v).length ? JSON.stringify(v) : null);
  db.transaction(() => {
    for (const r of rows) {
      const prev = parse(r.previous_value);
      const next = parse(r.new_value);
      let p; let n;
      if (prev && next) ({ prev: p, next: n } = changedFields(prev, next));
      else { p = simpleFields(prev); n = simpleFields(next); }
      upd.run(json(p), json(n), r.id);
    }
  })();
  return rows.length;
}

/** data/backups/auto next to the main file (firm files live in data/firms). */
function backupDir() {
  return path.join(path.dirname(getCoreDatabase().name), 'backups', 'auto');
}

/** Copy a book with the online backup and gzip it. Returns the .gz path. */
export async function backupBook(db, tag, dir = backupDir()) {
  fs.mkdirSync(dir, { recursive: true });
  const day = new Date().toISOString().slice(0, 10);
  const target = path.join(dir, `${tag}-${day}.db.gz`);
  const tmp = path.join(dir, `.${tag}-${day}-${process.pid}.tmp`);
  try {
    await db.backup(tmp);
    await pipeline(fs.createReadStream(tmp), zlib.createGzip({ level: 9 }), fs.createWriteStream(`${target}.part`));
    fs.renameSync(`${target}.part`, target);
  } finally {
    fs.rmSync(tmp, { force: true });
    fs.rmSync(`${target}.part`, { force: true });
  }
  return target;
}

/** Keep the last KEEP_DAILY days and the first backup of each of the last KEEP_MONTHLY months. */
export function pruneBackups(dir, tag) {
  if (!fs.existsSync(dir)) return [];
  const re = new RegExp(`^${tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-(\\d{4}-\\d{2}-\\d{2})\\.db\\.gz$`);
  const files = fs.readdirSync(dir).map((f) => ({ f, m: f.match(re) })).filter((x) => x.m)
    .map((x) => ({ file: x.f, day: x.m[1] })).sort((a, b) => b.day.localeCompare(a.day));
  const keep = new Set(files.slice(0, KEEP_DAILY).map((x) => x.file));
  const months = new Map();
  for (const x of [...files].reverse()) if (!months.has(x.day.slice(0, 7))) months.set(x.day.slice(0, 7), x.file);
  [...months.values()].slice(-KEEP_MONTHLY).forEach((f) => keep.add(f));
  const removed = files.filter((x) => !keep.has(x.file)).map((x) => x.file);
  for (const f of removed) fs.rmSync(path.join(dir, f), { force: true });
  return removed;
}

/** Every book: [{ tag, db }] — the main file, then each active extra firm's file. */
function books() {
  const core = getCoreDatabase();
  const list = [{ tag: 'sacone', db: core }];
  const firms = core.prepare("SELECT id, db_file FROM firms WHERE is_active = 1 AND db_file IS NOT NULL AND db_file != ''").all();
  for (const f of firms) {
    try {
      if (fs.existsSync(firmDatabasePath(f.db_file))) list.push({ tag: path.basename(f.db_file, '.db'), db: getFirmDatabase(f.id) });
    } catch (err) {
      console.error(`[maintenance] cannot open firm ${f.id}: ${err.message}`);
    }
  }
  // SACONE Owner's own books, when the owner has started using them
  try {
    if (fs.existsSync(ownerBooksPath())) list.push({ tag: 'owner-books', db: getOwnerBooks() });
  } catch (err) {
    console.error(`[maintenance] cannot open owner books: ${err.message}`);
  }
  return list;
}

/** One pass over every book: health check, today's backup, prune, slim old audits. */
export async function runMaintenance({ log = console } = {}) {
  const report = [];
  for (const { tag, db } of books()) {
    const entry = { tag };
    try {
      const check = db.pragma('quick_check', { simple: true });
      entry.health = check;
      if (check !== 'ok') log.error(`[maintenance] ${tag}: DATABASE CHECK FAILED: ${check}. Restore from data/backups/auto if records look wrong.`);

      const dir = backupDir();
      const today = path.join(dir, `${tag}-${new Date().toISOString().slice(0, 10)}.db.gz`);
      if (!fs.existsSync(today)) entry.backup = path.basename(await backupBook(db, tag, dir));
      entry.pruned = pruneBackups(dir, tag).length;

      entry.slimmed = tag === 'owner-books' ? 0 : slimOldAudits(db); // the owner books keep no audit log
      if (entry.slimmed && db.pragma('auto_vacuum', { simple: true }) === 2) db.pragma('incremental_vacuum');
      db.pragma('optimize');
    } catch (err) {
      entry.error = err.message;
      log.error(`[maintenance] ${tag}: ${err.message}`);
    }
    report.push(entry);
  }
  return report;
}

let timer = null;
export function startMaintenance({ firstAfterMs = 3 * 60 * 1000, everyMs = 6 * 60 * 60 * 1000 } = {}) {
  if (String(process.env.AUTO_MAINTENANCE || '').toLowerCase() === 'off' || timer) return;
  const run = () => runMaintenance().then((r) => {
    const made = r.filter((x) => x.backup).map((x) => x.backup);
    if (made.length) console.log(`[maintenance] backups: ${made.join(', ')}`);
  }).catch((err) => console.error(`[maintenance] ${err.message}`));
  setTimeout(run, firstAfterMs).unref();
  timer = setInterval(run, everyMs);
  timer.unref();
}
