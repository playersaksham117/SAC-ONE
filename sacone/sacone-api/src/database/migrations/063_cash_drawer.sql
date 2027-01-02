-- Cash drawer on the receipt printer's RJ11 / DK port (opened by the SACONE PC, ESC/POS pulse),
-- and a log of every opening with the cash and notes counted for that bill.
INSERT OR IGNORE INTO system_settings (key, value, description, updated_at) VALUES
  ('pos.cash_drawer.printer', '', 'Receipt printer (on the SACONE PC) the cash drawer is plugged into; blank = no drawer', datetime('now')),
  ('pos.cash_drawer.pin', '2', 'Drawer connector pin: 2 (most drawers), 5, or both', datetime('now')),
  ('pos.cash_drawer.auto_open', 'true', 'Open the drawer when a SAC-POS bill is paid (partly) in cash', datetime('now')),
  ('pos.cash_drawer.count_notes', 'true', 'SAC-POS checkout counts notes received / change for cash bills', datetime('now'));

CREATE TABLE IF NOT EXISTS cash_drawer_log (
  id TEXT PRIMARY KEY,
  opened_at TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('sale', 'manual', 'test')),
  bill_ref TEXT,                 -- bill number made on the terminal (may sync later)
  cash_amount REAL NOT NULL DEFAULT 0,
  tendered REAL,                 -- cash handed over by the customer
  change_given REAL,
  notes_received TEXT,           -- JSON {"500": 2, "100": 1}
  notes_change TEXT,             -- JSON
  device_id TEXT,
  device_name TEXT,
  user_id TEXT,
  user_name TEXT,
  printer TEXT,
  ok INTEGER NOT NULL DEFAULT 1,
  error TEXT
);
CREATE INDEX IF NOT EXISTS idx_cash_drawer_log_opened ON cash_drawer_log(opened_at);
