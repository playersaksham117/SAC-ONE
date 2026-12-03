import { create } from 'zustand';
import type { ServerProduct } from '../api/sacone';
import type { Product } from '../domain/types';
import { periodOf } from '../domain/warranty';
import { productStore } from '../storage/productDb';

export function mapServerProduct(p: ServerProduct): Product {
  return {
    id: p.uuid,
    name: p.name,
    sku: p.sku,
    barcode: p.barcode,
    category: p.category,
    brand: p.brand,
    unit: p.unit || 'PCS',
    hsn: p.hsn,
    gstRate: Number(p.gst_rate || 0),
    mrp: Number(p.mrp || 0),
    price: Number(p.selling_price || 0),
    minPrice: p.min_selling_price != null ? Number(p.min_selling_price) : null,
    itemType: p.item_type === 'service' ? 'service' : 'goods',
    warranty: periodOf(p.warranty_value, p.warranty_unit),
    guarantee: periodOf(p.guarantee_value, p.guarantee_unit),
    shortDescription: p.short_description || null,
    description: p.description || null,
    onHand: Number(p.current_stock || 0),
    available: Number(p.available_stock ?? p.current_stock ?? 0),
    isActive: p.is_active !== false && p.approval_status !== 'rejected',
    updatedAt: p.updated_at,
  };
}

// ---------------------------------------------------------------------------------------------
// Search index. Products are immutable (a change makes a new object), so what search needs is
// worked out once per product version and kept against the object: the lower-case text searched
// (also stored in the product's database row) and its name for ranking. The active list and the
// code → product map are worked out once per catalogue version (the products record object).
// ---------------------------------------------------------------------------------------------

/** The one string a product is searched by: name, SKU, barcode, brand, HSN, category, descriptions. */
export function searchText(p: Product): string {
  return [p.name, p.sku, p.barcode, p.brand, p.hsn, p.category, p.shortDescription, p.description].filter(Boolean).join(' ').toLowerCase();
}

interface Entry {
  p: Product;
  hay: string;
  name: string;
  /** " name " with commas as spaces, to count whole-word hits */
  padded: string;
  sku: string;
  barcode: string | null;
}

const entries = new WeakMap<Product, Entry>();
function entryOf(p: Product): Entry {
  let e = entries.get(p);
  if (!e) {
    const name = p.name.toLowerCase();
    e = { p, hay: searchText(p), name, padded: ` ${name.replace(/,/g, ' ')} `, sku: (p.sku ?? '').toLowerCase(), barcode: p.barcode ? p.barcode.toLowerCase() : null };
    entries.set(p, e);
  }
  return e;
}

interface Index {
  /** active products, in catalogue order */
  active: Entry[];
  /** active products by name (the list shown before anything is typed); made on first use */
  byName?: Product[];
  /** each active product's place in byName, so ranking compares numbers, not names */
  place?: Map<Product, number>;
  /** lower-case barcode / SKU → first product (active or not) that has it */
  codes: Map<string, Product>;
}

const indexes = new WeakMap<Record<string, Product>, Index>();
function indexOf(products: Record<string, Product>): Index {
  let ix = indexes.get(products);
  if (!ix) {
    const active: Entry[] = [];
    const codes = new Map<string, Product>();
    for (const p of Object.values(products)) {
      const e = entryOf(p);
      if (p.isActive) active.push(e);
      if (e.barcode && !codes.has(e.barcode)) codes.set(e.barcode, p);
      if (e.sku && !codes.has(e.sku)) codes.set(e.sku, p);
    }
    ix = { active, codes };
    indexes.set(products, ix);
  }
  return ix;
}

/**
 * Products matching every word typed, in any order, in the name, SKU, barcode, brand, HSN,
 * category or description ("copper lug 16", "ascon ferrule 25"). The exact barcode / SKU comes first, then names
 * starting with what was typed, then the phrase as typed, then names holding most words whole.
 */
export function searchProducts(products: Record<string, Product>, query: string, limit = 60): Product[] {
  const q = query.trim().toLowerCase().replace(/\s+/g, ' ');
  const ix = indexOf(products);
  if (!ix.byName || !ix.place) {
    const byName = ix.active.map((e) => e.p).sort((a, b) => a.name.localeCompare(b.name));
    ix.byName = byName;
    ix.place = new Map(byName.map((p, i) => [p, i]));
  }
  if (!q) return ix.byName.slice(0, limit);
  const place = ix.place;
  const words = q.split(' ').slice(0, 8);
  const exact: Product[] = [];
  const hits: { p: Product; tier: number; whole: number; at: number }[] = [];
  for (const e of ix.active) {
    if (e.barcode === q || e.sku === q) { exact.push(e.p); continue; }
    let all = true;
    for (const w of words) if (!e.hay.includes(w)) { all = false; break; }
    if (!all) continue;
    const tier = e.name.startsWith(q) ? 0 : e.name.includes(q) ? 1 : 2;
    let whole = 0;
    for (const w of words) if (e.padded.includes(` ${w} `)) whole++;
    hits.push({ p: e.p, tier, whole, at: place.get(e.p)! });
  }
  // place in name order: same as comparing names (equal names keep catalogue order either way)
  hits.sort((a, b) => a.tier - b.tier || b.whole - a.whole || a.at - b.at);
  const out = exact.slice(0, limit);
  for (let i = 0; i < hits.length && out.length < limit; i++) out.push(hits[i].p);
  return out;
}

/** The product with this barcode or SKU (case ignored), active or not. */
export function findByCode(products: Record<string, Product>, code: string): Product | null {
  return indexOf(products).codes.get(code.trim().toLowerCase()) ?? null;
}

// ---------------------------------------------------------------------------------------------
// The store. Not persisted through zustand: each product is a row in the device database
// (SQLite on phones, IndexedDB on web), and the list is read into memory once at start-up.
// ---------------------------------------------------------------------------------------------

interface ProductsState {
  products: Record<string, Product>;
  /** read from the device database (start-up waits for this before syncing) */
  loaded: boolean;
  /** Read the stored catalogue. Keeps what is in memory when the database cannot be read. */
  load: () => Promise<void>;
  applyProducts: (rows: ServerProduct[]) => Promise<void>;
  /** After a full pull: drop products the server did not send (removed, or from another firm). */
  keepOnlyProducts: (ids: Set<string>) => Promise<number>;
  /** Put already-mapped products (the old on-device copy, moved over on update). */
  putProducts: (list: Product[]) => Promise<void>;
  reset: () => Promise<void>;
}

const rowsOf = (list: Product[]) => list.map((p) => ({ product: p, search: entryOf(p).hay }));

export const useProducts = create<ProductsState>()((set, get) => ({
  products: {},
  loaded: false,

  async load() {
    let stored: Product[];
    try {
      stored = await productStore.loadAll();
    } catch {
      set({ loaded: true });
      return;
    }
    const held = get().products;
    const products: Record<string, Product> = {};
    for (const p of stored) products[p.id] = p;
    // anything put in memory before the database was read (it is written to the database too)
    for (const [id, p] of Object.entries(held)) products[id] ??= p;
    set({ products, loaded: true });
  },

  async applyProducts(rows) {
    if (!rows.length) return;
    const products = { ...get().products };
    const changed: Product[] = [];
    for (const r of rows) {
      if (!r.uuid || (r.approval_status === 'rejected' && !products[r.uuid])) continue;
      const p = mapServerProduct(r);
      products[r.uuid] = p;
      changed.push(p);
    }
    if (!changed.length) return;
    set({ products });
    await productStore.upsert(rowsOf(changed));
  },

  async keepOnlyProducts(ids) {
    const gone = Object.keys(get().products).filter((id) => !ids.has(id));
    if (!gone.length) return 0;
    const products = { ...get().products };
    for (const id of gone) delete products[id];
    set({ products });
    await productStore.remove(gone);
    return gone.length;
  },

  async putProducts(list) {
    if (!list.length) return;
    const products = { ...get().products };
    for (const p of list) products[p.id] = p;
    set({ products });
    await productStore.upsert(rowsOf(list));
  },

  async reset() {
    set({ products: {} });
    await productStore.clear();
  },
}));
