'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

/**
 * Fill Ship To from a registered address: one of the group's own firms (shop / branch / godown)
 * or a customer's billing / shipping address. The fields stay editable after picking.
 * A search box with a readable list (name, then city · GSTIN · phone and the address) instead of
 * one long drop-down.
 */
export default function ShipToPicker({ firms = [], customers = [], onPick }) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const boxRef = useRef(null);
  const listRef = useRef(null);

  const entries = useMemo(() => {
    const list = firms.map((f) => ({
      key: `firm:${f.firmId}`, group: 'Our firms', name: f.name, city: f.city, gstin: f.gstin, phone: f.phone, address: f.address,
      fill: { name: f.name, address: f.address, city: f.city, state: f.state, gstin: f.gstin, phone: f.phone },
    }));
    for (const c of customers.filter((x) => x.address || x.shippingAddress || x.city)) {
      const base = { group: 'Customers', name: c.name, gstin: c.gstNumber, phone: c.phone };
      list.push({
        ...base, key: `cust:${c.id}:bill`, city: c.city, address: c.address,
        fill: { name: c.name, address: c.address, city: c.city || '', state: c.state || '', gstin: c.gstNumber || '', phone: c.phone || '' },
      });
      if (c.shippingAddress) {
        list.push({
          ...base, key: `cust:${c.id}:ship`, tag: 'Shipping address', city: c.shippingCity || c.city, address: c.shippingAddress,
          fill: { name: c.name, address: c.shippingAddress, city: c.shippingCity || '', state: c.shippingState || c.state || '', gstin: c.gstNumber || '', phone: c.phone || '' },
        });
      }
    }
    return list;
  }, [firms, customers]);

  const shown = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return entries;
    return entries.filter((e) => {
      const text = [e.name, e.city, e.gstin, e.phone, e.address, e.tag].filter(Boolean).join(' ').toLowerCase();
      return words.every((w) => text.includes(w));
    });
  }, [entries, query]);

  useEffect(() => { setActive(0); }, [query]);
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => { if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);
  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  if (!entries.length) return null;

  const choose = (e) => {
    onPick(e.fill);
    setQuery('');
    setOpen(false);
  };
  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); setActive((i) => Math.min(i + 1, shown.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)); }
    else if (e.key === 'Enter' && open && shown[active]) { e.preventDefault(); choose(shown[active]); }
    else if (e.key === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); setOpen(false); }
  };

  let lastGroup = null;
  return (
    <div className="mt-3 text-sm" ref={boxRef}>
      <span className="label">Choose a registered address</span>
      <div className="relative">
        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden>🔍</span>
        <input
          className="input-field pl-9"
          placeholder={`Search ${entries.length} addresses: name, city, GSTIN or phone`}
          value={query}
          onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKeyDown}
          role="combobox"
          aria-expanded={open}
          aria-controls="ship-to-list"
          data-testid="ship-to-search"
        />
      </div>
      {open && (
        <div
          id="ship-to-list"
          ref={listRef}
          role="listbox"
          className="mt-1 max-h-72 overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-lg"
        >
          {!shown.length && <p className="px-4 py-6 text-center text-slate-400">No firm or customer matches “{query}”.</p>}
          {shown.map((e, i) => {
            const heading = e.group !== lastGroup ? e.group : null;
            lastGroup = e.group;
            const meta = [e.city, e.gstin, e.phone].filter(Boolean);
            return (
              <div key={e.key}>
                {heading && (
                  <div className="sticky top-0 z-10 border-b border-slate-100 bg-slate-50 px-4 py-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-500">
                    {heading}
                  </div>
                )}
                <button
                  type="button"
                  role="option"
                  aria-selected={i === active}
                  data-index={i}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => choose(e)}
                  className={`block w-full border-b border-slate-50 px-4 py-2.5 text-left last:border-0 ${i === active ? 'bg-brand-50' : 'hover:bg-slate-50'}`}
                >
                  <span className="flex items-center gap-2">
                    <span className="truncate font-semibold text-slate-900">{e.name}</span>
                    {e.tag && <span className="shrink-0 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-700">{e.tag}</span>}
                  </span>
                  {meta.length > 0 && <span className="mt-0.5 block truncate text-xs text-slate-500">{meta.join(' · ')}</span>}
                  {e.address && <span className="block truncate text-xs text-slate-400">{e.address}</span>}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
