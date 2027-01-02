import { AppError } from '../core/http.js';
import { generateId, nowIso } from '../core/utils.js';
import {
  daysOfMonth, isDate, isHhmm, isMonth, istDate, istHhmm, istMinutes, istToIso, weekdayOf,
} from '../core/ist.js';
import { currentFirmId } from '../database/context.js';
import { getDatabase } from '../database/connection.js';
import { repos } from '../repositories/index.js';
import { authService } from './index.js';
import { checkinGuard } from './checkin.js';

/**
 * Attendance of the firm's users (User Management). Staff check in / out from the ERP or SAC-POS;
 * managers mark or correct the daily register; the monthly summary counts days and hours.
 * Times are kept as ISO timestamps; dates and office hours follow IST.
 */

export const STATUSES = ['present', 'half_day', 'absent', 'leave', 'holiday', 'week_off'];
const SETTINGS = {
  start: ['attendance.start_time', '10:00'],
  grace: ['attendance.grace_minutes', '15'],
  halfDayHours: ['attendance.half_day_hours', '4'],
  weekOff: ['attendance.week_off', '0'],
};

const need = (actor, key) => authService.checkPermission(actor.permissions, key);
const db = () => getDatabase();
const settingsRepo = repos.systemSettings;

function mapRecord(r) {
  if (!r) return null;
  return {
    id: r.id,
    userId: r.user_id,
    date: r.work_date,
    status: r.status,
    checkIn: r.check_in,
    checkOut: r.check_out,
    inTime: istHhmm(r.check_in),
    outTime: istHhmm(r.check_out),
    minutes: Number(r.minutes || 0),
    late: Boolean(r.late),
    source: r.source,
    note: r.note,
    markedBy: r.marked_by,
    // 'leave' days: paid (casual / sick …) or unpaid (leave without pay)
    paidLeave: r.status === 'leave' ? Boolean(r.paid_leave ?? 1) : null,
    leaveRequestId: r.leave_request_id || null,
    inLocation: r.in_lat != null ? { lat: r.in_lat, lng: r.in_lng, accuracy: r.in_accuracy } : null,
    outLocation: r.out_lat != null ? { lat: r.out_lat, lng: r.out_lng, accuracy: r.out_accuracy } : null,
    // how the check-in / check-out was confirmed: 'app', 'biometric', 'code', 'biometric+code', 'machine', 'erp', 'pos'
    inVerified: r.in_verified || null,
    outVerified: r.out_verified || null,
    updatedAt: r.updated_at,
  };
}

/** Optional GPS position sent by the phone app: { lat, lng, accuracy } in degrees / metres, or null. */
export function cleanLocation(loc) {
  if (!loc || loc.lat == null || loc.lng == null) return null;
  const lat = Number(loc.lat);
  const lng = Number(loc.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    throw new AppError('Location is not valid', 400, 'BAD_LOCATION');
  }
  const accuracy = Number(loc.accuracy);
  return {
    lat: Math.round(lat * 1e6) / 1e6,
    lng: Math.round(lng * 1e6) / 1e6,
    accuracy: Number.isFinite(accuracy) && accuracy >= 0 ? Math.round(accuracy) : null,
  };
}

const toMinutes = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

export class AttendanceService {
  settings() {
    const get = ([key, fallback]) => settingsRepo.get(key)?.value ?? fallback;
    return {
      startTime: isHhmm(get(SETTINGS.start)) ? get(SETTINGS.start) : '10:00',
      graceMinutes: Math.max(0, Number(get(SETTINGS.grace)) || 0),
      halfDayHours: Math.max(0, Number(get(SETTINGS.halfDayHours)) || 0),
      weekOff: String(get(SETTINGS.weekOff)).split(',').map((d) => d.trim()).filter((d) => /^[0-6]$/.test(d)).map(Number),
    };
  }

  saveSettings(data, actor) {
    need(actor, 'attendance.register.edit');
    if (!isHhmm(data.startTime)) throw new AppError('Office start time must be HH:MM', 400);
    const grace = Number(data.graceMinutes);
    const half = Number(data.halfDayHours);
    if (!(grace >= 0 && grace <= 240)) throw new AppError('Grace minutes must be 0–240', 400);
    if (!(half >= 0 && half <= 12)) throw new AppError('Half-day hours must be 0–12', 400);
    const weekOff = [...new Set((data.weekOff || []).map(Number).filter((d) => d >= 0 && d <= 6))].sort();
    settingsRepo.upsert(SETTINGS.start[0], data.startTime, 'Office start time (IST)', actor.user.id);
    settingsRepo.upsert(SETTINGS.grace[0], grace, 'Minutes after start before a check-in is late', actor.user.id);
    settingsRepo.upsert(SETTINGS.halfDayHours[0], half, 'Worked hours below this count as a half day', actor.user.id);
    settingsRepo.upsert(SETTINGS.weekOff[0], weekOff.join(','), 'Weekly off days (0 = Sunday)', actor.user.id);
    return this.settings();
  }

  #record(userId, date) {
    return mapRecord(db().prepare('SELECT * FROM attendance WHERE user_id = ? AND work_date = ?').get(userId, date));
  }

  /**
   * Check in (action 'in') or out ('out') now, from the ERP, a SAC-POS terminal or the staff app (with GPS).
   * proof: { biometric?, code? } from the Staff app, checked against the employee's check-in method.
   */
  punch(userId, action, source = 'erp', location = null, proof = {}) {
    if (action !== 'in' && action !== 'out') throw new AppError("Action must be 'in' or 'out'", 400);
    const loc = cleanLocation(location);
    const verified = checkinGuard(userId, action, source, proof);
    const today = istDate();
    const now = new Date();
    const existing = this.#record(userId, today);
    const s = this.settings();
    if (action === 'in') {
      if (existing?.checkIn) throw new AppError(`Already checked in today at ${existing.inTime}`, 409, 'ALREADY_IN');
      const late = istMinutes(now) > toMinutes(s.startTime) + s.graceMinutes ? 1 : 0;
      if (existing) {
        // e.g. a leave day the person came in on after all: it becomes a working day
        db().prepare(`UPDATE attendance SET status = 'present', check_in = ?, late = ?, source = ?, paid_leave = 1, leave_request_id = NULL,
          in_lat = ?, in_lng = ?, in_accuracy = ?, in_verified = ?, updated_at = ? WHERE id = ?`)
          .run(now.toISOString(), late, source, loc?.lat ?? null, loc?.lng ?? null, loc?.accuracy ?? null, verified, nowIso(), existing.id);
      } else {
        db().prepare(`INSERT INTO attendance (id, user_id, work_date, status, check_in, late, source, in_lat, in_lng, in_accuracy, in_verified, created_at, updated_at)
          VALUES (?, ?, ?, 'present', ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
          .run(generateId(), userId, today, now.toISOString(), late, source, loc?.lat ?? null, loc?.lng ?? null, loc?.accuracy ?? null, verified, nowIso(), nowIso());
      }
    } else if (action === 'out') {
      if (!existing?.checkIn) throw new AppError('Check in first', 409, 'NOT_IN');
      if (existing.checkOut) throw new AppError(`Already checked out today at ${existing.outTime}`, 409, 'ALREADY_OUT');
      const minutes = Math.max(0, Math.round((now - new Date(existing.checkIn)) / 60000));
      const status = s.halfDayHours > 0 && minutes < s.halfDayHours * 60 ? 'half_day' : 'present';
      db().prepare('UPDATE attendance SET check_out = ?, minutes = ?, status = ?, out_lat = ?, out_lng = ?, out_accuracy = ?, out_verified = ?, updated_at = ? WHERE id = ?')
        .run(now.toISOString(), minutes, status, loc?.lat ?? null, loc?.lng ?? null, loc?.accuracy ?? null, verified, nowIso(), existing.id);
    }
    return this.#record(userId, today);
  }

  /**
   * Rebuild one person's day from the fingerprint machine's punches: the first punch is the
   * check-in, the last (if later) the check-out. A check-in / out already made in the app is kept
   * when it is earlier / later. Days marked by hand (source 'admin') are left alone.
   */
  applyMachineDay(userId, date) {
    const punches = db().prepare('SELECT punch_at FROM attendance_machine_punches WHERE user_id = ? AND work_date = ? ORDER BY punch_at')
      .all(userId, date).map((r) => r.punch_at);
    if (!punches.length) return null;
    const existing = this.#record(userId, date);
    if (existing?.source === 'admin') return existing;
    const s = this.settings();
    const first = punches[0];
    const last = punches[punches.length - 1];
    const inFromMachine = !existing?.checkIn || first < existing.checkIn;
    const checkIn = inFromMachine ? first : existing.checkIn;
    let checkOut = existing?.checkOut || null;
    let outFromMachine = false;
    if (last > checkIn && (!checkOut || last > checkOut)) { checkOut = last; outFromMachine = true; }
    const minutes = checkOut ? Math.max(0, Math.round((new Date(checkOut) - new Date(checkIn)) / 60000)) : 0;
    const status = checkOut && s.halfDayHours > 0 && minutes < s.halfDayHours * 60 ? 'half_day' : 'present';
    const late = istMinutes(new Date(checkIn)) > toMinutes(s.startTime) + s.graceMinutes ? 1 : 0;
    if (existing) {
      db().prepare(`UPDATE attendance SET status = ?, check_in = ?, check_out = ?, minutes = ?, late = ?, paid_leave = 1, leave_request_id = NULL,
        source = CASE WHEN check_in IS NULL THEN 'machine' ELSE source END,
        in_verified = CASE WHEN ? THEN 'machine' ELSE in_verified END, out_verified = CASE WHEN ? THEN 'machine' ELSE out_verified END,
        updated_at = ? WHERE id = ?`)
        .run(status, checkIn, checkOut, minutes, late, inFromMachine ? 1 : 0, outFromMachine ? 1 : 0, nowIso(), existing.id);
    } else {
      db().prepare(`INSERT INTO attendance (id, user_id, work_date, status, check_in, check_out, minutes, late, source, in_verified, out_verified, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'machine', 'machine', ?, ?, ?)`)
        .run(generateId(), userId, date, status, checkIn, checkOut, minutes, late, checkOut ? 'machine' : null, nowIso(), nowIso());
    }
    return this.#record(userId, date);
  }

  /** My today and my month. */
  me(query, actor) {
    need(actor, 'attendance.self.view');
    const month = isMonth(query.month) ? query.month : istDate().slice(0, 7);
    const rows = this.monthRecords(actor.user.id, month);
    return {
      today: this.#record(actor.user.id, istDate()),
      date: istDate(),
      month,
      records: rows,
      totals: this.#totals(rows),
      settings: this.settings(),
    };
  }

  /** One person's attendance rows for a 'YYYY-MM' month, newest first. */
  monthRecords(userId, month) {
    return db().prepare('SELECT * FROM attendance WHERE user_id = ? AND substr(work_date, 1, 7) = ? ORDER BY work_date DESC')
      .all(userId, month).map(mapRecord);
  }

  checkIn(actor) {
    need(actor, 'attendance.self.create');
    return this.punch(actor.user.id, 'in', 'erp');
  }

  checkOut(actor) {
    need(actor, 'attendance.self.create');
    return this.punch(actor.user.id, 'out', 'erp');
  }

  /** The firm's active users, plus anyone else with attendance in the period (e.g. the group owner). */
  #users(recordUserIds = []) {
    const list = repos.users.findAll({ includeInactive: false, firmId: currentFirmId() });
    const known = new Set(list.map((u) => u.id));
    for (const id of new Set(recordUserIds)) {
      if (known.has(id)) continue;
      const u = repos.users.findById(id);
      if (u) list.push(u);
    }
    return list;
  }

  /** Everyone's attendance for one day. */
  register(query, actor) {
    need(actor, 'attendance.register.view');
    const date = isDate(query.date) ? query.date : istDate();
    const byUser = new Map(db().prepare('SELECT * FROM attendance WHERE work_date = ?').all(date).map((r) => [r.user_id, mapRecord(r)]));
    const weekOff = this.settings().weekOff.includes(weekdayOf(date));
    return {
      date,
      isWeekOff: weekOff,
      rows: this.#users([...byUser.keys()]).map((u) => ({ userId: u.id, fullName: u.fullName, roleName: u.roleName, record: byUser.get(u.id) || null })),
    };
  }

  /** Mark or correct a day for several users at once. */
  saveRegister(data, actor) {
    need(actor, 'attendance.register.edit');
    if (!isDate(data.date)) throw new AppError('Choose a date', 400);
    if (data.date > istDate()) throw new AppError('Attendance cannot be marked for a future date', 400);
    const users = new Map(this.#users(db().prepare('SELECT user_id FROM attendance WHERE work_date = ?').all(data.date).map((r) => r.user_id)).map((u) => [u.id, u]));
    const s = this.settings();
    let saved = 0;
    for (const e of data.entries || []) {
      if (!users.has(e.userId)) throw new AppError('Unknown user in the register', 400);
      const existing = this.#record(e.userId, data.date);
      if (!e.status) {
        if (existing) { db().prepare('DELETE FROM attendance WHERE id = ?').run(existing.id); saved += 1; }
        continue;
      }
      // 'unpaid_leave' (or status 'leave' + paidLeave false) = leave without pay
      const unpaid = e.status === 'unpaid_leave' || (e.status === 'leave' && e.paidLeave === false);
      if (unpaid) e.status = 'leave';
      const paidLeave = e.status === 'leave' && unpaid ? 0 : 1;
      if (!STATUSES.includes(e.status)) throw new AppError('Unknown status', 400);
      const working = ['present', 'half_day'].includes(e.status);
      for (const t of [e.inTime, e.outTime]) if (t && !isHhmm(t)) throw new AppError('Times must be HH:MM', 400);
      const checkIn = working && e.inTime ? istToIso(data.date, e.inTime) : null;
      const checkOut = working && e.outTime ? istToIso(data.date, e.outTime) : null;
      if (checkIn && checkOut && checkOut <= checkIn) throw new AppError(`${users.get(e.userId).fullName}: out time must be after in time`, 400);
      const minutes = checkIn && checkOut ? Math.round((new Date(checkOut) - new Date(checkIn)) / 60000) : 0;
      const late = checkIn && toMinutes(e.inTime) > toMinutes(s.startTime) + s.graceMinutes ? 1 : 0;
      const note = String(e.note || '').trim().slice(0, 200) || null;
      const same = existing && existing.status === e.status && existing.inTime === (checkIn ? e.inTime : null)
        && existing.outTime === (checkOut ? e.outTime : null) && (existing.note || null) === note
        && (e.status !== 'leave' || existing.paidLeave === Boolean(paidLeave));
      if (same) continue;
      if (existing) {
        // a day changed by hand no longer belongs to a leave request
        db().prepare(`UPDATE attendance SET status = ?, check_in = ?, check_out = ?, minutes = ?, late = ?, note = ?, source = 'admin',
          paid_leave = ?, leave_request_id = CASE WHEN ? = 'leave' AND paid_leave = ? THEN leave_request_id ELSE NULL END,
          marked_by = ?, updated_at = ? WHERE id = ?`)
          .run(e.status, checkIn, checkOut, minutes, late, note, paidLeave, e.status, paidLeave, actor.user.id, nowIso(), existing.id);
      } else {
        db().prepare(`INSERT INTO attendance (id, user_id, work_date, status, check_in, check_out, minutes, late, source, note, paid_leave, marked_by, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'admin', ?, ?, ?, ?, ?)`)
          .run(generateId(), e.userId, data.date, e.status, checkIn, checkOut, minutes, late, note, paidLeave, actor.user.id, nowIso(), nowIso());
      }
      saved += 1;
    }
    return { saved, ...this.register({ date: data.date }, actor) };
  }

  totals(records) { return this.#totals(records); }

  #totals(records) {
    const t = { present: 0, half_day: 0, absent: 0, leave: 0, unpaid_leave: 0, holiday: 0, week_off: 0, late: 0, minutes: 0 };
    for (const r of records) {
      t[r.status] += 1;
      if (r.status === 'leave' && r.paidLeave === false) t.unpaid_leave += 1;
      if (r.late) t.late += 1;
      t.minutes += r.minutes;
    }
    t.days = t.present + t.half_day / 2;
    return t;
  }

  /** Per user for a month: days present / half / absent / leave, late arrivals, hours, days not marked. */
  summary(query, actor) {
    if (!actor.permissions.includes('attendance.register.view')) need(actor, 'attendance.reports.view');
    const month = isMonth(query.month) ? query.month : istDate().slice(0, 7);
    const today = istDate();
    const { weekOff } = this.settings();
    const days = daysOfMonth(month).filter((d) => d <= today);
    const workingDays = days.filter((d) => !weekOff.includes(weekdayOf(d)));
    const rows = db().prepare('SELECT * FROM attendance WHERE substr(work_date, 1, 7) = ?').all(month).map(mapRecord);
    // Days before attendance was first used in this firm are not counted as "not marked".
    const firstUse = db().prepare('SELECT MIN(work_date) AS d FROM attendance').get()?.d || today;
    const byUser = new Map();
    for (const r of rows) {
      if (!byUser.has(r.userId)) byUser.set(r.userId, []);
      byUser.get(r.userId).push(r);
    }
    return {
      month,
      workingDays: workingDays.length,
      rows: this.#users([...byUser.keys()]).map((u) => {
        const recs = byUser.get(u.id) || [];
        const marked = new Set(recs.map((r) => r.date));
        const joined = String(u.createdAt || '').slice(0, 10);
        const notMarked = workingDays.filter((d) => !marked.has(d) && d >= joined && d >= firstUse && d < today).length;
        return { userId: u.id, fullName: u.fullName, roleName: u.roleName, ...this.#totals(recs), notMarked };
      }),
    };
  }

  /** SAC-POS: check in / out for the signed-in staff member on this terminal. */
  posPunch(staff, action) {
    if (!staff?.exists) throw new AppError('Staff member not found', 404);
    if (!staff.isActive) throw new AppError('This login is not active for this firm', 403);
    if (!staff.permissions.includes('attendance.self.create')) throw new AppError('Your role does not include attendance check-in', 403, 'FORBIDDEN');
    if (action === 'status') return { today: this.#record(staff.id, istDate()), date: istDate() };
    return { today: this.punch(staff.id, action, 'pos'), date: istDate() };
  }
}

export const attendanceService = new AttendanceService();
