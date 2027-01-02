import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import { config } from '../config/index.js';

/**
 * SACONE Owner books: the owner's own income, expenses and profit & loss, in a database file of
 * their own (data/owner/owner-books.db next to the main file). The ERP never reads or writes this
 * file. It keeps a read-only copy of ERP summaries (sales, money flows, purchases per firm per day),
 * written only by erp-sync.js, so the Owner pages never read the ERP books themselves.
 */
export function ownerBooksPath() {
  if (process.env.OWNER_BOOKS_PATH) return path.resolve(process.env.OWNER_BOOKS_PATH);
  return path.join(path.dirname(path.resolve(config.databasePath)), 'owner', 'owner-books.db');
}

const SCHEMA = [
  // 1: entries, categories (with their group), imports, settings
  `
  CREATE TABLE IF NOT EXISTS ob_categories (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('income', 'expense')),
    name TEXT NOT NULL,
    group_name TEXT,
    created_at TEXT NOT NULL,
    UNIQUE (kind, name COLLATE NOCASE)
  );
  CREATE TABLE IF NOT EXISTS ob_imports (
    id TEXT PRIMARY KEY,
    file_name TEXT,
    source TEXT NOT NULL,
    added INTEGER NOT NULL DEFAULT 0,
    skipped INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS ob_entries (
    id TEXT PRIMARY KEY,
    entry_date TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('income', 'expense')),
    amount REAL NOT NULL CHECK (amount >= 0),
    category_id TEXT REFERENCES ob_categories(id),
    note TEXT,
    source TEXT NOT NULL DEFAULT 'manual',
    import_id TEXT REFERENCES ob_imports(id) ON DELETE SET NULL,
    fingerprint TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_ob_entries_date ON ob_entries (entry_date);
  CREATE INDEX IF NOT EXISTS idx_ob_entries_fp ON ob_entries (fingerprint);
  CREATE INDEX IF NOT EXISTS idx_ob_entries_cat ON ob_entries (category_id);
  CREATE TABLE IF NOT EXISTS ob_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  `,
  // 2: a read-only copy of ERP summaries (per firm, per day) and the monthly budget.
  // The ERP tables are never read by the Owner pages; "Refresh from ERP" rewrites these copies.
  `
  CREATE TABLE IF NOT EXISTS ob_erp_firms (
    firm_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    refreshed_at TEXT,
    error TEXT
  );
  CREATE TABLE IF NOT EXISTS ob_erp_sales_daily (
    firm_id TEXT NOT NULL,
    day TEXT NOT NULL,
    invoices INTEGER NOT NULL DEFAULT 0,
    taxable REAL NOT NULL DEFAULT 0,
    gst REAL NOT NULL DEFAULT 0,
    total REAL NOT NULL DEFAULT 0,
    credit REAL NOT NULL DEFAULT 0,
    returns INTEGER NOT NULL DEFAULT 0,
    return_taxable REAL NOT NULL DEFAULT 0,
    return_gst REAL NOT NULL DEFAULT 0,
    return_total REAL NOT NULL DEFAULT 0,
    cogs REAL NOT NULL DEFAULT 0,
    no_cost_value REAL NOT NULL DEFAULT 0,
    no_cost_lines INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (firm_id, day)
  );
  CREATE TABLE IF NOT EXISTS ob_erp_flows_daily (
    firm_id TEXT NOT NULL,
    day TEXT NOT NULL,
    mode TEXT NOT NULL,
    direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
    source TEXT NOT NULL,
    amount REAL NOT NULL DEFAULT 0,
    count INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (firm_id, day, mode, direction, source)
  );
  CREATE TABLE IF NOT EXISTS ob_erp_purchases_daily (
    firm_id TEXT NOT NULL,
    day TEXT NOT NULL,
    bills INTEGER NOT NULL DEFAULT 0,
    taxable REAL NOT NULL DEFAULT 0,
    gst REAL NOT NULL DEFAULT 0,
    total REAL NOT NULL DEFAULT 0,
    PRIMARY KEY (firm_id, day)
  );
  CREATE TABLE IF NOT EXISTS ob_budgets (
    month TEXT NOT NULL,
    line_key TEXT NOT NULL,
    amount REAL NOT NULL CHECK (amount >= 0),
    updated_at TEXT NOT NULL,
    PRIMARY KEY (month, line_key)
  );
  `,
  // each ERP bill's profit as an income entry (bill number and date); `edited` keeps the owner's edit
  // through later refreshes, and a deleted bill entry is remembered so it is not added again
  `
  ALTER TABLE ob_entries ADD COLUMN erp_firm_id TEXT;
  ALTER TABLE ob_entries ADD COLUMN erp_ref TEXT;
  ALTER TABLE ob_entries ADD COLUMN edited INTEGER NOT NULL DEFAULT 0;
  CREATE UNIQUE INDEX IF NOT EXISTS idx_ob_entries_erp_ref ON ob_entries (erp_ref) WHERE erp_ref IS NOT NULL;
  CREATE TABLE IF NOT EXISTS ob_erp_bill_skips (erp_ref TEXT PRIMARY KEY, created_at TEXT NOT NULL);
  `,
  // opening balances of each firm's cash / UPI / bank accounts in the ERP (for cash in hand)
  `
  CREATE TABLE IF NOT EXISTS ob_erp_openings (
    firm_id TEXT NOT NULL,
    mode TEXT NOT NULL,
    opening REAL NOT NULL DEFAULT 0,
    accounts INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (firm_id, mode)
  );
  `,
];

let db = null;

export function getOwnerBooks() {
  if (db) return db;
  const file = ownerBooksPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  db = new Database(file, { timeout: 10000 });
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('synchronous = FULL');
  const version = db.pragma('user_version', { simple: true });
  for (let v = version; v < SCHEMA.length; v += 1) {
    db.transaction(() => {
      db.exec(SCHEMA[v]);
      db.pragma(`user_version = ${v + 1}`);
    })();
  }
  return db;
}

export function closeOwnerBooks() {
  if (db) { db.close(); db = null; }
}
