import type { Product } from '../domain/types';

/**
 * Where the product catalogue lives on the device: one row per product, so a sync that changes
 * ten products writes ten rows (the old zustand blob rewrote every product on every change).
 */
export interface ProductStore {
  /** Every stored product. */
  loadAll(): Promise<Product[]>;
  upsert(rows: { product: Product; search: string }[]): Promise<void>;
  remove(ids: string[]): Promise<void>;
  clear(): Promise<void>;
}

type Bind = string | number | null;

/** The part of expo-sqlite's SQLiteDatabase used here (tests pass a node:sqlite adapter). */
export interface SqlDb {
  execAsync(source: string): Promise<void>;
  runAsync(source: string, params: Bind[]): Promise<unknown>;
  getAllAsync<T>(source: string, params: Bind[]): Promise<T[]>;
  withTransactionAsync(task: () => Promise<void>): Promise<void>;
}

const SCHEMA_VERSION = 1;
// 6 values a row; well under SQLite's bound-parameter limit
const CHUNK = 150;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  sku TEXT NOT NULL,
  barcode TEXT,
  search TEXT NOT NULL,
  data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS products_sku ON products (sku COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS products_barcode ON products (barcode COLLATE NOCASE);
PRAGMA user_version = ${SCHEMA_VERSION};
`;

/** A ProductStore on SQLite. Calls are serialised so a write never interleaves with another. */
export function sqlProductStore(open: () => Promise<SqlDb>): ProductStore {
  let ready: Promise<SqlDb> | null = null;
  const db = () => {
    ready ??= open().then(async (d) => {
      await d.execAsync('PRAGMA journal_mode = WAL;');
      await d.execAsync(SCHEMA);
      return d;
    }).catch((e) => { ready = null; throw e; });
    return ready;
  };
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(task: (d: SqlDb) => Promise<T>): Promise<T> => {
    const next = queue.then(() => db()).then(task);
    queue = next.catch(() => undefined);
    return next;
  };

  return {
    loadAll: () => serial(async (d) => {
      const rows = await d.getAllAsync<{ data: string }>('SELECT data FROM products', []);
      const out: Product[] = [];
      for (const r of rows) {
        try {
          out.push(JSON.parse(r.data) as Product);
        } catch { /* a damaged row: the next full pull brings it back */ }
      }
      return out;
    }),

    upsert: (rows) => serial(async (d) => {
      if (!rows.length) return;
      await d.withTransactionAsync(async () => {
        for (let i = 0; i < rows.length; i += CHUNK) {
          const part = rows.slice(i, i + CHUNK);
          const params: Bind[] = [];
          for (const { product: p, search } of part) params.push(p.id, p.name, p.sku ?? '', p.barcode ?? null, search, JSON.stringify(p));
          await d.runAsync(
            `INSERT OR REPLACE INTO products (id, name, sku, barcode, search, data) VALUES ${part.map(() => '(?, ?, ?, ?, ?, ?)').join(', ')}`,
            params,
          );
        }
      });
    }),

    remove: (ids) => serial(async (d) => {
      if (!ids.length) return;
      await d.withTransactionAsync(async () => {
        for (let i = 0; i < ids.length; i += 500) {
          const part = ids.slice(i, i + 500);
          await d.runAsync(`DELETE FROM products WHERE id IN (${part.map(() => '?').join(', ')})`, part);
        }
      });
    }),

    clear: () => serial((d) => d.execAsync('DELETE FROM products;')),
  };
}

/** Keeps products in memory only (tests, or a device where no storage opens). */
export function memoryProductStore(): ProductStore & { rows: Map<string, { product: Product; search: string }> } {
  const rows = new Map<string, { product: Product; search: string }>();
  return {
    rows,
    loadAll: async () => [...rows.values()].map((r) => r.product),
    upsert: async (list) => { for (const r of list) rows.set(r.product.id, r); },
    remove: async (ids) => { for (const id of ids) rows.delete(id); },
    clear: async () => { rows.clear(); },
  };
}
