import { AppError } from '../core/http.js';
import { generateId, nowIso } from '../core/utils.js';
import { istDate } from '../core/ist.js';
import { getDatabase } from '../database/connection.js';
import { repos } from '../repositories/index.js';
import { drawerKickBytes, listPrinters, sendRaw } from '../core/raw-printer.js';
import { authService } from './index.js';

/**
 * Cash drawer plugged into the receipt printer's RJ11 (DK) port, the printer on the SACONE PC by USB.
 * SAC-POS phones and the web POS ask this server to open it when a bill is paid in cash; every
 * opening (and failure) is logged with the cash and notes counted for that bill.
 */

const settings = repos.systemSettings;
const KEYS = {
  printer: 'pos.cash_drawer.printer',
  pin: 'pos.cash_drawer.pin',
  autoOpen: 'pos.cash_drawer.auto_open',
  countNotes: 'pos.cash_drawer.count_notes',
};
const PINS = ['2', '5', 'both'];
const DENOMS = new Set(['2000', '500', '200', '100', '50', '20', '10', '5', '2', '1']);

const need = (actor, key) => authService.checkPermission(actor.permissions, key);
const money = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n < 1e9 ? Math.round(n * 100) / 100 : null;
};
/** {"500": 2} with known denominations and sane counts only; null when empty. */
function cleanNotes(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    const n = Math.trunc(Number(v));
    if (DENOMS.has(String(k)) && n > 0 && n <= 100000) out[String(k)] = n;
  }
  return Object.keys(out).length ? out : null;
}
const parseNotes = (s) => { try { return s ? JSON.parse(s) : null; } catch { return null; } };

// One printer, one command at a time (two counters finishing together must not interleave).
let queue = Promise.resolve();
const serial = (fn) => {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
};

export class CashDrawerService {
  #send = sendRaw;

  /** Tests: replace the printer (fn(printer, bytes) → Promise). */
  useSender(fn) { this.#send = fn || sendRaw; }

  /** What terminals need: whether a drawer is set up, open it automatically, count notes. */
  terminalSettings() {
    const printer = settings.get(KEYS.printer)?.value || '';
    return {
      enabled: Boolean(printer),
      autoOpen: Boolean(printer) && settings.getBoolean(KEYS.autoOpen, true),
      countNotes: settings.getBoolean(KEYS.countNotes, true),
    };
  }

  config(actor) {
    need(actor, 'pos.devices.view');
    const pin = settings.get(KEYS.pin)?.value;
    return {
      printer: settings.get(KEYS.printer)?.value || '',
      pin: PINS.includes(pin) ? pin : '2',
      autoOpen: settings.getBoolean(KEYS.autoOpen, true),
      countNotes: settings.getBoolean(KEYS.countNotes, true),
      serverOs: process.platform,
    };
  }

  saveConfig(body, actor) {
    need(actor, 'pos.devices.edit');
    const printer = String(body?.printer ?? '').trim().slice(0, 200);
    const pin = PINS.includes(String(body?.pin)) ? String(body.pin) : '2';
    settings.upsert(KEYS.printer, printer, undefined, actor.user?.id);
    settings.upsert(KEYS.pin, pin, undefined, actor.user?.id);
    if (body?.autoOpen !== undefined) settings.upsert(KEYS.autoOpen, body.autoOpen ? 'true' : 'false', undefined, actor.user?.id);
    if (body?.countNotes !== undefined) settings.upsert(KEYS.countNotes, body.countNotes ? 'true' : 'false', undefined, actor.user?.id);
    return this.config(actor);
  }

  async printers(actor) {
    need(actor, 'pos.devices.view');
    try {
      return { printers: await listPrinters() };
    } catch (err) {
      return { printers: [], error: err.message };
    }
  }

  /** ERP → Settings → POS Devices & Sync → Cash drawer → "Open drawer now". */
  async test(actor) {
    need(actor, 'pos.devices.edit');
    return this.#open({ reason: 'test', userId: actor.user?.id, userName: actor.user?.fullName || actor.user?.email || null });
  }

  /**
   * From a terminal: reason 'sale' (a bill paid in cash) or 'manual' (the "Open drawer" button).
   * The signed-in staff member must be active and allowed to make POS sales.
   */
  async openFromTerminal(device, staff, body = {}) {
    if (!staff?.isActive) throw new AppError('Sign in on this terminal to open the cash drawer', 403, 'FORBIDDEN');
    const perms = staff.permissions || [];
    if (!perms.includes('*') && !perms.includes('pos.sales.create')) throw new AppError('You are not allowed to open the cash drawer', 403, 'FORBIDDEN');
    const reason = body.reason === 'manual' ? 'manual' : 'sale';
    return this.#open({
      reason,
      billRef: String(body.billRef || '').trim().slice(0, 60) || null,
      cashAmount: money(body.cashAmount) ?? 0,
      tendered: money(body.tendered),
      change: money(body.change),
      received: cleanNotes(body.received),
      changeNotes: cleanNotes(body.changeNotes),
      deviceId: device.id,
      deviceName: device.name,
      userId: staff.id,
      userName: staff.fullName || null,
    });
  }

  async #open(entry) {
    const printer = settings.get(KEYS.printer)?.value || '';
    if (!printer) throw new AppError('No cash drawer is set up. In ERP → Settings → Cash drawer, choose the receipt printer it is plugged into.', 400, 'NO_DRAWER');
    const pin = settings.get(KEYS.pin)?.value;
    let error = null;
    try {
      await serial(() => this.#send(printer, drawerKickBytes(PINS.includes(pin) ? pin : '2')));
    } catch (err) {
      error = err.message;
    }
    const id = generateId();
    getDatabase().prepare(`
      INSERT INTO cash_drawer_log (id, opened_at, reason, bill_ref, cash_amount, tendered, change_given, notes_received, notes_change,
        device_id, device_name, user_id, user_name, printer, ok, error)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id, nowIso(), entry.reason, entry.billRef ?? null, entry.cashAmount ?? 0, entry.tendered ?? null, entry.change ?? null,
      entry.received ? JSON.stringify(entry.received) : null, entry.changeNotes ? JSON.stringify(entry.changeNotes) : null,
      entry.deviceId ?? null, entry.deviceName ?? null, entry.userId ?? null, entry.userName ?? null, printer, error ? 0 : 1, error,
    );
    if (error) throw new AppError(`Cash drawer did not open: ${error}`, 502, 'DRAWER_FAILED');
    return { opened: true, id };
  }

  /** The drawer log for one day (IST), newest first, with that day's cash totals. */
  log(query, actor) {
    need(actor, 'pos.devices.view');
    const date = /^\d{4}-\d{2}-\d{2}$/.test(String(query?.date || '')) ? String(query.date) : istDate();
    // IST day → UTC range (IST = UTC+5:30)
    const from = new Date(`${date}T00:00:00+05:30`).toISOString();
    const to = new Date(new Date(`${date}T00:00:00+05:30`).getTime() + 86400000).toISOString();
    const rows = getDatabase().prepare(`
      SELECT * FROM cash_drawer_log WHERE opened_at >= ? AND opened_at < ? ORDER BY opened_at DESC LIMIT 500
    `).all(from, to).map((r) => ({
      id: r.id, openedAt: r.opened_at, reason: r.reason, billRef: r.bill_ref, cashAmount: r.cash_amount,
      tendered: r.tendered, change: r.change_given, notesReceived: parseNotes(r.notes_received), notesChange: parseNotes(r.notes_change),
      deviceName: r.device_name, userName: r.user_name, ok: Boolean(r.ok), error: r.error,
    }));
    const opened = rows.filter((r) => r.ok);
    // Notes in the drawer from today's bills: received minus change given back.
    const notes = {};
    for (const r of rows.filter((x) => x.reason === 'sale')) {
      for (const [k, n] of Object.entries(r.notesReceived || {})) notes[k] = (notes[k] || 0) + n;
      for (const [k, n] of Object.entries(r.notesChange || {})) notes[k] = (notes[k] || 0) - n;
    }
    return {
      date,
      rows,
      totals: {
        openings: opened.length,
        failed: rows.length - opened.length,
        manual: opened.filter((r) => r.reason === 'manual').length,
        cashSales: Math.round(rows.filter((r) => r.reason === 'sale').reduce((s, r) => s + (r.cashAmount || 0), 0) * 100) / 100,
        notes,
      },
    };
  }
}

export const cashDrawerService = new CashDrawerService();
