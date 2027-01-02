import { AppError } from '../core/http.js';
import { generateId, nowIso } from '../core/utils.js';
import { daysOfMonth, isDate, isMonth, istDate, weekdayOf } from '../core/ist.js';
import { currentFirmId } from '../database/context.js';
import { getCoreDatabase, getDatabase } from '../database/connection.js';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import {
  ensureFirmRoles, FIRM_ADMIN, GROUP_OWNER, isNoLoginEmail, NO_LOGIN_DOMAIN, STAFF_APP,
} from '../database/firm-identity.js';
import { repos } from '../repositories/index.js';
import { attendanceService } from './attendance.js';
import { CHECKIN_METHODS, CHECKIN_METHOD_LABELS, currentCheckinCode } from './checkin.js';
import { attendanceDeviceService } from './attendance-devices.js';
import { authService, isFirmAdmin, userService } from './index.js';
import { payslipHtml } from './payslip-document.js';

/**
 * Employees, leave, salary advances and monthly payroll (wages + advances; no PF / ESI / TDS).
 *
 * An employee is the HR profile of one ERP login (users.id). Everything personal (attendance,
 * leave, advances, payslips) is keyed by that user id, so the self-service methods (my*) only
 * ever read rows WHERE user_id = the signed-in user: nobody reaches another person's data there.
 *
 * Pay from the attendance register: present, half day (½), paid leave, holiday and week off are
 * paid; absent, unpaid leave and days not marked are not. Monthly pay = salary ÷ days in the
 * month × paid days; daily pay = rate × paid days. Overtime = hours beyond a full day × the
 * employee's overtime rate. Payroll: draft → approved (locked, advances recovered) → paid
 * (one Salary/Wages expense posted to Finance) or cancelled.
 */

const SALARY_CATEGORY = 'fin-cat-exp-salary';
const ADVANCE_CATEGORY = 'fin-cat-exp-advance';
const PAYMENT_MODES = ['cash', 'upi', 'bank', 'cheque', 'other'];
const SETTINGS = {
  fullDayHours: ['hr.full_day_hours', '9', 'Hours in a full working day; more counts as overtime'],
  dailyWeekOffPaid: ['hr.daily_week_off_paid', '1', 'Daily-rated staff are paid for weekly offs (1 = yes)'],
};

const db = () => getDatabase();
const need = (actor, key) => authService.checkPermission(actor.permissions, key);
const can = (actor, key) => actor.permissions.includes('*') || actor.permissions.includes(key);
const round2 = (n) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
const text = (v, max = 200) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max) || null;
const money = (v, label) => {
  const n = Number(v ?? 0);
  if (!Number.isFinite(n) || n < 0) throw new AppError(`${label} must be zero or more`, 400);
  return round2(n);
};
const meta = (req) => ({ ipAddress: req?.ip || null, userAgent: req?.headers?.['user-agent'] || null });
const monthOfToday = () => istDate().slice(0, 7);
const addDays = (date, n) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

function audit(actor, req, action, recordType, recordId, newValue, previousValue) {
  repos.auditLogs.create({
    userId: actor.user.id, userName: actor.user.fullName, action, module: 'hr', recordType, recordId,
    newValue, previousValue, ...meta(req),
  });
}

/* ───────────── row mapping ───────────── */

function mapEmployee(r, user) {
  if (!r) return null;
  return {
    id: r.id,
    userId: r.user_id,
    code: r.code,
    fullName: user?.fullName || null,
    hasLogin: Boolean(user) && !isNoLoginEmail(user.email),
    email: user && !isNoLoginEmail(user.email) ? user.email : null,
    roleName: user && !isNoLoginEmail(user.email) ? user.roleName : null,
    loginActive: user ? Boolean(user.isActive) && !isNoLoginEmail(user.email) : false,
    designation: r.designation,
    department: r.department,
    joiningDate: r.joining_date,
    leavingDate: r.leaving_date,
    payType: r.pay_type,
    salary: Number(r.salary || 0),
    overtimeRate: Number(r.overtime_rate || 0),
    bankName: r.bank_name,
    accountNumber: r.account_number,
    ifsc: r.ifsc,
    upiId: r.upi_id,
    phone: r.phone,
    address: r.address,
    notes: r.notes,
    isActive: Boolean(r.is_active),
    checkinMethod: r.checkin_method || 'app',
    machineUserId: r.machine_user_id || null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

const mapLeaveType = (r) => r && ({ id: r.id, code: r.code, name: r.name, isPaid: Boolean(r.is_paid), isActive: Boolean(r.is_active), sortOrder: r.sort_order });

function mapLeave(r, names = new Map()) {
  if (!r) return null;
  return {
    id: r.id,
    userId: r.user_id,
    fullName: names.get(r.user_id) || null,
    leaveTypeId: r.leave_type_id,
    leaveType: r.leave_type_name || null,
    leaveCode: r.leave_type_code || null,
    fromDate: r.from_date,
    toDate: r.to_date,
    days: Number(r.days || 0),
    isPaid: Boolean(r.is_paid),
    reason: r.reason,
    status: r.status,
    decidedBy: r.decided_by,
    decidedByName: names.get(r.decided_by) || null,
    decidedAt: r.decided_at,
    decisionNote: r.decision_note,
    createdAt: r.created_at,
  };
}

function mapAdvance(r, names = new Map()) {
  if (!r) return null;
  const amount = Number(r.amount || 0);
  const recovered = Number(r.recovered_amount || 0);
  return {
    id: r.id,
    advanceNumber: r.advance_number,
    userId: r.user_id,
    fullName: names.get(r.user_id) || null,
    givenDate: r.given_date,
    amount,
    recoveredAmount: recovered,
    balance: round2(amount - recovered),
    installment: Number(r.installment || 0),
    paymentMode: r.payment_mode,
    paymentAccountId: r.payment_account_id,
    reason: r.reason,
    status: r.status,
    financialTransactionId: r.financial_transaction_id,
    createdAt: r.created_at,
  };
}

function mapRun(r) {
  if (!r) return null;
  return {
    id: r.id,
    runNumber: r.run_number,
    month: r.month,
    status: r.status,
    totalGross: Number(r.total_gross || 0),
    totalDeductions: Number(r.total_deductions || 0),
    totalNet: Number(r.total_net || 0),
    lineCount: r.line_count != null ? Number(r.line_count) : undefined,
    notes: r.notes,
    createdBy: r.created_by,
    approvedBy: r.approved_by,
    approvedAt: r.approved_at,
    paidBy: r.paid_by,
    paidAt: r.paid_at,
    paymentDate: r.payment_date,
    paymentMode: r.payment_mode,
    paymentAccountId: r.payment_account_id,
    financialTransactionId: r.financial_transaction_id,
    cancelledAt: r.cancelled_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function mapLine(r) {
  if (!r) return null;
  return {
    id: r.id,
    runId: r.run_id,
    userId: r.user_id,
    employeeId: r.employee_id,
    employeeCode: r.employee_code,
    employeeName: r.employee_name,
    designation: r.designation,
    department: r.department,
    payType: r.pay_type,
    rate: Number(r.rate),
    monthDays: r.month_days,
    employedDays: r.employed_days,
    presentDays: Number(r.present_days),
    halfDays: Number(r.half_days),
    paidLeaveDays: Number(r.paid_leave_days),
    unpaidLeaveDays: Number(r.unpaid_leave_days),
    absentDays: Number(r.absent_days),
    holidayDays: Number(r.holiday_days),
    weekOffDays: Number(r.week_off_days),
    notMarkedDays: Number(r.not_marked_days),
    paidDays: Number(r.paid_days),
    basePay: Number(r.base_pay),
    overtimeHours: Number(r.overtime_hours),
    overtimeRate: Number(r.overtime_rate),
    overtimePay: Number(r.overtime_pay),
    bonus: Number(r.bonus),
    deduction: Number(r.deduction),
    advanceRecovery: Number(r.advance_recovery),
    grossPay: Number(r.gross_pay),
    netPay: Number(r.net_pay),
    note: r.note,
    // present when read with the run (payslips)
    month: r.month,
    runNumber: r.run_number,
    runStatus: r.run_status,
    paymentDate: r.payment_date,
  };
}

/* ───────────── service ───────────── */

export class HrService {
  /* users (core database) of the open firm */

  #firmId() {
    const id = currentFirmId();
    if (!id) throw new AppError('Choose a firm first', 409, 'FIRM_NOT_SELECTED');
    return id;
  }

  #userMap() {
    const firmId = currentFirmId();
    return new Map(repos.users.findAll({ includeInactive: true, firmId }).map((u) => [u.id, u]));
  }

  #names() {
    return new Map([...this.#userMap()].map(([id, u]) => [id, u.fullName]));
  }

  /* settings */

  settings() {
    const get = ([key, fallback]) => repos.systemSettings.get(key)?.value ?? fallback;
    const full = Number(get(SETTINGS.fullDayHours));
    return {
      fullDayHours: full > 0 && full <= 24 ? full : 9,
      dailyWeekOffPaid: !['0', 'false', 'no', 'off'].includes(String(get(SETTINGS.dailyWeekOffPaid)).toLowerCase()),
    };
  }

  saveSettings(data, actor, req) {
    need(actor, 'hr.settings.edit');
    const full = Number(data.fullDayHours);
    if (!(full > 0 && full <= 24)) throw new AppError('Full-day hours must be between 1 and 24', 400);
    repos.systemSettings.upsert(SETTINGS.fullDayHours[0], String(full), SETTINGS.fullDayHours[2], actor.user.id);
    repos.systemSettings.upsert(SETTINGS.dailyWeekOffPaid[0], data.dailyWeekOffPaid ? '1' : '0', SETTINGS.dailyWeekOffPaid[2], actor.user.id);
    audit(actor, req, 'update', 'hr_settings', 'hr', this.settings());
    return this.settings();
  }

  /** What the HR screens need once: settings, leave types, accounts to pay from, roles for a new login. */
  bootstrap(actor) {
    if (!['hr.employees.view', 'hr.payroll.view', 'hr.advances.view', 'hr.leave.view', 'hr.settings.view'].some((k) => can(actor, k))) {
      throw new AppError('Insufficient permissions', 403, 'FORBIDDEN');
    }
    const firmId = this.#firmId();
    const roles = can(actor, 'core.users.create')
      ? getCoreDatabase().prepare('SELECT id, name, slug FROM roles WHERE firm_id = ? AND is_active = 1 AND slug != ? ORDER BY name')
        .all(firmId, GROUP_OWNER).filter((r) => r.slug !== FIRM_ADMIN || isFirmAdmin(actor.user))
      : [];
    const departments = db().prepare("SELECT DISTINCT department FROM employees WHERE department IS NOT NULL AND department != '' ORDER BY department")
      .all().map((r) => r.department);
    return {
      settings: this.settings(),
      attendance: attendanceService.settings(),
      leaveTypes: this.leaveTypes(),
      accounts: (can(actor, 'hr.payroll.approve') || can(actor, 'hr.advances.create'))
        ? repos.financeAccounts.findAll().map((a) => ({ id: a.id, name: a.name, accountType: a.accountType }))
        : [],
      paymentModes: PAYMENT_MODES,
      checkinMethods: CHECKIN_METHODS.map((value) => ({ value, label: CHECKIN_METHOD_LABELS[value] })),
      roles,
      departments,
    };
  }

  /* ───────────── employees ───────────── */

  listEmployees(query, actor) {
    need(actor, 'hr.employees.view');
    const users = this.#userMap();
    const outstanding = new Map(db().prepare(`
      SELECT user_id, SUM(amount - recovered_amount) AS bal FROM employee_advances WHERE status = 'open' GROUP BY user_id
    `).all().map((r) => [r.user_id, round2(r.bal)]));
    let rows = db().prepare('SELECT * FROM employees ORDER BY code').all().map((r) => ({
      ...mapEmployee(r, users.get(r.user_id) || repos.users.findById(r.user_id)),
      advanceBalance: outstanding.get(r.user_id) || 0,
    }));
    if (query.status === 'active') rows = rows.filter((e) => e.isActive);
    if (query.status === 'inactive') rows = rows.filter((e) => !e.isActive);
    const q = String(query.search || '').trim().toLowerCase();
    if (q) rows = rows.filter((e) => [e.code, e.fullName, e.designation, e.department, e.phone, e.email].some((v) => String(v || '').toLowerCase().includes(q)));
    return rows.sort((a, b) => String(a.fullName || '').localeCompare(String(b.fullName || '')));
  }

  #employeeRow(id) {
    const row = db().prepare('SELECT * FROM employees WHERE id = ?').get(id);
    if (!row) throw new AppError('Employee not found', 404);
    return row;
  }

  getEmployee(id, actor) {
    need(actor, 'hr.employees.view');
    const row = this.#employeeRow(id);
    return mapEmployee(row, repos.users.findById(row.user_id));
  }

  /** Logins of this firm that have no employee profile yet (to link one). */
  linkableUsers(actor) {
    need(actor, 'hr.employees.create');
    const linked = new Set(db().prepare('SELECT user_id FROM employees').all().map((r) => r.user_id));
    return [...this.#userMap().values()].filter((u) => !linked.has(u.id) && !isNoLoginEmail(u.email))
      .map((u) => ({ id: u.id, fullName: u.fullName, email: u.email, phone: u.phone, roleName: u.roleName, isActive: u.isActive }));
  }

  #nextCode() {
    const codes = db().prepare("SELECT code FROM employees WHERE code LIKE 'EMP%'").all().map((r) => Number(String(r.code).slice(3)) || 0);
    return `EMP${String(Math.max(0, ...codes) + 1).padStart(3, '0')}`;
  }

  #profile(data, existing = {}) {
    const out = {};
    const has = (k) => data[k] !== undefined;
    if (has('code')) {
      out.code = text(data.code, 20)?.toUpperCase() || null;
      if (!out.code) throw new AppError('Employee code is required', 400);
    }
    for (const k of ['designation', 'department', 'bankName', 'address', 'notes']) if (has(k)) out[k] = text(data[k], k === 'address' || k === 'notes' ? 400 : 80);
    for (const k of ['joiningDate', 'leavingDate']) {
      if (!has(k)) continue;
      out[k] = data[k] ? String(data[k]) : null;
      if (out[k] && !isDate(out[k])) throw new AppError('Dates must be YYYY-MM-DD', 400);
    }
    const joining = out.joiningDate !== undefined ? out.joiningDate : existing.joining_date;
    const leaving = out.leavingDate !== undefined ? out.leavingDate : existing.leaving_date;
    if (joining && leaving && leaving < joining) throw new AppError('Leaving date cannot be before the joining date', 400);
    if (has('payType')) {
      if (!['monthly', 'daily'].includes(data.payType)) throw new AppError('Pay type is monthly or daily', 400);
      out.payType = data.payType;
    }
    if (has('salary')) out.salary = money(data.salary, 'Salary / rate');
    if (has('overtimeRate')) out.overtimeRate = money(data.overtimeRate, 'Overtime rate');
    if (has('accountNumber')) {
      const n = String(data.accountNumber ?? '').replace(/[\s-]/g, '');
      if (n && !/^[0-9]{6,18}$/.test(n)) throw new AppError('Bank account number should be 6 to 18 digits', 400);
      out.accountNumber = n || null;
    }
    if (has('ifsc')) {
      const ifsc = String(data.ifsc ?? '').replace(/\s/g, '').toUpperCase();
      if (ifsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) throw new AppError('IFSC should be 11 characters like SBIN0001234', 400);
      out.ifsc = ifsc || null;
    }
    if (has('upiId')) {
      const upi = String(data.upiId ?? '').trim();
      if (upi && !/^[a-zA-Z0-9._-]{2,256}@[a-zA-Z][a-zA-Z0-9.-]{1,64}$/.test(upi)) throw new AppError('UPI ID should look like name@bank', 400);
      out.upiId = upi || null;
    }
    if (has('phone')) {
      const phone = String(data.phone ?? '').replace(/[^\d+]/g, '');
      if (phone && !/^\+?\d{10,13}$/.test(phone)) throw new AppError('Phone should be 10 digits', 400);
      out.phone = phone || null;
    }
    if (has('isActive')) out.isActive = Boolean(data.isActive);
    if (has('checkinMethod')) {
      if (!CHECKIN_METHODS.includes(data.checkinMethod)) throw new AppError('Choose how this employee checks in', 400);
      out.checkinMethod = data.checkinMethod;
    }
    if (has('machineUserId')) {
      const id = String(data.machineUserId ?? '').trim();
      if (id && !/^[0-9A-Za-z]{1,20}$/.test(id)) throw new AppError('Machine user ID is the number given to this person on the fingerprint machine', 400);
      out.machineUserId = id || null;
    }
    const method = out.checkinMethod ?? existing.checkin_method;
    const machineId = out.machineUserId !== undefined ? out.machineUserId : existing.machine_user_id;
    if (method === 'machine' && !machineId) throw new AppError('Enter the machine user ID for "Attendance machine only"', 400);
    return out;
  }

  /**
   * New employee: link an existing login (userId) or create the login here
   * (login: { email, password, roleId }, needs User Management create rights).
   */
  createEmployee(data, actor, req) {
    need(actor, 'hr.employees.create');
    const firmId = this.#firmId();
    // Check the profile before any login is created, so a rejected form leaves no stray login behind.
    const p = this.#profile({ code: data.code || this.#nextCode(), payType: 'monthly', ...data });
    if (db().prepare('SELECT 1 FROM employees WHERE code = ?').get(p.code)) throw new AppError(`Employee code ${p.code} is already used`, 409);
    this.#checkMachineId(p.machineUserId);
    let userId = data.userId;
    if (!userId && data.noLogin) {
      userId = this.#createNoLoginUser(data, firmId, actor);
    } else if (!userId && data.login) {
      const login = data.login;
      const user = userService.create({
        email: login.email, password: login.password, roleId: login.roleId,
        fullName: data.fullName, phone: data.phone,
      }, actor, req);
      userId = user.id;
    }
    if (!userId) throw new AppError('Choose a login to link, or create one', 400);
    const user = repos.users.findById(userId);
    if (!user || user.firmId !== firmId) throw new AppError('That login is not a user of this firm', 400);
    if (db().prepare('SELECT 1 FROM employees WHERE user_id = ?').get(userId)) throw new AppError('This login already has an employee profile', 409);

    if (p.phone === undefined && user.phone) p.phone = user.phone;
    const id = generateId();
    const now = nowIso();
    db().prepare(`INSERT INTO employees (id, user_id, code, designation, department, joining_date, leaving_date, pay_type, salary, overtime_rate,
        bank_name, account_number, ifsc, upi_id, phone, address, notes, is_active, checkin_method, machine_user_id, created_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, userId, p.code, p.designation ?? null, p.department ?? null, p.joiningDate ?? null, p.leavingDate ?? null, p.payType,
        p.salary ?? 0, p.overtimeRate ?? 0, p.bankName ?? null, p.accountNumber ?? null, p.ifsc ?? null, p.upiId ?? null,
        p.phone ?? null, p.address ?? null, p.notes ?? null, p.isActive === false ? 0 : 1, p.checkinMethod ?? 'app', p.machineUserId ?? null,
        actor.user.id, now, now);
    if (p.machineUserId) attendanceDeviceService.claimPunches(p.machineUserId, userId);
    const created = this.getEmployee(id, actor);
    audit(actor, req, 'create', 'employee', id, created);
    return created;
  }

  /** The Staff (App only) role of this firm (built in; created here if the firm predates it). */
  #staffAppRole(firmId, actor) {
    const core = getCoreDatabase();
    ensureFirmRoles(core, firmId, actor.user.id);
    const role = core.prepare('SELECT id FROM roles WHERE firm_id = ? AND slug = ? AND is_active = 1').get(firmId, STAFF_APP);
    if (!role) throw new AppError('The "Staff (App only)" role is switched off for this firm', 400);
    return role;
  }

  /** A user record for an employee who never signs in: placeholder login ID, unknown password. */
  #createNoLoginUser(data, firmId, actor) {
    const fullName = text(data.fullName, 120);
    if (!fullName) throw new AppError('Full name is required', 400);
    const role = this.#staffAppRole(firmId, actor);
    const user = repos.users.create({
      email: `${crypto.randomUUID()}@${NO_LOGIN_DOMAIN}`,
      passwordHash: bcrypt.hashSync(crypto.randomBytes(32).toString('hex'), 10),
      fullName: fullName.toUpperCase(),
      phone: data.phone || null,
      roleId: role.id,
      firmId,
      createdBy: actor.user.id,
    });
    return user.id;
  }

  /**
   * Give an employee who had no login a SACONE Staff app login (role Staff (App only)):
   * a login ID (email) and password. Anyone who may add employees may do this, since the role
   * reaches nothing but the employee's own records.
   */
  giveAppLogin(id, data, actor, req) {
    need(actor, 'hr.employees.create');
    const firmId = this.#firmId();
    const row = this.#employeeRow(id);
    const user = repos.users.findById(row.user_id);
    if (!user || !isNoLoginEmail(user.email)) throw new AppError('This employee already has a login; change it in Users', 409);
    const email = String(data.email || '').trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || isNoLoginEmail(email)) throw new AppError('Enter a login ID like ramesh@sarthi.staff', 400);
    if (String(data.password || '').length < 8) throw new AppError('Password must be at least 8 characters', 400);
    if (repos.users.emailExists(email, user.id)) throw new AppError('That login ID is already used', 409);
    const role = this.#staffAppRole(firmId, actor);
    repos.users.update(user.id, { email, roleId: role.id, passwordHash: bcrypt.hashSync(String(data.password), 10) });
    const updated = this.getEmployee(id, actor);
    audit(actor, req, 'update', 'employee', id, { appLogin: email }, { appLogin: null });
    return updated;
  }

  updateEmployee(id, data, actor, req) {
    need(actor, 'hr.employees.edit');
    const existing = this.#employeeRow(id);
    // A no-login employee's name lives only here (they are not listed in Users).
    if (data.fullName !== undefined) {
      const user = repos.users.findById(existing.user_id);
      const fullName = text(data.fullName, 120);
      if (user && isNoLoginEmail(user.email) && fullName && fullName.toUpperCase() !== user.fullName) {
        repos.users.update(user.id, { fullName: fullName.toUpperCase() });
      }
    }
    const p = this.#profile(data, existing);
    if (p.code && p.code !== existing.code && db().prepare('SELECT 1 FROM employees WHERE code = ? AND id != ?').get(p.code, id)) {
      throw new AppError(`Employee code ${p.code} is already used`, 409);
    }
    if (p.machineUserId !== undefined && p.machineUserId !== existing.machine_user_id) this.#checkMachineId(p.machineUserId, id);
    const cols = {
      code: 'code', designation: 'designation', department: 'department', joiningDate: 'joining_date', leavingDate: 'leaving_date',
      payType: 'pay_type', salary: 'salary', overtimeRate: 'overtime_rate', bankName: 'bank_name', accountNumber: 'account_number',
      ifsc: 'ifsc', upiId: 'upi_id', phone: 'phone', address: 'address', notes: 'notes', isActive: 'is_active',
      checkinMethod: 'checkin_method', machineUserId: 'machine_user_id',
    };
    const keys = Object.keys(p);
    if (keys.length) {
      db().prepare(`UPDATE employees SET ${keys.map((k) => `${cols[k]} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
        .run(...keys.map((k) => (k === 'isActive' ? (p[k] ? 1 : 0) : p[k])), nowIso(), id);
    }
    if (p.machineUserId && p.machineUserId !== existing.machine_user_id) attendanceDeviceService.claimPunches(p.machineUserId, existing.user_id);
    const updated = this.getEmployee(id, actor);
    audit(actor, req, 'update', 'employee', id, updated, mapEmployee(existing));
    return updated;
  }

  #checkMachineId(machineUserId, exceptId = '') {
    if (!machineUserId) return;
    const other = db().prepare('SELECT code FROM employees WHERE machine_user_id = ? AND id != ?').get(machineUserId, exceptId);
    if (other) throw new AppError(`Machine user ID ${machineUserId} is already given to ${other.code}`, 409);
  }

  #employeeOfUser(userId) {
    return db().prepare('SELECT * FROM employees WHERE user_id = ?').get(userId);
  }

  /* ───────────── leave ───────────── */

  leaveTypes({ all = false } = {}) {
    return db().prepare(`SELECT * FROM leave_types ${all ? '' : 'WHERE is_active = 1'} ORDER BY sort_order, name`).all().map(mapLeaveType);
  }

  listLeaveTypes(actor) {
    if (!can(actor, 'hr.settings.view') && !can(actor, 'hr.leave.view')) need(actor, 'hr.self.view');
    return this.leaveTypes({ all: can(actor, 'hr.settings.view') });
  }

  saveLeaveType(data, actor, req) {
    need(actor, 'hr.settings.edit');
    const name = text(data.name, 60);
    const code = text(data.code, 10)?.toUpperCase();
    if (!name || !code) throw new AppError('Leave type needs a code and a name', 400);
    const now = nowIso();
    if (data.id) {
      if (!db().prepare('SELECT 1 FROM leave_types WHERE id = ?').get(data.id)) throw new AppError('Leave type not found', 404);
      if (db().prepare('SELECT 1 FROM leave_types WHERE code = ? AND id != ?').get(code, data.id)) throw new AppError('That code is already used', 409);
      db().prepare('UPDATE leave_types SET code = ?, name = ?, is_paid = ?, is_active = ?, sort_order = ?, updated_at = ? WHERE id = ?')
        .run(code, name, data.isPaid ? 1 : 0, data.isActive === false ? 0 : 1, Number(data.sortOrder) || 0, now, data.id);
    } else {
      if (db().prepare('SELECT 1 FROM leave_types WHERE code = ?').get(code)) throw new AppError('That code is already used', 409);
      data.id = generateId();
      db().prepare('INSERT INTO leave_types (id, code, name, is_paid, is_active, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?, ?)')
        .run(data.id, code, name, data.isPaid ? 1 : 0, Number(data.sortOrder) || 99, now, now);
    }
    audit(actor, req, 'update', 'leave_type', data.id, { code, name, isPaid: Boolean(data.isPaid) });
    return this.leaveTypes({ all: true });
  }

  #leaveRows(where, params) {
    return db().prepare(`
      SELECT l.*, t.name AS leave_type_name, t.code AS leave_type_code
      FROM leave_requests l JOIN leave_types t ON t.id = l.leave_type_id
      ${where} ORDER BY l.from_date DESC, l.created_at DESC
    `).all(...params);
  }

  /** Working days in a range: weekly offs are not counted (and not marked as leave). */
  #leaveDates(from, to) {
    const { weekOff } = attendanceService.settings();
    const dates = [];
    for (let d = from; d <= to; d = addDays(d, 1)) if (!weekOff.includes(weekdayOf(d))) dates.push(d);
    return dates;
  }

  listLeave(query, actor) {
    need(actor, 'hr.leave.view');
    const where = [];
    const params = [];
    if (query.status) { where.push('l.status = ?'); params.push(query.status); }
    if (isMonth(query.month)) { where.push('l.from_date <= ? AND l.to_date >= ?'); params.push(`${query.month}-31`, `${query.month}-01`); }
    if (query.userId) { where.push('l.user_id = ?'); params.push(query.userId); }
    const names = this.#names();
    return this.#leaveRows(where.length ? `WHERE ${where.join(' AND ')}` : '', params).map((r) => mapLeave(r, names));
  }

  /** Apply for leave (self-service: always for the signed-in user). */
  applyLeave(data, actor, req) {
    need(actor, 'hr.self.create');
    const userId = actor.user.id;
    const from = String(data.fromDate || '');
    const to = String(data.toDate || data.fromDate || '');
    if (!isDate(from) || !isDate(to)) throw new AppError('Choose the leave dates', 400);
    if (to < from) throw new AppError('The last day cannot be before the first day', 400);
    if (to > addDays(from, 92)) throw new AppError('Apply for at most three months at a time', 400);
    if (from < addDays(istDate(), -60)) throw new AppError('Leave can be applied up to 60 days back', 400);
    const type = db().prepare('SELECT * FROM leave_types WHERE id = ? AND is_active = 1').get(data.leaveTypeId);
    if (!type) throw new AppError('Choose a leave type', 400);
    const days = this.#leaveDates(from, to).length;
    if (!days) throw new AppError('Those dates are all weekly offs', 400);
    const clash = db().prepare(`SELECT from_date, to_date FROM leave_requests WHERE user_id = ? AND status IN ('pending', 'approved')
      AND from_date <= ? AND to_date >= ?`).get(userId, to, from);
    if (clash) throw new AppError(`You already have leave from ${clash.from_date} to ${clash.to_date}`, 409, 'LEAVE_OVERLAP');
    const id = generateId();
    const now = nowIso();
    db().prepare(`INSERT INTO leave_requests (id, user_id, leave_type_id, from_date, to_date, days, is_paid, reason, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`)
      .run(id, userId, type.id, from, to, days, type.is_paid, text(data.reason, 300), now, now);
    audit(actor, req, 'create', 'leave_request', id, { from, to, days, type: type.code });
    return mapLeave(this.#leaveRows('WHERE l.id = ?', [id])[0], this.#names());
  }

  /** The applicant withdraws a request that is still pending. */
  cancelMyLeave(id, actor, req) {
    need(actor, 'hr.self.create');
    const row = db().prepare('SELECT * FROM leave_requests WHERE id = ? AND user_id = ?').get(id, actor.user.id);
    if (!row) throw new AppError('Leave request not found', 404);
    if (row.status !== 'pending') throw new AppError('Only a pending request can be withdrawn; ask your manager to cancel approved leave', 400);
    db().prepare("UPDATE leave_requests SET status = 'cancelled', updated_at = ? WHERE id = ?").run(nowIso(), id);
    audit(actor, req, 'cancel', 'leave_request', id, { status: 'cancelled' });
    return mapLeave(this.#leaveRows('WHERE l.id = ?', [id])[0], this.#names());
  }

  /**
   * Manager: approve / reject a pending request, or cancel an approved one.
   * Approving marks each working day of the range as leave (paid or unpaid by the leave type) in
   * the attendance register; a day the person checked in on stays a working day.
   */
  decideLeave(id, data, actor, req) {
    need(actor, 'hr.leave.approve');
    const row = db().prepare('SELECT * FROM leave_requests WHERE id = ?').get(id);
    if (!row) throw new AppError('Leave request not found', 404);
    const action = data.action;
    if (!['approve', 'reject', 'cancel'].includes(action)) throw new AppError("Action is approve, reject or cancel", 400);
    if (row.user_id === actor.user.id && !isFirmAdmin(actor.user)) throw new AppError('Someone else has to decide your own leave', 403, 'SELF_APPROVAL');
    if (action === 'cancel' ? row.status !== 'approved' : row.status !== 'pending') {
      throw new AppError(action === 'cancel' ? 'Only approved leave can be cancelled' : 'This request was already decided', 409);
    }
    this.#assertMonthsOpen(row.user_id, row.from_date, row.to_date);
    const now = nowIso();
    const note = text(data.note, 300);
    const tx = db().transaction(() => {
      if (action === 'approve') {
        const existing = db().prepare('SELECT * FROM attendance WHERE user_id = ? AND work_date = ?');
        for (const date of this.#leaveDates(row.from_date, row.to_date)) {
          const rec = existing.get(row.user_id, date);
          if (rec?.check_in) continue; // worked that day
          if (rec) {
            db().prepare(`UPDATE attendance SET status = 'leave', paid_leave = ?, leave_request_id = ?, source = 'leave', check_in = NULL, check_out = NULL,
              minutes = 0, late = 0, marked_by = ?, updated_at = ? WHERE id = ?`).run(row.is_paid, id, actor.user.id, now, rec.id);
          } else {
            db().prepare(`INSERT INTO attendance (id, user_id, work_date, status, source, paid_leave, leave_request_id, marked_by, created_at, updated_at)
              VALUES (?, ?, ?, 'leave', 'leave', ?, ?, ?, ?, ?)`).run(generateId(), row.user_id, date, row.is_paid, id, actor.user.id, now, now);
          }
        }
      } else if (action === 'cancel') {
        db().prepare('DELETE FROM attendance WHERE leave_request_id = ? AND check_in IS NULL').run(id);
      }
      const status = { approve: 'approved', reject: 'rejected', cancel: 'cancelled' }[action];
      db().prepare('UPDATE leave_requests SET status = ?, decided_by = ?, decided_at = ?, decision_note = ?, updated_at = ? WHERE id = ?')
        .run(status, actor.user.id, now, note, now, id);
    });
    tx();
    audit(actor, req, action, 'leave_request', id, { status: action, note });
    return mapLeave(this.#leaveRows('WHERE l.id = ?', [id])[0], this.#names());
  }

  /** Attendance of a month whose payroll is approved or paid is locked for that person. */
  #assertMonthsOpen(userId, from, to) {
    const locked = db().prepare(`
      SELECT r.month FROM payroll_lines l JOIN payroll_runs r ON r.id = l.run_id
      WHERE l.user_id = ? AND r.status IN ('approved', 'paid') AND r.month BETWEEN ? AND ? LIMIT 1
    `).get(userId, from.slice(0, 7), to.slice(0, 7));
    if (locked) throw new AppError(`Payroll for ${locked.month} is already approved; cancel it first to change that month`, 409, 'PAYROLL_LOCKED');
  }

  /* ───────────── advances ───────────── */

  #advanceRows(where, params) {
    return db().prepare(`SELECT * FROM employee_advances ${where} ORDER BY given_date DESC, created_at DESC`).all(...params);
  }

  listAdvances(query, actor) {
    need(actor, 'hr.advances.view');
    const where = [];
    const params = [];
    if (query.status) { where.push('status = ?'); params.push(query.status); }
    if (query.userId) { where.push('user_id = ?'); params.push(query.userId); }
    const names = this.#names();
    return this.#advanceRows(where.length ? `WHERE ${where.join(' AND ')}` : '', params).map((r) => mapAdvance(r, names));
  }

  #nextNumber(table, column, prefix) {
    const rows = db().prepare(`SELECT ${column} AS n FROM ${table} WHERE ${column} LIKE ?`).all(`${prefix}%`);
    const max = Math.max(0, ...rows.map((r) => Number(String(r.n).slice(prefix.length)) || 0));
    return `${prefix}${String(max + 1).padStart(4, '0')}`;
  }

  /** Salary advance paid out now: posted at once to Finance (Employee Advances), recovered from pay. */
  createAdvance(data, actor, req) {
    need(actor, 'hr.advances.create');
    const emp = data.userId ? this.#employeeOfUser(data.userId) : null;
    if (!emp) throw new AppError('Choose an employee', 400);
    if (!emp.is_active) throw new AppError('This employee is not active', 400);
    const amount = money(data.amount, 'Amount');
    if (!amount) throw new AppError('Enter the advance amount', 400);
    const installment = money(data.installment, 'Monthly recovery');
    const givenDate = data.givenDate || istDate();
    if (!isDate(givenDate)) throw new AppError('Date must be YYYY-MM-DD', 400);
    const mode = data.paymentMode || 'cash';
    if (!PAYMENT_MODES.includes(mode)) throw new AppError('Invalid payment mode', 400);
    const account = data.paymentAccountId
      ? repos.financeAccounts.findAll().find((a) => a.id === data.paymentAccountId)
      : repos.financeAccounts.findForMode(mode);
    if (!account) throw new AppError('Choose the account the advance is paid from', 400);

    const id = generateId();
    const number = this.#nextNumber('employee_advances', 'advance_number', 'ADV-');
    const name = repos.users.findById(emp.user_id)?.fullName || emp.code;
    const now = nowIso();
    const tx = db().transaction(() => {
      const txn = repos.financeTransactions.create({
        transactionDate: givenDate, transactionType: 'expense', categoryId: ADVANCE_CATEGORY, amount,
        paymentAccountId: account.id, paymentMode: mode, referenceNumber: number,
        description: `Salary advance — ${name} (${emp.code})`, source: 'manual_expense', status: 'posted',
        createdBy: actor.user.id, notes: 'Recovered from salary. Not a salary expense by itself.',
      });
      repos.financeTransactions.updateStatus(txn.id, { status: 'posted', postedAt: now, approvedBy: actor.user.id, approvedAt: now });
      db().prepare(`INSERT INTO employee_advances (id, advance_number, user_id, given_date, amount, recovered_amount, installment, payment_mode,
          payment_account_id, reason, status, financial_transaction_id, created_by, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?, 'open', ?, ?, ?, ?)`)
        .run(id, number, emp.user_id, givenDate, amount, installment, mode, account.id, text(data.reason, 300), txn.id, actor.user.id, now, now);
    });
    tx();
    const created = mapAdvance(db().prepare('SELECT * FROM employee_advances WHERE id = ?').get(id), this.#names());
    audit(actor, req, 'create', 'employee_advance', id, created);
    return created;
  }

  /** Cancel an advance entered by mistake (nothing recovered yet): its Finance entry is voided. */
  cancelAdvance(id, actor, req) {
    need(actor, 'hr.advances.delete');
    const row = db().prepare('SELECT * FROM employee_advances WHERE id = ?').get(id);
    if (!row) throw new AppError('Advance not found', 404);
    if (row.status === 'cancelled') throw new AppError('Already cancelled', 409);
    if (Number(row.recovered_amount) > 0 || db().prepare('SELECT 1 FROM advance_recoveries WHERE advance_id = ?').get(id)) {
      throw new AppError('Part of this advance was already recovered from pay; it cannot be cancelled', 409);
    }
    const inDraft = db().prepare(`SELECT r.run_number FROM payroll_lines l JOIN payroll_runs r ON r.id = l.run_id
      WHERE l.user_id = ? AND r.status = 'draft' AND l.advance_recovery > 0 LIMIT 1`).get(row.user_id);
    const now = nowIso();
    db().transaction(() => {
      if (row.financial_transaction_id) repos.financeTransactions.updateStatus(row.financial_transaction_id, { status: 'voided', voidedAt: now });
      db().prepare("UPDATE employee_advances SET status = 'cancelled', cancelled_by = ?, cancelled_at = ?, updated_at = ? WHERE id = ?")
        .run(actor.user.id, now, now, id);
    })();
    audit(actor, req, 'cancel', 'employee_advance', id, { status: 'cancelled' });
    const result = mapAdvance(db().prepare('SELECT * FROM employee_advances WHERE id = ?').get(id), this.#names());
    return inDraft ? { ...result, warning: `Recalculate draft payroll ${inDraft.run_number}: it recovers advances from this employee` } : result;
  }

  /** Open advances of a person with what this month's payroll should recover from each. */
  #openAdvances(userId) {
    return db().prepare("SELECT * FROM employee_advances WHERE user_id = ? AND status = 'open' ORDER BY given_date, created_at").all(userId)
      .map((r) => {
        const balance = round2(r.amount - r.recovered_amount);
        const installment = Number(r.installment || 0);
        return { id: r.id, balance, due: installment > 0 ? Math.min(installment, balance) : balance };
      })
      .filter((a) => a.balance > 0);
  }

  /* ───────────── payroll ───────────── */

  listRuns(query, actor) {
    need(actor, 'hr.payroll.view');
    const where = query.status ? 'WHERE r.status = ?' : '';
    return db().prepare(`
      SELECT r.*, (SELECT COUNT(*) FROM payroll_lines l WHERE l.run_id = r.id) AS line_count
      FROM payroll_runs r ${where} ORDER BY r.month DESC, r.created_at DESC
    `).all(...(query.status ? [query.status] : [])).map(mapRun);
  }

  #runRow(id) {
    const row = db().prepare('SELECT * FROM payroll_runs WHERE id = ?').get(id);
    if (!row) throw new AppError('Payroll run not found', 404);
    return row;
  }

  getRun(id, actor) {
    need(actor, 'hr.payroll.view');
    const run = mapRun(this.#runRow(id));
    const lines = db().prepare('SELECT * FROM payroll_lines WHERE run_id = ? ORDER BY employee_name').all(id).map(mapLine);
    const names = this.#names();
    return {
      ...run,
      createdByName: names.get(run.createdBy) || null,
      approvedByName: names.get(run.approvedBy) || null,
      paidByName: names.get(run.paidBy) || null,
      lines,
    };
  }

  /** Employees on the payroll of a month: employed for at least one day of it. */
  #employeesForMonth(month) {
    const days = daysOfMonth(month);
    const first = days[0];
    const last = days[days.length - 1];
    return db().prepare(`
      SELECT * FROM employees
      WHERE (joining_date IS NULL OR joining_date <= ?) AND (leaving_date IS NULL OR leaving_date >= ?)
        AND (is_active = 1 OR (leaving_date IS NOT NULL AND leaving_date >= ?))
      ORDER BY code
    `).all(last, first, first);
  }

  /** Attendance-derived figures of one employee for one month. */
  computeAttendance(emp, month, settings = this.settings()) {
    const { weekOff } = attendanceService.settings();
    const byDate = new Map(attendanceService.monthRecords(emp.user_id, month).map((r) => [r.date, r]));
    const days = daysOfMonth(month);
    const c = { monthDays: days.length, employedDays: 0, present: 0, half: 0, paidLeave: 0, unpaidLeave: 0, absent: 0, holiday: 0, weekOff: 0, notMarked: 0, overtimeMinutes: 0 };
    for (const d of days) {
      if (emp.joining_date && d < emp.joining_date) continue;
      if (emp.leaving_date && d > emp.leaving_date) continue;
      c.employedDays += 1;
      const r = byDate.get(d);
      if (!r) {
        if (weekOff.includes(weekdayOf(d))) c.weekOff += 1;
        else c.notMarked += 1;
        continue;
      }
      if (r.status === 'present') c.present += 1;
      else if (r.status === 'half_day') c.half += 1;
      else if (r.status === 'leave') c[r.paidLeave === false ? 'unpaidLeave' : 'paidLeave'] += 1;
      else if (r.status === 'absent') c.absent += 1;
      else if (r.status === 'holiday') c.holiday += 1;
      else if (r.status === 'week_off') c.weekOff += 1;
      if (['present', 'half_day'].includes(r.status)) c.overtimeMinutes += Math.max(0, (r.minutes || 0) - settings.fullDayHours * 60);
    }
    const weekOffPaid = emp.pay_type === 'monthly' || settings.dailyWeekOffPaid;
    c.paidDays = c.present + c.half * 0.5 + c.paidLeave + c.holiday + (weekOffPaid ? c.weekOff : 0);
    c.overtimeHours = round2(c.overtimeMinutes / 60);
    return c;
  }

  /** Money of a line from its days and the editable figures. */
  #amounts(line) {
    const base = line.pay_type === 'monthly'
      ? (line.paid_days >= line.month_days ? line.rate : round2((line.rate / line.month_days) * line.paid_days))
      : round2(line.rate * line.paid_days);
    const overtimePay = round2(line.overtime_hours * line.overtime_rate);
    const gross = round2(base + overtimePay + line.bonus);
    const net = round2(gross - line.deduction - line.advance_recovery);
    return { base_pay: base, overtime_pay: overtimePay, gross_pay: gross, net_pay: net };
  }

  #buildLine(emp, month, keep = {}) {
    const settings = this.settings();
    const c = this.computeAttendance(emp, month, settings);
    const user = repos.users.findById(emp.user_id);
    const line = {
      pay_type: emp.pay_type, rate: Number(emp.salary || 0), month_days: c.monthDays, paid_days: c.paidDays,
      overtime_hours: c.overtimeHours, overtime_rate: Number(emp.overtime_rate || 0),
      bonus: keep.bonus || 0, deduction: keep.deduction || 0, advance_recovery: 0,
    };
    const gross = this.#amounts(line).gross_pay;
    const due = this.#openAdvances(emp.user_id).reduce((s, a) => s + a.due, 0);
    line.advance_recovery = round2(Math.max(0, Math.min(due, gross - line.deduction)));
    return {
      ...line,
      ...this.#amounts(line),
      user_id: emp.user_id, employee_id: emp.id, employee_code: emp.code, employee_name: user?.fullName || emp.code,
      designation: emp.designation, department: emp.department, employed_days: c.employedDays,
      present_days: c.present, half_days: c.half, paid_leave_days: c.paidLeave, unpaid_leave_days: c.unpaidLeave,
      absent_days: c.absent, holiday_days: c.holiday, week_off_days: c.weekOff, not_marked_days: c.notMarked,
      note: keep.note || null,
    };
  }

  #writeLines(runId, lines) {
    const now = nowIso();
    const cols = ['user_id', 'employee_id', 'employee_code', 'employee_name', 'designation', 'department', 'pay_type', 'rate', 'month_days',
      'employed_days', 'present_days', 'half_days', 'paid_leave_days', 'unpaid_leave_days', 'absent_days', 'holiday_days', 'week_off_days',
      'not_marked_days', 'paid_days', 'base_pay', 'overtime_hours', 'overtime_rate', 'overtime_pay', 'bonus', 'deduction', 'advance_recovery',
      'gross_pay', 'net_pay', 'note'];
    const insert = db().prepare(`INSERT INTO payroll_lines (id, run_id, ${cols.join(', ')}, created_at, updated_at)
      VALUES (?, ?, ${cols.map(() => '?').join(', ')}, ?, ?)`);
    for (const l of lines) insert.run(generateId(), runId, ...cols.map((c) => l[c] ?? null), now, now);
    this.#refreshTotals(runId);
  }

  #refreshTotals(runId) {
    const t = db().prepare(`SELECT COALESCE(SUM(gross_pay), 0) AS g, COALESCE(SUM(deduction + advance_recovery), 0) AS d, COALESCE(SUM(net_pay), 0) AS n
      FROM payroll_lines WHERE run_id = ?`).get(runId);
    db().prepare('UPDATE payroll_runs SET total_gross = ?, total_deductions = ?, total_net = ?, updated_at = ? WHERE id = ?')
      .run(round2(t.g), round2(t.d), round2(t.n), nowIso(), runId);
  }

  /** Prepare a month's payroll (draft) from the attendance register. One live run per month. */
  createRun(data, actor, req) {
    need(actor, 'hr.payroll.create');
    const month = data.month;
    if (!isMonth(month)) throw new AppError('Choose the month', 400);
    if (month > monthOfToday()) throw new AppError('Payroll cannot be run for a future month', 400);
    const live = db().prepare("SELECT run_number FROM payroll_runs WHERE month = ? AND status != 'cancelled'").get(month);
    if (live) throw new AppError(`Payroll ${live.run_number} already exists for ${month}`, 409, 'PAYROLL_EXISTS');
    const employees = this.#employeesForMonth(month);
    if (!employees.length) throw new AppError('No employees were on the rolls in that month. Add employees first.', 400);
    const id = generateId();
    const now = nowIso();
    db().transaction(() => {
      db().prepare(`INSERT INTO payroll_runs (id, run_number, month, status, notes, created_by, created_at, updated_at)
        VALUES (?, ?, ?, 'draft', ?, ?, ?, ?)`).run(id, this.#nextNumber('payroll_runs', 'run_number', `PAY-${month}-`), month, text(data.notes, 300), actor.user.id, now, now);
      this.#writeLines(id, employees.map((e) => this.#buildLine(e, month)));
    })();
    audit(actor, req, 'create', 'payroll_run', id, { month, employees: employees.length });
    return this.getRun(id, actor);
  }

  #draft(id) {
    const run = this.#runRow(id);
    if (run.status !== 'draft') throw new AppError('This payroll is locked (approved); cancel it to change it', 409, 'PAYROLL_LOCKED');
    return run;
  }

  /** Re-read attendance, employees and advances into a draft; bonus, deductions and notes are kept. */
  recalculateRun(id, actor, req) {
    need(actor, 'hr.payroll.create');
    const run = this.#draft(id);
    const kept = new Map(db().prepare('SELECT user_id, bonus, deduction, note FROM payroll_lines WHERE run_id = ?').all(id).map((r) => [r.user_id, r]));
    const employees = this.#employeesForMonth(run.month);
    db().transaction(() => {
      db().prepare('DELETE FROM payroll_lines WHERE run_id = ?').run(id);
      this.#writeLines(id, employees.map((e) => this.#buildLine(e, run.month, kept.get(e.user_id))));
    })();
    audit(actor, req, 'recalculate', 'payroll_run', id, { employees: employees.length });
    return this.getRun(id, actor);
  }

  /** Edit a draft line: bonus, deduction, advance recovery, overtime hours, note. */
  updateLine(runId, lineId, data, actor, req) {
    need(actor, 'hr.payroll.create');
    this.#draft(runId);
    const row = db().prepare('SELECT * FROM payroll_lines WHERE id = ? AND run_id = ?').get(lineId, runId);
    if (!row) throw new AppError('Payroll line not found', 404);
    const line = { ...row };
    if (data.bonus !== undefined) line.bonus = money(data.bonus, 'Bonus');
    if (data.deduction !== undefined) line.deduction = money(data.deduction, 'Deduction');
    if (data.overtimeHours !== undefined) line.overtime_hours = money(data.overtimeHours, 'Overtime hours');
    if (data.note !== undefined) line.note = text(data.note, 200);
    if (data.advanceRecovery !== undefined) {
      line.advance_recovery = money(data.advanceRecovery, 'Advance recovery');
      const balance = round2(this.#openAdvances(row.user_id).reduce((s, a) => s + a.balance, 0));
      if (line.advance_recovery > balance) throw new AppError(`Only ₹${balance} of advances is outstanding`, 400);
    }
    const amounts = this.#amounts(line);
    if (amounts.net_pay < 0) throw new AppError('Deductions and advance recovery cannot be more than the gross pay', 400);
    db().prepare(`UPDATE payroll_lines SET bonus = ?, deduction = ?, overtime_hours = ?, advance_recovery = ?, note = ?, base_pay = ?, overtime_pay = ?,
      gross_pay = ?, net_pay = ?, updated_at = ? WHERE id = ?`)
      .run(line.bonus, line.deduction, line.overtime_hours, line.advance_recovery, line.note, amounts.base_pay, amounts.overtime_pay,
        amounts.gross_pay, amounts.net_pay, nowIso(), lineId);
    this.#refreshTotals(runId);
    audit(actor, req, 'update', 'payroll_line', lineId, { bonus: line.bonus, deduction: line.deduction, advanceRecovery: line.advance_recovery, overtimeHours: line.overtime_hours },
      { bonus: row.bonus, deduction: row.deduction, advanceRecovery: row.advance_recovery, overtimeHours: row.overtime_hours });
    return this.getRun(runId, actor);
  }

  /** Lock the run: no more edits; each line's advance recovery is taken from the oldest open advances. */
  approveRun(id, actor, req) {
    need(actor, 'hr.payroll.approve');
    const run = this.#draft(id);
    if (run.created_by === actor.user.id && !isFirmAdmin(actor.user) && !actor.permissions.includes('*')) {
      throw new AppError('Someone else has to approve the payroll you prepared', 403, 'SELF_APPROVAL');
    }
    const lines = db().prepare('SELECT * FROM payroll_lines WHERE run_id = ?').all(id);
    if (!lines.length) throw new AppError('This payroll has no employees', 400);
    const now = nowIso();
    db().transaction(() => {
      for (const line of lines) {
        let left = round2(line.advance_recovery);
        if (left <= 0) continue;
        const open = this.#openAdvances(line.user_id);
        const balance = round2(open.reduce((s, a) => s + a.balance, 0));
        if (left > balance + 0.001) throw new AppError(`${line.employee_name}: recovery ₹${left} is more than the ₹${balance} outstanding. Recalculate the payroll.`, 409);
        for (const adv of open) {
          if (left <= 0) break;
          const take = round2(Math.min(left, adv.balance));
          db().prepare('INSERT INTO advance_recoveries (id, advance_id, payroll_line_id, amount, created_at) VALUES (?, ?, ?, ?, ?)')
            .run(generateId(), adv.id, line.id, take, now);
          db().prepare(`UPDATE employee_advances SET recovered_amount = ROUND(recovered_amount + ?, 2),
            status = CASE WHEN ROUND(amount - recovered_amount - ?, 2) <= 0 THEN 'closed' ELSE status END, updated_at = ? WHERE id = ?`)
            .run(take, take, now, adv.id);
          left = round2(left - take);
        }
      }
      db().prepare("UPDATE payroll_runs SET status = 'approved', approved_by = ?, approved_at = ?, updated_at = ? WHERE id = ?").run(actor.user.id, now, now, id);
    })();
    audit(actor, req, 'approve', 'payroll_run', id, { status: 'approved' });
    return this.getRun(id, actor);
  }

  /** Mark an approved run paid: one Salary/Wages expense for the total net pay is posted to Finance. */
  payRun(id, data, actor, req) {
    need(actor, 'hr.payroll.approve');
    const run = this.#runRow(id);
    if (run.status !== 'approved') throw new AppError(run.status === 'paid' ? 'Already paid' : 'Approve the payroll before paying it', 409);
    const mode = data.paymentMode || 'bank';
    if (!PAYMENT_MODES.includes(mode)) throw new AppError('Invalid payment mode', 400);
    const date = data.paymentDate || istDate();
    if (!isDate(date)) throw new AppError('Payment date must be YYYY-MM-DD', 400);
    const account = data.paymentAccountId
      ? repos.financeAccounts.findAll().find((a) => a.id === data.paymentAccountId)
      : repos.financeAccounts.findForMode(mode);
    if (!account) throw new AppError('Choose the account the wages are paid from', 400);
    const now = nowIso();
    const count = db().prepare('SELECT COUNT(*) AS c FROM payroll_lines WHERE run_id = ?').get(id).c;
    let txnId = null;
    db().transaction(() => {
      if (run.total_net > 0) {
        const txn = repos.financeTransactions.create({
          transactionDate: date, transactionType: 'expense', categoryId: SALARY_CATEGORY, amount: run.total_net,
          paymentAccountId: account.id, paymentMode: mode, referenceNumber: run.run_number,
          description: `Salaries & wages — ${run.month} (${count} employee${count === 1 ? '' : 's'})`, source: 'manual_expense', status: 'posted',
          createdBy: actor.user.id, notes: `Payroll ${run.run_number}: gross ₹${run.total_gross}, deductions & advance recovery ₹${run.total_deductions}`,
        });
        repos.financeTransactions.updateStatus(txn.id, { status: 'posted', postedAt: now, approvedBy: actor.user.id, approvedAt: now });
        txnId = txn.id;
      }
      db().prepare(`UPDATE payroll_runs SET status = 'paid', paid_by = ?, paid_at = ?, payment_date = ?, payment_mode = ?, payment_account_id = ?,
        financial_transaction_id = ?, updated_at = ? WHERE id = ?`).run(actor.user.id, now, date, mode, account.id, txnId, now, id);
    })();
    audit(actor, req, 'pay', 'payroll_run', id, { status: 'paid', financialTransactionId: txnId, amount: run.total_net });
    return this.getRun(id, actor);
  }

  /** Cancel a draft, or an approved run not yet paid (its advance recoveries are undone). */
  cancelRun(id, actor, req) {
    const run = this.#runRow(id);
    need(actor, run.status === 'draft' ? 'hr.payroll.create' : 'hr.payroll.approve');
    if (!['draft', 'approved'].includes(run.status)) throw new AppError(run.status === 'paid' ? 'A paid payroll cannot be cancelled' : 'Already cancelled', 409);
    const now = nowIso();
    db().transaction(() => {
      const recoveries = db().prepare(`SELECT ar.* FROM advance_recoveries ar JOIN payroll_lines l ON l.id = ar.payroll_line_id WHERE l.run_id = ?`).all(id);
      for (const r of recoveries) {
        db().prepare("UPDATE employee_advances SET recovered_amount = ROUND(recovered_amount - ?, 2), status = 'open', updated_at = ? WHERE id = ?").run(r.amount, now, r.advance_id);
        db().prepare('DELETE FROM advance_recoveries WHERE id = ?').run(r.id);
      }
      db().prepare("UPDATE payroll_runs SET status = 'cancelled', cancelled_by = ?, cancelled_at = ?, updated_at = ? WHERE id = ?").run(actor.user.id, now, now, id);
    })();
    audit(actor, req, 'cancel', 'payroll_run', id, { status: 'cancelled', was: run.status });
    return this.getRun(id, actor);
  }

  /* ───────────── payslips ───────────── */

  #payslipRow(lineId) {
    return db().prepare(`
      SELECT l.*, r.month, r.run_number, r.status AS run_status, r.payment_date
      FROM payroll_lines l JOIN payroll_runs r ON r.id = l.run_id WHERE l.id = ?
    `).get(lineId);
  }

  #payslipDocument(row) {
    const emp = db().prepare('SELECT * FROM employees WHERE id = ?').get(row.employee_id);
    return payslipHtml({ line: mapLine(row), company: repos.company.get(), employee: mapEmployee(emp) });
  }

  /** Manager: any line's payslip (HTML), draft lines included as a preview. */
  payslipHtml(runId, lineId, actor) {
    need(actor, 'hr.payroll.view');
    const row = this.#payslipRow(lineId);
    if (!row || row.run_id !== runId) throw new AppError('Payslip not found', 404);
    return this.#payslipDocument(row);
  }

  /* ───────────── My Work (self-service: only the signed-in user's own rows) ───────────── */

  myProfile(actor) {
    need(actor, 'hr.self.view');
    const row = this.#employeeOfUser(actor.user.id);
    const user = repos.users.findById(actor.user.id);
    const employee = row ? mapEmployee(row, user) : null;
    if (employee) {
      // own bank number is shown masked; HR sees it in full
      employee.accountNumber = employee.accountNumber ? `••••${employee.accountNumber.slice(-4)}` : null;
      delete employee.notes;
    }
    const openAdvances = this.#openAdvances(actor.user.id);
    return {
      user: { id: actor.user.id, fullName: user?.fullName || actor.user.fullName, email: user?.email || actor.user.email, roleName: user?.roleName || actor.user.roleName },
      firm: actor.firm || null,
      employee,
      advanceBalance: round2(openAdvances.reduce((s, a) => s + a.balance, 0)),
      pendingLeave: db().prepare("SELECT COUNT(*) AS c FROM leave_requests WHERE user_id = ? AND status = 'pending'").get(actor.user.id).c,
      attendanceSettings: attendanceService.settings(),
    };
  }

  myLeave(actor) {
    need(actor, 'hr.self.view');
    const names = this.#names();
    return {
      leaveTypes: this.leaveTypes(),
      requests: this.#leaveRows('WHERE l.user_id = ?', [actor.user.id]).map((r) => mapLeave(r, names)),
    };
  }

  myAdvances(actor) {
    need(actor, 'hr.self.view');
    const rows = this.#advanceRows("WHERE user_id = ? AND status != 'cancelled'", [actor.user.id]).map((r) => mapAdvance(r));
    const recoveries = db().prepare(`
      SELECT ar.advance_id, ar.amount, r.month, r.run_number FROM advance_recoveries ar
      JOIN payroll_lines l ON l.id = ar.payroll_line_id JOIN payroll_runs r ON r.id = l.run_id
      JOIN employee_advances a ON a.id = ar.advance_id
      WHERE a.user_id = ? AND l.user_id = ? ORDER BY r.month
    `).all(actor.user.id, actor.user.id);
    return {
      balance: round2(rows.filter((a) => a.status === 'open').reduce((s, a) => s + a.balance, 0)),
      advances: rows.map((a) => ({ ...a, recoveries: recoveries.filter((r) => r.advance_id === a.id).map((r) => ({ amount: r.amount, month: r.month, runNumber: r.run_number })) })),
    };
  }

  /** My payslips: only from approved or paid payroll (drafts are not final). */
  myPayslips(actor) {
    need(actor, 'hr.self.view');
    return db().prepare(`
      SELECT l.*, r.month, r.run_number, r.status AS run_status, r.payment_date
      FROM payroll_lines l JOIN payroll_runs r ON r.id = l.run_id
      WHERE l.user_id = ? AND r.status IN ('approved', 'paid') ORDER BY r.month DESC
    `).all(actor.user.id).map(mapLine);
  }

  #myPayslipRow(lineId, actor) {
    need(actor, 'hr.self.view');
    const row = this.#payslipRow(lineId);
    // someone else's payslip answers exactly like one that does not exist
    if (!row || row.user_id !== actor.user.id || !['approved', 'paid'].includes(row.run_status)) throw new AppError('Payslip not found', 404);
    return row;
  }

  myPayslip(lineId, actor) {
    return mapLine(this.#myPayslipRow(lineId, actor));
  }

  myPayslipHtml(lineId, actor) {
    return this.#payslipDocument(this.#myPayslipRow(lineId, actor));
  }

  /** My attendance for a month, as on the Attendance page, plus my leave days. */
  /** The live check-in code, for managers / admins to read out (changes every 2 minutes). */
  checkinCode(actor) {
    need(actor, 'attendance.register.edit');
    const usedBy = db().prepare("SELECT COUNT(*) AS n FROM employees WHERE is_active = 1 AND checkin_method IN ('code', 'biometric_code')").get().n;
    return { ...currentCheckinCode(), employees: usedBy };
  }

  myAttendance(query, actor) {
    return attendanceService.me(query, actor);
  }

  myPunch(action, data, actor) {
    need(actor, 'attendance.self.create');
    const proof = { biometric: data.biometric === true, code: data.code };
    return attendanceService.punch(actor.user.id, action, data.source === 'erp' ? 'erp' : 'app', data.location || null, proof);
  }
}

export const hrService = new HrService();
