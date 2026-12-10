-- How each employee may check in, and fingerprint attendance machines.
--   checkin_method: app             = Staff app, no extra check (as before)
--                   biometric       = Staff app + the phone's fingerprint / face
--                   code            = Staff app + the live check-in code a manager / admin reads in the ERP
--                   biometric_code  = both of the above
--                   machine         = attendance machine only (app / ERP / SAC-POS check-in refused)
--   machine_user_id: the employee's user number (PIN) on the attendance machine(s); any method
--                    accepts machine punches when this is set.
ALTER TABLE employees ADD COLUMN checkin_method TEXT NOT NULL DEFAULT 'app'
  CHECK (checkin_method IN ('app', 'biometric', 'code', 'biometric_code', 'machine'));
ALTER TABLE employees ADD COLUMN machine_user_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_employees_machine_user ON employees(machine_user_id) WHERE machine_user_id IS NOT NULL;

-- Attendance: 'machine' as a source, and how the check-in / check-out was verified.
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
  source TEXT NOT NULL DEFAULT 'erp' CHECK (source IN ('erp', 'pos', 'admin', 'app', 'leave', 'machine')),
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
  in_verified TEXT,
  out_verified TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (user_id, work_date)
);
INSERT INTO attendance_new (id, user_id, work_date, status, check_in, check_out, minutes, late, source, note, marked_by, paid_leave,
    leave_request_id, in_lat, in_lng, in_accuracy, out_lat, out_lng, out_accuracy, created_at, updated_at)
  SELECT id, user_id, work_date, status, check_in, check_out, minutes, late, source, note, marked_by, paid_leave,
    leave_request_id, in_lat, in_lng, in_accuracy, out_lat, out_lng, out_accuracy, created_at, updated_at FROM attendance;
DROP TABLE attendance;
ALTER TABLE attendance_new RENAME TO attendance;
CREATE INDEX IF NOT EXISTS idx_attendance_date ON attendance(work_date);
CREATE INDEX IF NOT EXISTS idx_attendance_leave ON attendance(leave_request_id);

-- Fingerprint attendance machines (ZKTeco / eSSL "ADMS" push). Only registered serial numbers are heard.
CREATE TABLE IF NOT EXISTS attendance_devices (
  id TEXT PRIMARY KEY,
  serial_number TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  last_seen_at TEXT,
  last_ip TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Every punch a machine sent (kept even when the user number matches no employee yet).
CREATE TABLE IF NOT EXISTS attendance_machine_punches (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL REFERENCES attendance_devices(id),
  machine_user_id TEXT NOT NULL,
  punch_at TEXT NOT NULL,
  work_date TEXT NOT NULL,
  verify_type TEXT,
  user_id TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (device_id, machine_user_id, punch_at)
);
CREATE INDEX IF NOT EXISTS idx_machine_punches_user ON attendance_machine_punches(machine_user_id, work_date);
