import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/store/persist', async () => {
  const { createJSONStorage } = await import('zustand/middleware');
  const mem = new Map<string, string>();
  return { jsonStorage: createJSONStorage(() => ({ getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v); }, removeItem: (k: string) => { mem.delete(k); } })) };
});
import type { Product } from '../src/domain/types';
import { findByCode, searchProducts } from '../src/store/products';
import { sqlProductStore } from '../src/storage/productRepo';
import { NodeSqliteDatabase } from './support/expoSqlite';

/** The search as it was before the index (scanning and re-joining every product per keystroke). */
function oldSearch(products: Record<string, Product>, query: string, limit = 60): Product[] {
  const q = query.trim().toLowerCase().replace(/\s+/g, ' ');
  const all = Object.values(products).filter((p) => p.isActive);
  if (!q) return all.sort((a, b) => a.name.localeCompare(b.name)).slice(0, limit);
  const words = q.split(' ').slice(0, 8);
  const hay = (p: Product) => [p.name, p.sku, p.barcode, p.brand, p.hsn, p.category, p.shortDescription, p.description].filter(Boolean).join(' ').toLowerCase();
  const exact = all.filter((p) => p.barcode?.toLowerCase() === q || p.sku.toLowerCase() === q);
  const rank = (p: Product) => {
    const name = p.name.toLowerCase();
    const tier = name.startsWith(q) ? 0 : name.includes(q) ? 1 : 2;
    const padded = ` ${name.replace(/,/g, ' ')} `;
    const whole = words.filter((w) => padded.includes(` ${w} `)).length;
    return { tier, whole };
  };
  const rest = all
    .filter((p) => !exact.includes(p))
    .map((p) => ({ p, h: hay(p) }))
    .filter(({ h }) => words.every((w) => h.includes(w)))
    .map(({ p }) => ({ p, r: rank(p) }))
    .sort((a, b) => a.r.tier - b.r.tier || b.r.whole - a.r.whole || a.p.name.localeCompare(b.p.name))
    .map(({ p }) => p);
  return [...exact, ...rest].slice(0, limit);
}
function oldFindByCode(products: Record<string, Product>, code: string): Product | null {
  const c = code.trim().toLowerCase();
  return Object.values(products).find((p) => p.barcode?.toLowerCase() === c || p.sku.toLowerCase() === c) ?? null;
}

/** About 3,000 products shaped like a shop's electrical catalogue. */
function catalogue(n = 3000): Record<string, Product> {
  const kinds = ['COPPER TUBULAR LUG', 'ALUMINIUM LUG', 'COPPER FERRULE', 'LED BATTEN', 'LED BULB', 'MCB', 'RCCB', 'ISOLATOR SWITCH', 'CONTROL RELAY', 'DIGITAL TIMER', 'PVC CONDUIT', 'FR CABLE'];
  const brands = ['ASCON', 'HAVELLS', 'STURLITE', 'POLYCAB', 'L&T', 'SCHNEIDER', 'LOCAL'];
  const sizes = ['1.5', '2.5', '4', '6', '10', '16', '25', '35', '50', '160'];
  const out: Record<string, Product> = {};
  let seed = 7;
  const rnd = (m: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % m; };
  for (let i = 0; i < n; i++) {
    const kind = kinds[rnd(kinds.length)];
    const brand = brands[rnd(brands.length)];
    const size = sizes[rnd(sizes.length)];
    const id = `p${i}`;
    out[id] = {
      id, name: `${kind} ${size} SQ.MM, ${brand} ${i % 7 === 0 ? 'ECONOMY' : 'HEAVY'}`, sku: `SK-${1000 + i}`,
      barcode: i % 3 ? `8901${String(i).padStart(8, '0')}` : null, brand, category: kind.split(' ').pop(), hsn: i % 2 ? '85369090' : '85444999',
      unit: 'NOS', gstRate: 18, mrp: 100 + i, price: 80 + i, onHand: i % 9, available: i % 9, isActive: i % 41 !== 0, updatedAt: 'T',
      shortDescription: i % 5 ? null : `${size} sq.mm ${brand}`, description: i % 4 ? null : `${kind} TERMINAL ENDS, ${brand} SERIES. STD. PKG ${i % 400} PCS.`,
    };
  }
  // two products sharing a code: the first (in catalogue order) is found, as before
  out.dup = { ...out.p5, id: 'dup', name: 'DUPLICATE CODE ITEM', barcode: out.p4.barcode };
  return out;
}

const QUERIES = ['', 'c', 'co', 'cop', 'copper', 'copper lug', 'copper lug 16', 'lug 16 ascon', 'led', 'batten 22', 'mcb havells', 'sk-1234', 'SK-1234', '890100000004',
  '8536', 'terminal ends', 'economy', 'l&t isolator', '160', 'heavy, ascon', '  copper   lug  ', 'nothing like this', 'pkg 12', 'ser', 'a b c d e f g h i j'];

describe('indexed product search on ~3,000 products', () => {
  const products = catalogue();

  it('finds the same products in the same order as before', () => {
    for (const q of QUERIES) {
      for (const limit of [8, 60, 200, 500]) {
        expect(searchProducts(products, q, limit).map((p) => p.id), `"${q}" (${limit})`).toEqual(oldSearch(products, q, limit).map((p) => p.id));
      }
    }
  });

  it('finds a barcode or SKU the same way as before', () => {
    for (const code of ['890100000004', ' 890100000004 ', 'sk-1003', 'SK-1003', '890100000003', 'p1', '', 'SK-9999']) {
      expect(findByCode(products, code)?.id ?? null, code).toBe(oldFindByCode(products, code)?.id ?? null);
    }
  });

  it('is faster than before, typing letter by letter', () => {
    const typed = ['c', 'co', 'cop', 'copp', 'coppe', 'copper', 'copper ', 'copper l', 'copper lu', 'copper lug', 'copper lug 1', 'copper lug 16', 'a', 'as', 'asc', 'asco', 'ascon', '8', '89', '890', '8901'];
    searchProducts(products, 'warm up', 200);
    oldSearch(products, 'warm up', 200);
    const time = (fn: () => void) => { const t = performance.now(); for (let r = 0; r < 5; r++) fn(); return performance.now() - t; };
    const before = time(() => { for (const q of typed) oldSearch(products, q, 200); });
    const after = time(() => { for (const q of typed) searchProducts(products, q, 200); });
    console.log(`search, ${typed.length * 5} keystrokes on ${Object.keys(products).length} products: before ${before.toFixed(1)} ms, now ${after.toFixed(1)} ms`);
    expect(after).toBeLessThan(before);
  });
});

describe('the SQLite catalogue table', () => {
  const p = (id: string, extra: Partial<Product> = {}): Product => ({ id, name: id.toUpperCase(), sku: id, unit: 'PCS', gstRate: 18, mrp: 1, price: 1, onHand: 0, available: 0, isActive: true, updatedAt: 'T', ...extra });

  it('stores, replaces and removes rows, in batches larger than one statement', async () => {
    const db = new NodeSqliteDatabase();
    const store = sqlProductStore(async () => db);
    const many = Array.from({ length: 1000 }, (_, i) => p(`x${i}`));
    await store.upsert(many.map((product) => ({ product, search: product.name.toLowerCase() })));
    expect(await store.loadAll()).toHaveLength(1000);
    await store.upsert([{ product: p('x1', { price: 42, barcode: '123' }), search: 'x1 123' }]);
    const x1 = (await store.loadAll()).find((r) => r.id === 'x1');
    expect(x1).toMatchObject({ price: 42, barcode: '123' });
    await store.remove(many.slice(0, 600).map((r) => r.id));
    expect(await store.loadAll()).toHaveLength(400);
    await store.clear();
    expect(await store.loadAll()).toEqual([]);
    expect(db.db.prepare('PRAGMA user_version').get()).toEqual({ user_version: 1 });
    const plan = db.db.prepare("EXPLAIN QUERY PLAN SELECT id FROM products WHERE barcode = ? COLLATE NOCASE").all('123') as { detail: string }[];
    expect(plan.map((r) => r.detail).join(' ')).toContain('products_barcode');
  });

  it('a failed batch leaves the table as it was', async () => {
    const db = new NodeSqliteDatabase();
    const store = sqlProductStore(async () => db);
    await store.upsert([{ product: p('a'), search: 'a' }]);
    const bad = { ...p('b'), name: null } as unknown as Product; // NOT NULL name
    await expect(store.upsert([{ product: p('c'), search: 'c' }, { product: bad, search: 'b' }])).rejects.toThrow();
    expect((await store.loadAll()).map((r) => r.id)).toEqual(['a']);
  });
});
