import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import { config } from '../config/index.js';

/**
 * SACONE Owner books: the owner's own income, expenses and profit & loss, in a database file of
 * their own (data/owner/owner-books.db next to the main file). Nothing here reads or writes the
 * ERP books, and the ERP never reads this file.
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
