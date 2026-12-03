import { describe, expect, it, vi } from 'vitest';

// A phone updated from the version that kept every product in the catalog's AsyncStorage blob.
const mem = vi.hoisted(() => new Map<string, string>());
vi.hoisted(() => {
  const product = (id: string, name: string) => ({
    id, name, sku: `SKU-${id}`, barcode: `890${id}`, unit: 'PCS', gstRate: 18, mrp: 120, price: 100,
    onHand: 4, available: 3, isActive: true, updatedAt: '2026-11-01T00:00:00.000Z', description: `about ${name}`,
  });
  mem.set('sacpos.catalog', JSON.stringify({
    version: 1,
    state: {
      products: { a: product('a', 'COPPER LUG 16'), b: product('b', 'LED BATTEN 22W'), c: product('c', 'MCB 32A') },
      customers: { k1: { id: 'k1', name: 'PIMS', isActive: true, outstanding: 0, creditLimit: 0, updatedAt: 'T' } },
      productCursor: '2026-11-20T10:00:00.000Z',
      customerCursor: '2026-11-20T10:00:00.000Z',
      lastPullAt: '2026-11-20T10:00:00.000Z',
      minPrices: { a: 90 },
    },
  }));
});
vi.mock('../src/store/persist', async () => {
  const { createJSONStorage } = await import('zustand/middleware');
  return {
    jsonStorage: createJSONStorage(() => ({
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => { mem.set(k, v); },
      removeItem: (k: string) => { mem.delete(k); },
    })),
  };
});

const { EPOCH, migrateCatalog, searchProducts, useCatalog, useProducts } = await import('../src/store/catalog');
const { productStore } = await import('../src/storage/productDb');
const { openedDatabase } = await import('./support/expoSqlite');

const hydrated = () => new Promise<void>((resolve) => {
  if (useCatalog.persist.hasHydrated()) resolve();
  else useCatalog.persist.onFinishHydration(() => resolve());
});

describe('moving the stored catalogue into SQLite on update', () => {
  it('moves every product into the database and keeps the cursor (no new pull)', async () => {
    await hydrated();
    const rows = openedDatabase('sacpos.db')!.db.prepare('SELECT id, sku, barcode, search FROM products ORDER BY id').all() as { id: string; search: string }[];
    expect(rows.map((r) => r.id)).toEqual(['a', 'b', 'c']);
    expect(rows[0].search).toBe('copper lug 16 sku-a 890a about copper lug 16');

    const saved = JSON.parse(mem.get('sacpos.catalog')!);
    expect(saved.version).toBe(2);
    expect(saved.state.products).toBeUndefined();
    expect(saved.state.productCursor).toBe('2026-11-20T10:00:00.000Z');
    expect(Object.keys(saved.state.customers)).toEqual(['k1']);
    expect(saved.state.minPrices).toEqual({ a: 90 });
    expect(useCatalog.getState().productCursor).toBe('2026-11-20T10:00:00.000Z');
  });

  it('the next start reads the products back from the database', async () => {
    await hydrated();
    useProducts.setState({ products: {}, loaded: false });
    await useProducts.getState().load();
    const { products, loaded } = useProducts.getState();
    expect(loaded).toBe(true);
    expect(Object.keys(products).sort()).toEqual(['a', 'b', 'c']);
    expect(products.a).toMatchObject({ name: 'COPPER LUG 16', price: 100, available: 3, description: 'about COPPER LUG 16' });
    expect(searchProducts(products, 'batten').map((p) => p.id)).toEqual(['b']);
  });

  it('a product change writes only its own row; the blob is not rewritten', async () => {
    await hydrated();
    const blob = mem.get('sacpos.catalog');
    await useProducts.getState().applyProducts([{ uuid: 'b', name: 'LED BATTEN 22W', sku: 'SKU-b', selling_price: 95, is_active: true, approval_status: 'approved', updated_at: 'T2' } as never]);
    expect(mem.get('sacpos.catalog')).toBe(blob);
    const row = openedDatabase('sacpos.db')!.db.prepare("SELECT data FROM products WHERE id = 'b'").get() as { data: string };
    expect(JSON.parse(row.data).price).toBe(95);
  });

  it('a blob older than v1 still pulls every product again (descriptions), after moving them', async () => {
    const next = await migrateCatalog({ products: { z: { id: 'z', name: 'Z', sku: 'Z', unit: 'PCS', gstRate: 0, mrp: 0, price: 1, onHand: 0, available: 0, isActive: true, updatedAt: 'T' } }, productCursor: 'T' }, 0);
    expect(next).toEqual({ productCursor: EPOCH });
    expect((await productStore.loadAll()).some((p) => p.id === 'z')).toBe(true);
  });

  it('if the database cannot take them, they stay in memory and the next sync pulls everything', async () => {
    const spy = vi.spyOn(productStore, 'upsert').mockRejectedValueOnce(new Error('disk full'));
    const next = await migrateCatalog({ products: { y: { id: 'y', name: 'Y', sku: 'Y', unit: 'PCS', gstRate: 0, mrp: 0, price: 1, onHand: 0, available: 0, isActive: true, updatedAt: 'T' } }, productCursor: 'T', customers: {} }, 1);
    spy.mockRestore();
    expect(next).toEqual({ productCursor: EPOCH, customers: {} });
    expect(useProducts.getState().products.y?.name).toBe('Y');
  });

  it('reset empties the database too', async () => {
    await hydrated();
    useCatalog.getState().reset();
    await vi.waitFor(async () => expect(await productStore.loadAll()).toEqual([]));
    expect(useProducts.getState().products).toEqual({});
  });
});
