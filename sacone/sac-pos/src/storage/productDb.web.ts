import type { Product } from '../domain/types';
import { memoryProductStore, type ProductStore } from './productRepo';

/**
 * SAC-POS web: the catalogue in IndexedDB, one record a product. expo-sqlite's web build needs
 * SharedArrayBuffer (a cross-origin-isolated https page); the counter PCs open SAC-POS over
 * plain http on the shop network, so the browser's own database is used instead.
 */
const DB = 'sacpos';
const STORE = 'products';
type Row = { id: string; product: Product; search: string };

let opening: Promise<IDBDatabase> | null = null;
function open(): Promise<IDBDatabase> {
  opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }).catch((e) => { opening = null; throw e; });
  return opening;
}

async function tx(mode: IDBTransactionMode, work: (s: IDBObjectStore) => void): Promise<void> {
  const db = await open();
  await new Promise<void>((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    work(t.objectStore(STORE));
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

const idbStore: ProductStore = {
  async loadAll() {
    let rows: Row[] = [];
    await tx('readonly', (s) => {
      const req = s.getAll();
      req.onsuccess = () => { rows = req.result as Row[]; };
    });
    return rows.map((r) => r.product);
  },
  upsert: (rows) => (rows.length ? tx('readwrite', (s) => { for (const r of rows) s.put({ id: r.product.id, product: r.product, search: r.search }); }) : Promise.resolve()),
  remove: (ids) => (ids.length ? tx('readwrite', (s) => { for (const id of ids) s.delete(id); }) : Promise.resolve()),
  clear: () => tx('readwrite', (s) => { s.clear(); }),
};

export const productStore: ProductStore = typeof indexedDB === 'undefined' ? memoryProductStore() : idbStore;
