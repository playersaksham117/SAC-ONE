'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiRequest } from '../../../../lib/api';
import { gstMinus } from '../../../../lib/gst-entry';
import { useLiveRefresh } from '../../../../lib/live';
import { useAuth, RequirePermission } from '../../../../lib/auth-context';
import PageHeader, { Alert, LoadingState } from '../../../../components/ui';
import { ModuleTabs, Toolbar } from '../../../../components/module-ui';

const money = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const today = () => new Date().toISOString().slice(0, 10);
const num = (v) => (v === '' || v == null ? null : Number(v));

const TABS = [
  { id: 'stock', label: 'Opening stock', permission: 'inventory.movements.create' },
  { id: 'customer', label: 'Customer dues', permission: 'parties.customers.edit' },
  { id: 'supplier', label: 'Supplier payables', permission: 'parties.suppliers.edit' },
  { id: 'accounts', label: 'Cash & bank', permission: 'finance.ledger.edit' },
];

export default function OpeningBalancesPage() {
  const { checkPermission } = useAuth();
  const tabs = useMemo(() => TABS.filter((t) => checkPermission(t.permission)), [checkPermission]);
  const [tab, setTab] = useState(tabs[0]?.id || 'stock');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const notify = useCallback((m) => { setMessage(m); setError(''); }, []);
  const fail = useCallback((e) => { setError(e.message || String(e)); setMessage(''); }, []);

  return (
    <RequirePermission permissions={TABS.map((t) => t.permission)}>
      <PageHeader
        title="Opening Stock & Balances"
        description="Bring in what you had on the day you start using SACONE. Stock goes to the warehouse (and SAC-POS phones), dues show on statements, outstanding lists and SAC-POS."
      />
      <Alert type="success" message={message} />
      <Alert message={error} />
      <div className="mb-4"><ModuleTabs tabs={tabs} active={tab} onChange={(t) => { setTab(t); setMessage(''); setError(''); }} /></div>
      {tab === 'stock' && <OpeningStock onDone={notify} onError={fail} />}
      {(tab === 'customer' || tab === 'supplier') && <PartyBalances key={tab} type={tab} onDone={notify} onError={fail} />}
      {tab === 'accounts' && <AccountBalances onDone={notify} onError={fail} />}
    </RequirePermission>
  );
}

/* ───────────────────────── Opening stock ───────────────────────── */

function parseStockCsv(text) {
  const rows = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!rows.length) return [];
  const first = rows[0].toLowerCase();
  const body = /sku|barcode|qty|quantity/.test(first) ? rows.slice(1) : rows;
  return body.map((line) => {
    const [code, quantity, unitCost] = line.split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
    return { sku: code, barcode: code, quantity: Number(quantity), unitCost: unitCost === undefined || unitCost === '' ? null : Number(unitCost) };
  });
}

const STOCK_SORTS = {
  name: (p) => p.name.toLowerCase(),
  onHand: (p) => p.onHand,
  openingQty: (p) => p.openingQty,
  cost: (p) => p.purchasePrice,
};

const STOCK_FILTERS = {
  all: { label: 'All stock', test: () => true },
  inStock: { label: 'In stock (> 0)', test: (p) => p.onHand > 0 },
  zero: { label: 'Zero stock', test: (p) => p.onHand === 0 },
  negative: { label: 'Negative stock', test: (p) => p.onHand < 0 },
};

const OPENING_FILTERS = {
  all: { label: 'Opening: all', test: () => true },
  posted: { label: 'Opening posted', test: (p) => p.openingQty > 0 },
  notPosted: { label: 'No opening yet', test: (p) => !p.openingQty },
  noCost: { label: 'No cost price', test: (p) => !p.purchasePrice },
};

/** A table header that sorts by `col`: first click ascending (A→Z, low→high), next click reverses. */
function SortTh({ col, sort, setSort, align = 'right', children }) {
  const active = sort.col === col;
  return (
    <th className={`px-4 py-3 ${align === 'left' ? 'text-left' : 'text-right'}`} aria-sort={active ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
      <button
        type="button"
        className={`inline-flex items-center gap-1 whitespace-nowrap uppercase tracking-wide hover:text-slate-900 ${active ? 'text-slate-900' : ''}`}
        onClick={() => setSort((s) => ({ col, dir: s.col === col ? -s.dir : 1 }))}
        title="Sort"
      >
        {children}
        <span className={active ? '' : 'text-slate-300'} aria-hidden>{active ? (sort.dir === 1 ? '▲' : '▼') : '↕'}</span>
      </button>
    </th>
  );
}

function OpeningStock({ onDone, onError }) {
  const { session } = useAuth();
  // Only the owner may correct opening stock already posted.
  const isOwner = ['owner_admin', 'firm_admin'].includes(session?.user?.roleSlug);
  const [editing, setEditing] = useState(null); // { id, qty }
  const [warehouses, setWarehouses] = useState([]);
  const [warehouseId, setWarehouseId] = useState('');
  const [search, setSearch] = useState('');
  const [sheet, setSheet] = useState(null);
  const [entries, setEntries] = useState({});
  const [asOfDate, setAsOfDate] = useState(today());
  const [csv, setCsv] = useState('');
  const [busy, setBusy] = useState(false);
  const [sort, setSort] = useState({ col: 'name', dir: 1 });
  const [category, setCategory] = useState('');
  const [subCategory, setSubCategory] = useState('');
  const [brand, setBrand] = useState('');
  const [stockFilter, setStockFilter] = useState('all');
  const [openingFilter, setOpeningFilter] = useState('all');
  const [enteredOnly, setEnteredOnly] = useState(false);

  useEffect(() => {
    apiRequest('/api/warehouses').then((w) => {
      const list = (Array.isArray(w) ? w : w.items || []).filter((x) => x.isActive);
      setWarehouses(list);
      setWarehouseId((cur) => cur || list.find((x) => x.isDefault)?.id || list[0]?.id || '');
    }).catch(onError);
  }, [onError]);

  const load = useCallback(async () => {
    if (!warehouseId) return;
    try {
      setSheet(await apiRequest(`/api/opening-balances/stock?warehouseId=${warehouseId}&search=${encodeURIComponent(search)}`));
    } catch (e) { onError(e); }
  }, [warehouseId, search, onError]);
  useEffect(() => { load(); }, [warehouseId]); // eslint-disable-line react-hooks/exhaustive-deps
  useLiveRefresh(load, { tables: ['stock_levels', 'products'] });

  const set = (id, field, value) => setEntries((e) => ({ ...e, [id]: { ...e[id], [field]: value } }));
  const lines = Object.entries(entries)
    .map(([productId, e]) => ({ productId, quantity: num(e.quantity), unitCost: num(e.unitCost) }))
    .filter((l) => l.quantity > 0);

  const items = useMemo(() => sheet?.items || [], [sheet]);
  const categories = useMemo(() => [...new Set(items.map((p) => p.category).filter(Boolean))].sort(), [items]);
  // sub-categories of the chosen category (all when none is chosen), as "category › sub" keys
  const subCategories = useMemo(() => [...new Set(items
    .filter((p) => p.subCategory && (!category || p.category === category))
    .map((p) => `${p.category}›${p.subCategory}`))].sort(), [items, category]);
  const brands = useMemo(() => [...new Set(items.map((p) => p.brand).filter(Boolean))].sort(), [items]);
  const needle = search.trim().toLowerCase();
  const shown = useMemo(() => {
    const key = STOCK_SORTS[sort.col];
    return items
      .filter((p) => !needle || [p.name, p.sku, p.barcode].some((v) => String(v || '').toLowerCase().includes(needle)))
      .filter((p) => !category || (category === '-' ? !p.category : p.category === category))
      .filter((p) => !subCategory || (subCategory === '-' ? !p.subCategory : `${p.category}›${p.subCategory}` === subCategory))
      .filter((p) => !brand || (brand === '-' ? !p.brand : p.brand === brand))
      .filter(STOCK_FILTERS[stockFilter].test)
      .filter(OPENING_FILTERS[openingFilter].test)
      .filter((p) => !enteredOnly || num(entries[p.id]?.quantity) > 0)
      .sort((a, b) => {
        const x = key(a); const y = key(b);
        return (x < y ? -1 : x > y ? 1 : a.name.localeCompare(b.name)) * sort.dir;
      });
  }, [items, needle, category, subCategory, brand, stockFilter, openingFilter, enteredOnly, entries, sort]);
  const filtered = category || subCategory || brand || stockFilter !== 'all' || openingFilter !== 'all' || enteredOnly || needle;
  const clearFilters = () => { setCategory(''); setSubCategory(''); setBrand(''); setStockFilter('all'); setOpeningFilter('all'); setEnteredOnly(false); setSearch(''); };

  const post = async (payload, label) => {
    if (!window.confirm(`Post ${label} into ${sheet?.warehouse?.name || 'the warehouse'} as of ${asOfDate}? Stock increases immediately and SAC-POS phones receive it.`)) return;
    setBusy(true);
    try {
      const res = await apiRequest('/api/opening-balances/stock', { method: 'POST', body: JSON.stringify({ warehouseId, asOfDate, lines: payload }) });
      onDone(`Posted opening stock for ${res.posted} product(s), ${res.totalQuantity} units, into ${res.warehouse.name}.`);
      setEntries({});
      setCsv('');
      load();
    } catch (e) { onError(e); } finally { setBusy(false); }
  };

  const saveEdit = async (p) => {
    const qty = Number(editing?.qty);
    if (!(qty >= 0)) { onError(new Error('Opening quantity must be 0 or more')); return; }
    if (!window.confirm(`Change the opening stock of ${p.name} from ${p.openingQty} to ${qty}? Stock in hand changes by ${Math.round((qty - p.openingQty) * 1000) / 1000}.`)) return;
    setBusy(true);
    try {
      const res = await apiRequest('/api/opening-balances/stock', { method: 'PUT', body: JSON.stringify({ warehouseId, productId: p.id, openingQty: qty }) });
      onDone(`Opening stock of ${p.name} corrected from ${res.previousOpeningQty} to ${res.openingQty}.`);
      setEditing(null);
      load();
    } catch (e) { onError(e); } finally { setBusy(false); }
  };

  if (!warehouses.length) return <Alert message="Create a warehouse first (Operations → Warehouse), then come back here." />;

  return (
    <div className="space-y-4">
      <Toolbar>
        <label className="text-sm text-slate-500">Warehouse
          <select className="input-field ml-2 w-auto" value={warehouseId} onChange={(e) => { setWarehouseId(e.target.value); setEntries({}); }}>
            {warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
          </select>
        </label>
        <label className="text-sm text-slate-500">As of
          <input type="date" className="input-field ml-2 w-auto" value={asOfDate} onChange={(e) => setAsOfDate(e.target.value)} />
        </label>
        <input className="input-field w-full sm:w-64" placeholder="Search name, SKU or barcode" value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') load(); }} />
        <button type="button" className="btn-secondary" onClick={load}>Search</button>
      </Toolbar>

      {sheet && (
        <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="opening-stock-filters">
          <select className="input-field w-auto" value={category} onChange={(e) => { setCategory(e.target.value); setSubCategory(''); }} aria-label="Filter by category">
            <option value="">All categories</option>
            {categories.map((c) => <option key={c} value={c}>{c}</option>)}
            <option value="-">No category</option>
          </select>
          <select className="input-field w-auto" value={subCategory} onChange={(e) => setSubCategory(e.target.value)} aria-label="Filter by sub-category">
            <option value="">All sub-categories</option>
            {subCategories.map((k) => { const [c, sc] = k.split('›'); return <option key={k} value={k}>{category ? sc : `${c} › ${sc}`}</option>; })}
            <option value="-">No sub-category</option>
          </select>
          <select className="input-field w-auto" value={brand} onChange={(e) => setBrand(e.target.value)} aria-label="Filter by brand">
            <option value="">All brands</option>
            {brands.map((b) => <option key={b} value={b}>{b}</option>)}
            <option value="-">No brand</option>
          </select>
          <select className="input-field w-auto" value={stockFilter} onChange={(e) => setStockFilter(e.target.value)} aria-label="Filter by stock">
            {Object.entries(STOCK_FILTERS).map(([k, f]) => <option key={k} value={k}>{f.label}</option>)}
          </select>
          <select className="input-field w-auto" value={openingFilter} onChange={(e) => setOpeningFilter(e.target.value)} aria-label="Filter by opening stock">
            {Object.entries(OPENING_FILTERS).map(([k, f]) => <option key={k} value={k}>{f.label}</option>)}
          </select>
          <label className="inline-flex items-center gap-1 text-slate-600">
            <input type="checkbox" checked={enteredOnly} onChange={(e) => setEnteredOnly(e.target.checked)} /> Only rows I filled in
          </label>
          <span className="ml-auto text-xs text-slate-500">
            Showing {shown.length} of {items.length}
            {filtered && <button type="button" className="ml-2 font-medium text-brand-700 hover:underline" onClick={clearFilters}>Clear filters</button>}
          </span>
        </div>
      )}

      {!sheet ? <LoadingState /> : (
        <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <SortTh col="name" sort={sort} setSort={setSort} align="left">Product</SortTh>
                <SortTh col="onHand" sort={sort} setSort={setSort}>In stock</SortTh>
                <SortTh col="openingQty" sort={sort} setSort={setSort}>Opening posted</SortTh>
                <th className="px-4 py-3 text-right">Opening qty</th>
                <SortTh col="cost" sort={sort} setSort={setSort}>Cost price</SortTh>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {shown.map((p) => (
                <tr key={p.id}>
                  <td className="px-4 py-2">
                    <div className="font-medium text-slate-900">{p.name}</div>
                    <div className="text-xs text-slate-500">{p.sku}{p.barcode ? ` · ${p.barcode}` : ''}{p.brand ? ` · ${p.brand}` : ''}{p.subCategory ? ` · ${p.subCategory}` : ''}</div>
                  </td>
                  <td className="px-4 py-2 text-right">{p.onHand}</td>
                  <td className={`px-4 py-2 text-right ${p.openingQty ? 'text-amber-700' : 'text-slate-400'}`}>
                    {editing?.id === p.id ? (
                      <div className="flex items-center justify-end gap-1">
                        <input type="number" min="0" step="any" autoFocus className="input-field w-24 text-right" value={editing.qty}
                          onChange={(e) => setEditing({ id: p.id, qty: e.target.value })} aria-label={`Corrected opening stock of ${p.name}`} />
                        <button type="button" className="btn-primary !min-h-0 !px-2 !py-1 text-xs" disabled={busy || editing.qty === ''} onClick={() => saveEdit(p)}>Save</button>
                        <button type="button" className="btn-secondary !min-h-0 !px-2 !py-1 text-xs" onClick={() => setEditing(null)}>✕</button>
                      </div>
                    ) : (
                      <>
                        {p.openingQty || '—'}
                        {isOwner && p.openingQty > 0 && (
                          <button type="button" className="ml-2 text-xs font-medium text-brand-700 hover:underline" onClick={() => setEditing({ id: p.id, qty: String(p.openingQty) })}>✏ Edit</button>
                        )}
                      </>
                    )}
                  </td>
                  <td className="px-4 py-2 text-right">
                    <input type="number" min="0" step="any" className="input-field w-24 text-right" value={entries[p.id]?.quantity ?? ''} onChange={(e) => set(p.id, 'quantity', e.target.value)} placeholder="0" />
                  </td>
                  <td className="px-4 py-2 text-right">
                    <input {...gstMinus((v) => set(p.id, 'unitCost', String(v)), p.gstPercentage)} type="number" min="0" step="any" className="input-field w-28 text-right" value={entries[p.id]?.unitCost ?? ''} onChange={(e) => set(p.id, 'unitCost', e.target.value)} placeholder={p.purchasePrice ? String(p.purchasePrice) : 'cost'} />
                  </td>
                </tr>
              ))}
              {!!items.length && !shown.length && <tr><td colSpan={5} className="px-4 py-8 text-center text-slate-400">No products match these filters.</td></tr>}
              {!items.length && <tr><td colSpan={5} className="px-4 py-8 text-center text-slate-400">No products. Add products first (Operations → Products).</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-slate-500">"Opening posted" shows stock already entered as opening for this warehouse; posting again adds to it{isOwner ? ', and ✏ Edit corrects it (only the difference moves)' : ''}. Cost price updates the product's purchase price (stock value).</p>
        <button type="button" className="btn-primary" disabled={busy || !lines.length} onClick={() => post(lines, `${lines.length} product(s)`)}>
          {busy ? 'Posting…' : `Post opening stock (${lines.length})`}
        </button>
      </div>

      <details className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <summary className="cursor-pointer text-sm font-semibold text-slate-700">Import from CSV (many products at once)</summary>
        <p className="mt-2 text-xs text-slate-500">One line per product: <code>sku or barcode, quantity, cost price (optional)</code>. A header row is fine. Nothing is posted if any line is wrong.</p>
        <textarea className="input-field mt-2 min-h-[140px] font-mono text-xs" value={csv} onChange={(e) => setCsv(e.target.value)} placeholder={'sku,quantity,cost\nLEDSTU-15W-WIVO,25,310\n00000002,10,'} />
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <label className="btn-secondary cursor-pointer">
            Choose CSV file
            <input type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) f.text().then(setCsv); }} />
          </label>
          <button type="button" className="btn-primary" disabled={busy || !csv.trim()} onClick={() => { const rows = parseStockCsv(csv); post(rows, `${rows.length} CSV line(s)`); }}>Post CSV</button>
        </div>
      </details>
    </div>
  );
}

/* ───────────────────────── Customer / supplier dues ───────────────────────── */

const PARTY_SORTS = {
  name: (r) => r.name.toLowerCase(),
  outstanding: (r) => r.outstanding,
  opening: (r) => r.openingAmount,
  asOf: (r) => r.asOfDate || '',
};

const balanceFilters = (type) => ({
  all: { label: type === 'customer' ? 'Outstanding: all' : 'Payable: all', test: () => true },
  due: { label: type === 'customer' ? 'Owes you (> 0)' : 'You owe (> 0)', test: (r) => r.outstanding > 0 },
  zero: { label: 'Nil balance', test: (r) => r.outstanding === 0 },
  advance: { label: 'Advance (< 0)', test: (r) => r.outstanding < 0 },
});

const PARTY_OPENING_FILTERS = {
  all: { label: 'Opening: all', test: () => true },
  set: { label: 'Opening entered', test: (r) => r.openingAmount !== 0 },
  notSet: { label: 'No opening yet', test: (r) => !r.openingAmount },
};

function PartyBalances({ type, onDone, onError }) {
  const [rows, setRows] = useState(null);
  const [search, setSearch] = useState('');
  const [edits, setEdits] = useState({});
  const [asOfDate, setAsOfDate] = useState(today());
  const [busy, setBusy] = useState(false);
  const label = type === 'customer' ? 'customer' : 'supplier';
  const [sort, setSort] = useState({ col: 'name', dir: 1 });
  const [city, setCity] = useState('');
  const [balanceFilter, setBalanceFilter] = useState('all');
  const [openingFilter, setOpeningFilter] = useState('all');
  const [changedOnly, setChangedOnly] = useState(false);
  const BALANCE_FILTERS = useMemo(() => balanceFilters(type), [type]);

  const load = useCallback(async () => {
    try {
      setRows(await apiRequest(`/api/opening-balances/parties?type=${type}&search=${encodeURIComponent(search)}`));
    } catch (e) { onError(e); }
  }, [type, search, onError]);
  useEffect(() => { load(); }, [type]); // eslint-disable-line react-hooks/exhaustive-deps
  useLiveRefresh(load, { tables: ['opening_balances', type === 'customer' ? 'customers' : 'suppliers'] });

  const changed = Object.entries(edits).filter(([id, v]) => {
    const row = rows?.find((r) => r.id === id);
    return row && v !== '' && Number(v) !== row.openingAmount;
  });

  const all = useMemo(() => rows || [], [rows]);
  const cities = useMemo(() => [...new Set(all.map((r) => r.city).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [all]);
  const changedIds = useMemo(() => new Set(changed.map(([id]) => id)), [changed]);
  const needle = search.trim().toLowerCase();
  const shown = useMemo(() => {
    const key = PARTY_SORTS[sort.col];
    return all
      .filter((r) => !needle || [r.name, r.code, r.phone].some((v) => String(v || '').toLowerCase().includes(needle)))
      .filter((r) => !city || (city === '-' ? !r.city : r.city === city))
      .filter(BALANCE_FILTERS[balanceFilter].test)
      .filter(PARTY_OPENING_FILTERS[openingFilter].test)
      .filter((r) => !changedOnly || changedIds.has(r.id))
      .sort((a, b) => {
        const x = key(a); const y = key(b);
        return (x < y ? -1 : x > y ? 1 : a.name.localeCompare(b.name)) * sort.dir;
      });
  }, [all, needle, city, balanceFilter, openingFilter, changedOnly, changedIds, sort, BALANCE_FILTERS]);
  const filtered = city || balanceFilter !== 'all' || openingFilter !== 'all' || changedOnly || needle;
  const clearFilters = () => { setCity(''); setBalanceFilter('all'); setOpeningFilter('all'); setChangedOnly(false); setSearch(''); };

  const save = async () => {
    setBusy(true);
    try {
      const res = await apiRequest('/api/opening-balances/parties', {
        method: 'PUT',
        body: JSON.stringify({ type, entries: changed.map(([partyId, amount]) => ({ partyId, amount: Number(amount), asOfDate })) }),
      });
      onDone(`Saved opening balance for ${res.saved} ${label}(s).`);
      setEdits({});
      load();
    } catch (e) { onError(e); } finally { setBusy(false); }
  };

  return (
    <div className="space-y-4">
      <Toolbar>
        <label className="text-sm text-slate-500">As of
          <input type="date" className="input-field ml-2 w-auto" value={asOfDate} onChange={(e) => setAsOfDate(e.target.value)} />
        </label>
        <input className="input-field w-full sm:w-64" placeholder={`Search ${label} name, code or phone`} value={search} onChange={(e) => setSearch(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') load(); }} />
        <button type="button" className="btn-secondary" onClick={load}>Search</button>
      </Toolbar>

      {rows && (
        <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="party-balance-filters">
          <select className="input-field w-auto" value={city} onChange={(e) => setCity(e.target.value)} aria-label="Filter by city">
            <option value="">All cities</option>
            {cities.map((c) => <option key={c} value={c}>{c}</option>)}
            <option value="-">No city</option>
          </select>
          <select className="input-field w-auto" value={balanceFilter} onChange={(e) => setBalanceFilter(e.target.value)} aria-label="Filter by balance">
            {Object.entries(BALANCE_FILTERS).map(([k, f]) => <option key={k} value={k}>{f.label}</option>)}
          </select>
          <select className="input-field w-auto" value={openingFilter} onChange={(e) => setOpeningFilter(e.target.value)} aria-label="Filter by opening balance">
            {Object.entries(PARTY_OPENING_FILTERS).map(([k, f]) => <option key={k} value={k}>{f.label}</option>)}
          </select>
          <label className="inline-flex items-center gap-1 text-slate-600">
            <input type="checkbox" checked={changedOnly} onChange={(e) => setChangedOnly(e.target.checked)} /> Only rows I changed
          </label>
          <span className="ml-auto text-xs text-slate-500">
            Showing {shown.length} of {all.length}
            {filtered && <button type="button" className="ml-2 font-medium text-brand-700 hover:underline" onClick={clearFilters}>Clear filters</button>}
          </span>
        </div>
      )}

      {!rows ? <LoadingState /> : (
        <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <SortTh col="name" sort={sort} setSort={setSort} align="left">{type === 'customer' ? 'Customer' : 'Supplier'}</SortTh>
                <SortTh col="outstanding" sort={sort} setSort={setSort}>{type === 'customer' ? 'Outstanding now' : 'Payable now'}</SortTh>
                <SortTh col="opening" sort={sort} setSort={setSort}>Opening balance</SortTh>
                <SortTh col="asOf" sort={sort} setSort={setSort} align="left">As of</SortTh>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {shown.map((r) => (
                <tr key={r.id}>
                  <td className="px-4 py-2">
                    <div className="font-medium text-slate-900">{r.name}</div>
                    <div className="text-xs text-slate-500">{r.code}{r.phone ? ` · ${r.phone}` : ''}{r.city ? ` · ${r.city}` : ''}</div>
                  </td>
                  <td className="px-4 py-2 text-right">{money(r.outstanding)}</td>
                  <td className="px-4 py-2 text-right">
                    <input
                      type="number" step="any" className="input-field w-32 text-right"
                      value={edits[r.id] ?? (r.openingAmount || '')}
                      placeholder="0.00"
                      onChange={(e) => setEdits((x) => ({ ...x, [r.id]: e.target.value }))}
                    />
                  </td>
                  <td className="px-4 py-2 text-slate-500">{r.asOfDate || '—'}</td>
                </tr>
              ))}
              {!!rows.length && !shown.length && <tr><td colSpan={4} className="px-4 py-8 text-center text-slate-400">No {label}s match these filters.</td></tr>}
              {!rows.length && <tr><td colSpan={4} className="px-4 py-8 text-center text-slate-400">No {label}s yet. Add them in Business → Customers &amp; Suppliers.</td></tr>}
            </tbody>
          </table>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-slate-500">
          {type === 'customer'
            ? 'Positive = the customer owes you; negative = advance they paid. Shows on statements, outstanding and SAC-POS dues; payments taken "on account" settle it first.'
            : 'Positive = you owe the supplier; negative = advance you paid. Shows on statements and outstanding; payments "on account" settle it first.'}
          {' '}Re-saving replaces the amount; it never adds twice.
        </p>
        <button type="button" className="btn-primary" disabled={busy || !changed.length} onClick={save}>{busy ? 'Saving…' : `Save changes (${changed.length})`}</button>
      </div>
    </div>
  );
}

/* ───────────────────────── Cash & bank ───────────────────────── */

const ACCOUNT_SORTS = {
  name: (a) => String(a.name || '').toLowerCase(),
  type: (a) => String(a.accountType || ''),
  opening: (a) => Number(a.openingBalance || 0),
};

const ACCOUNT_OPENING_FILTERS = {
  all: { label: 'Opening: all', test: () => true },
  set: { label: 'Opening entered', test: (a) => Number(a.openingBalance || 0) !== 0 },
  notSet: { label: 'No opening yet', test: (a) => !Number(a.openingBalance || 0) },
};

function AccountBalances({ onDone, onError }) {
  const [accounts, setAccounts] = useState(null);
  const [edits, setEdits] = useState({});
  const [busy, setBusy] = useState(false);
  const [sort, setSort] = useState({ col: 'name', dir: 1 });
  const [search, setSearch] = useState('');
  const [accountType, setAccountType] = useState('');
  const [openingFilter, setOpeningFilter] = useState('all');
  const [changedOnly, setChangedOnly] = useState(false);

  const load = useCallback(async () => {
    try { setAccounts(await apiRequest('/api/finance/accounts')); } catch (e) { onError(e); }
  }, [onError]);
  useEffect(() => { load(); }, [load]);

  const changed = Object.entries(edits).filter(([id, v]) => v !== '' && Number(v) !== accounts?.find((a) => a.id === id)?.openingBalance);
  const save = async () => {
    setBusy(true);
    try {
      for (const [id, v] of changed) {
        await apiRequest(`/api/finance/accounts/${id}`, { method: 'PUT', body: JSON.stringify({ openingBalance: Number(v) }) });
      }
      onDone(`Saved opening balance for ${changed.length} account(s).`);
      setEdits({});
      load();
    } catch (e) { onError(e); } finally { setBusy(false); }
  };

  const all = useMemo(() => accounts || [], [accounts]);
  const types = useMemo(() => [...new Set(all.map((a) => a.accountType).filter(Boolean))].sort(), [all]);
  const changedIds = new Set(changed.map(([id]) => id));
  const needle = search.trim().toLowerCase();
  const key = ACCOUNT_SORTS[sort.col];
  const shown = all
    .filter((a) => !needle || [a.name, a.code].some((v) => String(v || '').toLowerCase().includes(needle)))
    .filter((a) => !accountType || a.accountType === accountType)
    .filter(ACCOUNT_OPENING_FILTERS[openingFilter].test)
    .filter((a) => !changedOnly || changedIds.has(a.id))
    .sort((a, b) => {
      const x = key(a); const y = key(b);
      return (x < y ? -1 : x > y ? 1 : String(a.name).localeCompare(String(b.name))) * sort.dir;
    });
  const filtered = accountType || openingFilter !== 'all' || changedOnly || needle;
  const clearFilters = () => { setAccountType(''); setOpeningFilter('all'); setChangedOnly(false); setSearch(''); };

  if (!accounts) return <LoadingState />;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-sm" data-testid="account-balance-filters">
        <input className="input-field w-full sm:w-64" placeholder="Search account name or code" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select className="input-field w-auto" value={accountType} onChange={(e) => setAccountType(e.target.value)} aria-label="Filter by account type">
          <option value="">All types</option>
          {types.map((t) => <option key={t} value={t}>{t === 'upi' ? 'UPI' : t.charAt(0).toUpperCase() + t.slice(1)}</option>)}
        </select>
        <select className="input-field w-auto" value={openingFilter} onChange={(e) => setOpeningFilter(e.target.value)} aria-label="Filter by opening balance">
          {Object.entries(ACCOUNT_OPENING_FILTERS).map(([k, f]) => <option key={k} value={k}>{f.label}</option>)}
        </select>
        <label className="inline-flex items-center gap-1 text-slate-600">
          <input type="checkbox" checked={changedOnly} onChange={(e) => setChangedOnly(e.target.checked)} /> Only rows I changed
        </label>
        <span className="ml-auto text-xs text-slate-500">
          Showing {shown.length} of {all.length}
          {filtered && <button type="button" className="ml-2 font-medium text-brand-700 hover:underline" onClick={clearFilters}>Clear filters</button>}
        </span>
      </div>
      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
        <table className="min-w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <SortTh col="name" sort={sort} setSort={setSort} align="left">Account</SortTh>
              <SortTh col="type" sort={sort} setSort={setSort} align="left">Type</SortTh>
              <SortTh col="opening" sort={sort} setSort={setSort}>Opening balance</SortTh>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {!!all.length && !shown.length && <tr><td colSpan={3} className="px-4 py-8 text-center text-slate-400">No accounts match these filters.</td></tr>}
            {shown.map((a) => (
              <tr key={a.id}>
                <td className="px-4 py-2 font-medium text-slate-900">{a.name}<div className="text-xs font-normal text-slate-500">{a.code}</div></td>
                <td className="px-4 py-2 capitalize text-slate-600">{a.accountType}</td>
                <td className="px-4 py-2 text-right">
                  <input type="number" step="any" className="input-field w-36 text-right" value={edits[a.id] ?? a.openingBalance} onChange={(e) => setEdits((x) => ({ ...x, [a.id]: e.target.value }))} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-slate-500">Cash in hand, bank and UPI balances on your start date. The cash and bank books start from these.</p>
        <button type="button" className="btn-primary" disabled={busy || !changed.length} onClick={save}>{busy ? 'Saving…' : `Save changes (${changed.length})`}</button>
      </div>
    </div>
  );
}
