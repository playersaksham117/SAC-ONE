-- Employees, leave and payroll (wages + advances; no PF / ESI / TDS).
-- An employee is an HR profile of one ERP login (users.id): attendance, leave, advances and
-- payslips all hang off that user id, so staff see their own data by signing in.
-- (The earlier HR & Wages tables were dropped in 023; these are new and use the `attendance` table of 039.)

CREATE TABLE IF NOT EXISTS employees (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL UNIQUE,
  code TEXT NOT NULL UNIQUE,
  designation TEXT,
  department TEXT,
  joining_date TEXT,
  leaving_date TEXT,
  pay_type TEXT NOT NULL DEFAULT 'monthly' CHECK (pay_type IN ('monthly', 'daily')),
  salary REAL NOT NULL DEFAULT 0 CHECK (salary >= 0),
  overtime_rate REAL NOT NULL DEFAULT 0 CHECK (overtime_rate >= 0),
  bank_name TEXT,
  account_number TEXT,
  ifsc TEXT,
  upi_id TEXT,
  phone TEXT,
  address TEXT,
  notes TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_employees_active ON employees(is_active);

CREATE TABLE IF NOT EXISTS leave_types (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  is_paid INTEGER NOT NULL DEFAULT 1,
  is_active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
INSERT OR IGNORE INTO leave_types (id, code, name, is_paid, is_active, sort_order, created_at, updated_at) VALUES
  ('leave-cl', 'CL', 'Casual leave', 1, 1, 1, datetime('now'), datetime('now')),
  ('leave-sl', 'SL', 'Sick leave', 1, 1, 2, datetime('now'), datetime('now')),
  ('leave-el', 'EL', 'Earned leave', 1, 1, 3, datetime('now'), datetime('now')),
  ('leave-lwp', 'LWP', 'Leave without pay', 0, 1, 4, datetime('now'), datetime('now'));

CREATE TABLE IF NOT EXISTS leave_requests (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  leave_type_id TEXT NOT NULL REFERENCES leave_types(id),
  from_date TEXT NOT NULL,
  to_date TEXT NOT NULL,
  days REAL NOT NULL DEFAULT 0,
  is_paid INTEGER NOT NULL DEFAULT 1,
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  decided_by TEXT,
  decided_at TEXT,
  decision_note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (to_date >= from_date)
);
CREATE INDEX IF NOT EXISTS idx_leave_requests_user ON leave_requests(user_id, from_date);
CREATE INDEX IF NOT EXISTS idx_leave_requests_status ON leave_requests(status, from_date);

-- Attendance: paid / unpaid leave, the leave request a day came from, the phone app as a source,
-- and the optional GPS position of a check-in / check-out. SQLite cannot widen a CHECK in place,
-- so the table is rebuilt with every existing row kept.
CREATE TABLE attendance_new (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  work_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'present'
    CHECK (status IN ('present', 'half_day', 'absent', 'leave', 'holiday', 'week_off')),
  check_in TEXT,
  check_out TEXT,
  minutes INTEGER NOT NULL DEFAULT 0,
  late INTEGER NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'erp' CHECK (source IN ('erp', 'pos', 'admin', 'app', 'leave')),
  note TEXT,
  marked_by TEXT,
  paid_leave INTEGER NOT NULL DEFAULT 1,
  leave_request_id TEXT,
  in_lat REAL,
  in_lng REAL,
  in_accuracy REAL,
  out_lat REAL,
  out_lng REAL,
  out_accuracy REAL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (user_id, work_date)
);
INSERT INTO attendance_new (id, user_id, work_date, status, check_in, check_out, minutes, late, source, note, marked_by, created_at, updated_at)
  SELECT id, user_id, work_date, status, check_in, check_out, minutes, late, source, note, marked_by, created_at, updated_at FROM attendance;
DROP TABLE attendance;
ALTER TABLE attendance_new RENAME TO attendance;
CREATE INDEX IF NOT EXISTS idx_attendance_date ON attendance(work_date);
CREATE INDEX IF NOT EXISTS idx_attendance_leave ON attendance(leave_request_id);

CREATE TABLE IF NOT EXISTS employee_advances (
  id TEXT PRIMARY KEY,
  advance_number TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL,
  given_date TEXT NOT NULL,
  amount REAL NOT NULL CHECK (amount > 0),
  recovered_amount REAL NOT NULL DEFAULT 0,
  -- recovered from each month's pay; 0 = the whole balance from the next payroll
  installment REAL NOT NULL DEFAULT 0,
  payment_mode TEXT NOT NULL DEFAULT 'cash',
  payment_account_id TEXT,
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed', 'cancelled')),
  financial_transaction_id TEXT,
  created_by TEXT,
  cancelled_by TEXT,
  cancelled_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_employee_advances_user ON employee_advances(user_id, status);

CREATE TABLE IF NOT EXISTS payroll_runs (
  id TEXT PRIMARY KEY,
  run_number TEXT NOT NULL UNIQUE,
  month TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'paid', 'cancelled')),
  total_gross REAL NOT NULL DEFAULT 0,
  total_deductions REAL NOT NULL DEFAULT 0,
  total_net REAL NOT NULL DEFAULT 0,
  notes TEXT,
  created_by TEXT,
  approved_by TEXT,
  approved_at TEXT,
  paid_by TEXT,
  paid_at TEXT,
  payment_date TEXT,
  payment_mode TEXT,
  payment_account_id TEXT,
  financial_transaction_id TEXT,
  cancelled_by TEXT,
  cancelled_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_payroll_runs_month ON payroll_runs(month, status);

CREATE TABLE IF NOT EXISTS payroll_lines (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES payroll_runs(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  employee_id TEXT NOT NULL,
  employee_code TEXT,
  employee_name TEXT,
  designation TEXT,
  department TEXT,
  pay_type TEXT NOT NULL,
  rate REAL NOT NULL DEFAULT 0,
  month_days INTEGER NOT NULL DEFAULT 0,
  employed_days INTEGER NOT NULL DEFAULT 0,
  present_days REAL NOT NULL DEFAULT 0,
  half_days REAL NOT NULL DEFAULT 0,
  paid_leave_days REAL NOT NULL DEFAULT 0,
  unpaid_leave_days REAL NOT NULL DEFAULT 0,
  absent_days REAL NOT NULL DEFAULT 0,
  holiday_days REAL NOT NULL DEFAULT 0,
  week_off_days REAL NOT NULL DEFAULT 0,
  not_marked_days REAL NOT NULL DEFAULT 0,
  paid_days REAL NOT NULL DEFAULT 0,
  base_pay REAL NOT NULL DEFAULT 0,
  overtime_hours REAL NOT NULL DEFAULT 0,
  overtime_rate REAL NOT NULL DEFAULT 0,
  overtime_pay REAL NOT NULL DEFAULT 0,
  bonus REAL NOT NULL DEFAULT 0,
  deduction REAL NOT NULL DEFAULT 0,
  advance_recovery REAL NOT NULL DEFAULT 0,
  gross_pay REAL NOT NULL DEFAULT 0,
  net_pay REAL NOT NULL DEFAULT 0,
  note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (run_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_payroll_lines_user ON payroll_lines(user_id);

CREATE TABLE IF NOT EXISTS advance_recoveries (
  id TEXT PRIMARY KEY,
  advance_id TEXT NOT NULL REFERENCES employee_advances(id),
  payroll_line_id TEXT NOT NULL REFERENCES payroll_lines(id) ON DELETE CASCADE,
  amount REAL NOT NULL CHECK (amount > 0),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_advance_recoveries_advance ON advance_recoveries(advance_id);

-- Accounts heads for wages and advances (Finance → expenses). Kept if they already exist.
INSERT OR IGNORE INTO financial_categories (id, code, name, category_type, is_active, is_system, sort_order, created_at, updated_at) VALUES
  ('fin-cat-exp-salary', 'SALARY', 'Salary/Wages', 'expense', 1, 1, 12, datetime('now'), datetime('now')),
  ('fin-cat-exp-advance', 'EMP_ADVANCE', 'Employee Advances', 'expense', 1, 1, 25, datetime('now'), datetime('now'));
