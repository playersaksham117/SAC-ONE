import os from 'node:os';
import { config } from '../config/index.js';
import { AppError } from '../core/http.js';
import { generateId, nowIso } from '../core/utils.js';
import { istDate } from '../core/ist.js';
import { runWithFirm } from '../database/context.js';
import { getDatabase } from '../database/connection.js';
import { FirmRepository } from '../repositories/sqlite/firms.js';
import { attendanceService } from './attendance.js';
import { authService } from './index.js';

/**
 * Fingerprint attendance machines that "push" punches to a server (ZKTeco / eSSL / other
 * ZK-based machines with ADMS / Cloud Server / Push setting). The machine is pointed at this PC's
 * address and port 4000; it sends its serial number with every request. Only machines added in
 * ERP → Employees & Payroll → Attendance machines are heard, each belonging to one firm.
 * A punch is matched to the employee whose "machine user ID" equals the user number on the machine.
 */

const firms = new FirmRepository();
const need = (actor, key) => authService.checkPermission(actor.permissions, key);
const db = () => getDatabase();
const SERIAL = /^[A-Za-z0-9_-]{4,40}$/;

let serialCache = { at: 0, map: new Map() };
const unknown = new Map(); // serial -> { ip, lastSeen } (machines that called but are not added yet)

function serialToFirm(serial) {
  if (Date.now() - serialCache.at > 60_000) {
    const map = new Map();
    for (const firm of firms.findAll().filter((f) => f.isActive)) {
      try {
        runWithFirm({ firmId: firm.id }, () => {
          for (const r of db().prepare('SELECT serial_number FROM attendance_devices WHERE is_active = 1').all()) map.set(r.serial_number.toUpperCase(), firm.id);
        });
      } catch {
        // a firm whose database is not migrated yet has no machines
      }
    }
    serialCache = { at: Date.now(), map };
  }
  return serialCache.map.get(String(serial || '').toUpperCase()) || null;
}
const forgetSerials = () => { serialCache = { at: 0, map: new Map() }; };

/** This PC's local-network IPv4 addresses: what to type into the machine's server address. */
export function lanAddresses() {
  // Virtual adapters (VMware, VirtualBox, Hyper-V / WSL, VPNs) last: a machine on the shop network cannot reach them.
  const virtual = /vmware|virtualbox|vbox|vethernet|hyper-v|wsl|docker|tailscale|zerotier|vpn|loopback/i;
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')) out.push({ address: a.address, rank: virtual.test(name) ? 1 : 0 });
    }
  }
  return out.sort((x, y) => x.rank - y.rank).map((a) => a.address);
}

/** Where phones and machines on the shop network reach this server. */
export function serverInfo() {
  return { addresses: lanAddresses(), port: Number(config.port) || 4000 };
}

function mapDevice(r) {
  return {
    id: r.id,
    serialNumber: r.serial_number,
    name: r.name,
    isActive: Boolean(r.is_active),
    lastSeenAt: r.last_seen_at,
    lastIp: r.last_ip,
    punches: Number(r.punches || 0),
    lastPunchAt: r.last_punch_at || null,
  };
}

/** "2026-12-10 09:05:33" in the machine's clock (IST) → ISO, or null. */
function machineTime(text) {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(String(text || '').trim());
  if (!m) return null;
  const d = new Date(`${m[1]}T${m[2]}:${m[3]}:${m[4] || '00'}+05:30`);
  return Number.isNaN(d.getTime()) ? null : { iso: d.toISOString(), date: m[1] };
}

export class AttendanceDeviceService {
  list(actor) {
    need(actor, 'hr.settings.view');
    const devices = db().prepare(`SELECT d.*, (SELECT COUNT(*) FROM attendance_machine_punches p WHERE p.device_id = d.id) AS punches,
        (SELECT MAX(punch_at) FROM attendance_machine_punches p WHERE p.device_id = d.id) AS last_punch_at
      FROM attendance_devices d ORDER BY d.name`).all().map(mapDevice);
    const unmatched = db().prepare(`SELECT machine_user_id AS machineUserId, COUNT(*) AS punches, MAX(punch_at) AS lastPunchAt
      FROM attendance_machine_punches WHERE user_id IS NULL GROUP BY machine_user_id ORDER BY lastPunchAt DESC LIMIT 50`).all();
    const known = new Set(devices.map((d) => d.serialNumber.toUpperCase()));
    const waiting = [...unknown.entries()]
      .filter(([serial, v]) => !known.has(serial) && Date.now() - v.lastSeen < 24 * 3600 * 1000)
      .map(([serialNumber, v]) => ({ serialNumber, lastIp: v.ip, lastSeenAt: new Date(v.lastSeen).toISOString() }));
    return { devices, unmatched, waiting, server: serverInfo() };
  }

  add(data, actor) {
    need(actor, 'hr.settings.edit');
    const serial = String(data.serialNumber || '').trim().toUpperCase();
    const name = String(data.name || '').trim().slice(0, 60) || 'Attendance machine';
    if (!SERIAL.test(serial)) throw new AppError('Enter the machine serial number (Menu → System info → Device info)', 400);
    forgetSerials();
    const owner = serialToFirm(serial);
    if (owner) throw new AppError('This machine is already added (in this or another firm)', 409);
    const old = db().prepare('SELECT id FROM attendance_devices WHERE serial_number = ?').get(serial);
    if (old) {
      db().prepare('UPDATE attendance_devices SET is_active = 1, name = ?, updated_at = ? WHERE id = ?').run(name, nowIso(), old.id);
    } else {
      db().prepare(`INSERT INTO attendance_devices (id, serial_number, name, is_active, created_by, created_at, updated_at)
        VALUES (?, ?, ?, 1, ?, ?, ?)`).run(generateId(), serial, name, actor.user.id, nowIso(), nowIso());
    }
    unknown.delete(serial);
    forgetSerials();
    return this.list(actor);
  }

  setActive(id, active, actor) {
    need(actor, 'hr.settings.edit');
    const r = db().prepare('SELECT id, serial_number FROM attendance_devices WHERE id = ?').get(id);
    if (!r) throw new AppError('Machine not found', 404);
    if (active) {
      forgetSerials();
      const owner = serialToFirm(r.serial_number);
      if (owner) throw new AppError('This machine is now added in another firm', 409);
    }
    db().prepare('UPDATE attendance_devices SET is_active = ?, updated_at = ? WHERE id = ?').run(active ? 1 : 0, nowIso(), id);
    forgetSerials();
    return this.list(actor);
  }

  /** Give an employee the punches already received for their machine user ID (set after the fact). */
  claimPunches(machineUserId, userId) {
    db().prepare('UPDATE attendance_machine_punches SET user_id = ? WHERE machine_user_id = ? AND user_id IS NULL').run(userId, machineUserId);
    const today = istDate();
    const dates = db().prepare('SELECT DISTINCT work_date FROM attendance_machine_punches WHERE user_id = ? AND work_date <= ?').all(userId, today);
    for (const { work_date: d } of dates) attendanceService.applyMachineDay(userId, d);
  }

  /** ATTLOG lines from a machine: "PIN<TAB>YYYY-MM-DD HH:MM:SS<TAB>status<TAB>verify…". Returns lines taken. */
  #savePunches(device, body) {
    const today = istDate();
    const insert = db().prepare(`INSERT OR IGNORE INTO attendance_machine_punches
      (id, device_id, machine_user_id, punch_at, work_date, verify_type, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    const employees = new Map(db().prepare('SELECT machine_user_id, user_id FROM employees WHERE machine_user_id IS NOT NULL AND is_active = 1').all()
      .map((r) => [r.machine_user_id, r.user_id]));
    const touched = new Set();
    let taken = 0;
    for (const line of String(body || '').split(/\r?\n/)) {
      const cols = line.split('\t');
      const pin = String(cols[0] || '').trim();
      const at = machineTime(cols[1]);
      if (!/^[0-9A-Za-z]{1,20}$/.test(pin) || !at) continue;
      taken += 1;
      const userId = employees.get(pin) || null;
      const r = insert.run(generateId(), device.id, pin, at.iso, at.date, cols[3] != null ? String(cols[3]).slice(0, 10) : null, userId, nowIso());
      // a machine clock set in the future must not create future attendance
      if (r.changes && userId && at.date <= today) touched.add(`${userId}|${at.date}`);
    }
    for (const key of touched) {
      const [userId, date] = key.split('|');
      attendanceService.applyMachineDay(userId, date);
    }
    return taken;
  }

  /**
   * One ADMS request. Returns { status, text }.
   *   GET  /iclock/cdata?SN=…           handshake: the options below
   *   POST /iclock/cdata?SN=…&table=ATTLOG   punches
   *   GET  /iclock/getrequest?SN=…      commands for the machine: none
   */
  handle({ path, method, query, body, ip }) {
    const serial = String(query.SN || query.sn || '').trim().toUpperCase();
    if (!SERIAL.test(serial)) return { status: 400, text: 'Unknown serial number' };
    const firmId = serialToFirm(serial);
    if (!firmId) {
      unknown.set(serial, { ip, lastSeen: Date.now() });
      if (unknown.size > 200) unknown.delete(unknown.keys().next().value);
      // not "OK": the machine keeps its punches and sends them again once it is added
      return { status: 403, text: 'Machine not added in SACONE' };
    }
    return runWithFirm({ firmId }, () => {
      const device = db().prepare('SELECT * FROM attendance_devices WHERE serial_number = ? AND is_active = 1').get(serial);
      if (!device) return { status: 403, text: 'Machine not added in SACONE' };
      db().prepare('UPDATE attendance_devices SET last_seen_at = ?, last_ip = ? WHERE id = ?').run(nowIso(), ip || null, device.id);
      const page = path.replace(/\.aspx$/i, '').toLowerCase();
      if (page.endsWith('/cdata') && method === 'GET') {
        return {
          status: 200,
          text: [
            `GET OPTION FROM: ${serial}`,
            'ATTLOGStamp=None', 'OPERLOGStamp=9999', 'ATTPHOTOStamp=None',
            'ErrorDelay=30', 'Delay=10', 'TransTimes=00:00;14:05', 'TransInterval=1',
            'TransFlag=TransData AttLog', 'Realtime=1', 'Encrypt=None',
          ].join('\n'),
        };
      }
      if (page.endsWith('/cdata') && method === 'POST') {
        const table = String(query.table || '').toUpperCase();
        if (table !== 'ATTLOG') return { status: 200, text: 'OK' };
        const n = db().transaction(() => this.#savePunches(device, body))();
        return { status: 200, text: `OK: ${n}` };
      }
      return { status: 200, text: 'OK' };
    });
  }
}

export const attendanceDeviceService = new AttendanceDeviceService();

/** Tests only. */
export function resetDeviceState() {
  forgetSerials();
  unknown.clear();
}
