import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { ServerCustomer } from '../api/sacone';
import type { Customer, Product, SyncState } from '../domain/types';
import { normalizePhone } from '../domain/validation';
import { jsonStorage } from './persist';
import { useProducts } from './products';

// Products moved to their own store (one database row each); these stay importable from here.
export { findByCode, mapServerProduct, searchProducts, searchText, useProducts } from './products';

export const EPOCH = '1970-01-01T00:00:00.000Z';

export interface LocalCustomer extends Customer {
  isLocal: true;
  sync: SyncState;
  syncError?: string | null;
  createdBy: string;
}

interface CatalogState {
  customers: Record<string, Customer | LocalCustomer>;
  productCursor: string;
  customerCursor: string;
  lastPullAt: string | null;
  /** productId → minimum selling price (before GST), from ERP Product Master. */
  minPrices: Record<string, number>;
  setMinPrices: (prices: Record<string, number>) => void;
  /** Returns localId → serverId for local customers now superseded by their ERP record. */
  applyCustomers: (rows: ServerCustomer[]) => Record<string, string>;
  setCursors: (c: { productCursor?: string; customerCursor?: string }) => void;
  addLocalCustomer: (c: LocalCustomer) => void;
  markCustomers: (updates: { id: string; sync: SyncState; syncError?: string | null }[]) => void;
  adjustOutstanding: (customerId: string, delta: number) => void;
  /** Forget everything pulled from the ERP (products included) and pull it all again. */
  reset: () => void;
}

/** A bill / quotation with its buyer's address filled from the customer list when the bill has none. */
export function withBuyerAddress<T extends { customer: { id: string; address?: string | null; city?: string | null; state?: string | null } | null }>(doc: T): T {
  const c = doc.customer;
  if (!c || c.address || c.city) return doc;
  const known = useCatalog.getState().customers[c.id];
  if (!known || !(known.address || known.city)) return doc;
  return { ...doc, customer: { ...c, address: known.address ?? null, city: known.city ?? null, state: known.state ?? null } };
}

export function mapServerCustomer(c: ServerCustomer): Customer {
  return {
    id: c.uuid,
    code: c.code,
    name: c.name,
    phone: c.phone,
    email: c.email,
    gstin: c.gstin,
    gstStateCode: c.gst_state_code || (c.gstin ? c.gstin.slice(0, 2) : null),
    address: c.address,
    city: c.city,
    state: c.state,
    creditLimit: Number(c.credit_limit || 0),
    creditDays: c.credit_days ?? null,
    outstanding: Number(c.outstanding || 0),
    creditApproved: c.credit_approved === true,
    isActive: c.is_active,
    updatedAt: c.updated_at,
  };
}

type LegacyCatalog = Partial<CatalogState> & { products?: Record<string, Product> };

/**
 * Up to v1 every product was kept in this store's one AsyncStorage blob. They are moved into the
 * device database before the blob is written again without them (zustand saves the migrated
 * state right after this returns), so an update loses nothing and needs no new pull. If the
 * database cannot take them, they stay in memory and the next sync pulls every product again.
 */
export async function migrateCatalog(state: LegacyCatalog | null, from: number): Promise<LegacyCatalog | null> {
  if (!state || typeof state !== 'object') return state;
  const { products, ...rest } = state;
  const next: LegacyCatalog = from < 1 ? { ...rest, productCursor: EPOCH } : rest;
  const list = Object.values(products ?? {}).filter((p) => p && typeof p === 'object' && p.id);
  if (!list.length) return next;
  try {
    await useProducts.getState().putProducts(list);
  } catch {
    return { ...next, productCursor: EPOCH };
  }
  return next;
}

export const useCatalog = create<CatalogState>()(
  persist(
    (set) => ({
      customers: {},
      minPrices: {},

      setMinPrices(prices) {
        set({ minPrices: prices || {} });
      },
      productCursor: EPOCH,
      customerCursor: EPOCH,
      lastPullAt: null,

      applyCustomers(rows) {
        const remap: Record<string, string> = {};
        if (!rows.length) return remap;
        set((s) => {
          const customers = { ...s.customers };
          for (const r of rows) {
            const c = mapServerCustomer(r);
            customers[c.id] = c;
            // A synced local customer is superseded by the ERP record with the same phone.
            const phone = normalizePhone(c.phone);
            for (const [id, existing] of Object.entries(customers)) {
              if (existing.isLocal && (existing as LocalCustomer).sync === 'synced' && phone && normalizePhone(existing.phone) === phone) {
                delete customers[id];
                remap[id] = c.id;
              }
            }
          }
          return { customers };
        });
        return remap;
      },

      setCursors(c) {
        set((s) => ({
          productCursor: c.productCursor ?? s.productCursor,
          customerCursor: c.customerCursor ?? s.customerCursor,
          lastPullAt: new Date().toISOString(),
        }));
      },

      addLocalCustomer(c) {
        set((s) => ({ customers: { ...s.customers, [c.id]: c } }));
      },

      markCustomers(updates) {
        set((s) => {
          const customers = { ...s.customers };
          for (const u of updates) {
            const c = customers[u.id] as LocalCustomer | undefined;
            if (c?.isLocal) customers[u.id] = { ...c, sync: u.sync, syncError: u.syncError ?? null };
          }
          return { customers };
        });
      },

      adjustOutstanding(customerId, delta) {
        set((s) => {
          const c = s.customers[customerId];
          if (!c) return s;
          return { customers: { ...s.customers, [customerId]: { ...c, outstanding: Math.round((c.outstanding + delta) * 100) / 100 } } };
        });
      },

      reset() {
        set({ customers: {}, minPrices: {}, productCursor: EPOCH, customerCursor: EPOCH, lastPullAt: null });
        // a database that cannot be cleared keeps old rows; the next full pull drops them
        useProducts.getState().reset().catch(() => undefined);
      },
    }),
    {
      name: 'sacpos.catalog',
      storage: jsonStorage,
      // v1: products carry their description (searched): pull every product once more
      // v2: products live in the device database (one row each), not in this blob
      version: 2,
      partialize: ({ customers, productCursor, customerCursor, lastPullAt, minPrices }) => ({ customers, productCursor, customerCursor, lastPullAt, minPrices }),
      migrate: (state, from) => migrateCatalog(state as LegacyCatalog | null, from) as never,
    },
  ),
);

/**
 * Customers matching every word typed, in the name, address, city, state, phone, GSTIN or code:
 * "pims garha" finds the PIMS on Garha Road and not the other PIMS. Names starting with the
 * first word come first; same names are then ordered by city and address.
 */
export function searchCustomers(customers: Record<string, Customer>, query: string, limit = 60): Customer[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const all = Object.values(customers).filter((c) => c.isActive);
  const haystack = (c: Customer) => [c.name, c.address, c.city, c.state, c.gstin, c.code, c.email].filter(Boolean).join(' ').toLowerCase();
  const phone = (c: Customer) => (c.phone ?? '').replace(/\D/g, '');
  const hits = !words.length ? all : all.filter((c) => {
    const text = haystack(c);
    const tel = phone(c);
    // a word of 3+ digits also matches inside the mobile number
    return words.every((w) => text.includes(w) || (/^\+?\d{3,}$/.test(w) && tel.includes(w.replace(/\D/g, ''))));
  });
  const first = words[0] ?? '';
  const rank = (c: Customer) => (first && c.name.toLowerCase().startsWith(first) ? 0 : first && c.name.toLowerCase().includes(first) ? 1 : 2);
  const place = (c: Customer) => `${c.city ?? ''} ${c.address ?? ''}`.toLowerCase();
  return hits
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name) || place(a).localeCompare(place(b)))
    .slice(0, limit);
}

/** How many customers in this list share each name (to mark look-alikes). */
export function sameNameCounts(list: Customer[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const c of list) {
    const k = c.name.trim().toLowerCase();
    counts[k] = (counts[k] ?? 0) + 1;
  }
  return counts;
}
