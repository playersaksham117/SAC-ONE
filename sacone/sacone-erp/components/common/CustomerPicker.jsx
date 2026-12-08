'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

/** A phone typed as "NA", "n/a", "-" etc. is no phone. */
const realPhone = (p) => {
  const s = String(p || '').trim();
  return /\d{5,}/.test(s) ? s : '';
};

/** Address line of a customer, so outlets of one company (same name) can be told apart. */
export function customerPlace(c) {
  if (!c) return '';
  return [c.address, c.city].map((s) => String(s || '').replace(/\s+/g, ' ').trim()).filter(Boolean).join(', ');
}

const haystack = (c) => [c.name, c.code, c.address, c.city, c.state, c.gstNumber, realPhone(c.phone), c.contactPerson]
  .filter(Boolean).join(' ').toUpperCase();

/**
 * Searchable customer picker: type any part of the name, outlet address, city, GSTIN, phone or
 * code. Each option shows the address and GSTIN under the name, so twenty "SAPPHIRE FOODS INDIA
 * LIMITED" outlets are no longer identical lines.
 *   customers: [{ id, name, code, address, city, gstNumber, phone, isWalkIn }]
 *   emptyLabel: offer a "no customer" choice (value '') with this label, e.g. 'Walk-in'.
 */
export default function CustomerPicker({ customers, value, onChange, disabled = false, id, emptyLabel = '' }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const box = useRef(null);
  const list = useRef(null);
  const input = useRef(null);
  const selected = customers.find((c) => c.id === value) || null;

  const matches = useMemo(() => {
    const words = query.toUpperCase().split(/\s+/).filter(Boolean);
    const all = words.length ? customers.filter((c) => { const h = haystack(c); return words.every((w) => h.includes(w)); }) : customers;
    const shown = all.slice(0, 200);
    return emptyLabel && !words.length ? [{ id: '', name: emptyLabel, empty: true }, ...shown] : shown;
  }, [customers, query, emptyLabel]);

  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  useEffect(() => { setActive(0); }, [query]);
  useEffect(() => {
    list.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const start = () => {
    if (disabled) return;
    setQuery('');
    setOpen(true);
    const at = customers.findIndex((c) => c.id === value);
    setActive(at < 0 ? 0 : at + (emptyLabel ? 1 : 0));
    setTimeout(() => input.current?.focus(), 0);
  };
  const pick = (c) => { onChange(c.id); setOpen(false); };
  const onKey = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(matches.length - 1, a + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); if (matches[active]) pick(matches[active]); }
    else if (e.key === 'Escape') { e.preventDefault(); setOpen(false); }
  };

  return (
    <div ref={box} className="relative">
      {!open ? (
        <button type="button" id={id} disabled={disabled} onClick={start}
          className="input-field flex w-full items-start justify-between gap-3 text-left disabled:opacity-60">
          {selected ? (
            <span className="min-w-0">
              <span className="block font-medium text-slate-900">{selected.name}</span>
              <span className="block text-xs text-slate-500">
                {[customerPlace(selected), selected.gstNumber && `GSTIN ${selected.gstNumber}`, selected.code].filter(Boolean).join(' · ') || (selected.isWalkIn ? 'Walk-in' : '')}
              </span>
            </span>
          ) : <span className={emptyLabel ? 'text-slate-700' : 'text-slate-400'}>{emptyLabel || 'Choose a customer'}</span>}
          <span className="shrink-0 pt-0.5 text-xs font-medium text-brand-600">Change</span>
        </button>
      ) : (
        <input ref={input} className="input-field w-full" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={onKey}
          placeholder="Search name, outlet address, city, GSTIN, phone or code" aria-label="Search customers" />
      )}
      {open && (
        <div ref={list} role="listbox" className="absolute z-50 mt-1 max-h-80 w-full overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-lg">
          {matches.length === 0 && <div className="px-3 py-3 text-sm text-slate-500">No customer matches “{query}”.</div>}
          {matches.map((c, i) => {
            if (c.empty) {
              return (
                <button type="button" key="__none" data-index={i} role="option" aria-selected={!value}
                  onMouseEnter={() => setActive(i)} onClick={() => pick(c)}
                  className={`block w-full border-b border-slate-100 px-3 py-2 text-left text-sm italic text-slate-600 ${i === active ? 'bg-brand-50' : ''}`}>
                  {c.name}
                </button>
              );
            }
            const place = customerPlace(c);
            const phone = realPhone(c.phone);
            return (
              <button type="button" key={c.id} data-index={i} role="option" aria-selected={c.id === value}
                onMouseEnter={() => setActive(i)} onClick={() => pick(c)}
                className={`block w-full border-b border-slate-100 px-3 py-2 text-left last:border-0 ${i === active ? 'bg-brand-50' : ''} ${c.id === value ? 'font-semibold' : ''}`}>
                <span className="flex items-baseline justify-between gap-3">
                  <span className="text-sm text-slate-900">{c.name}</span>
                  <span className="shrink-0 text-xs text-slate-400">{c.code}</span>
                </span>
                {(place || c.isWalkIn) && <span className="block text-xs text-slate-600">{place || 'Walk-in customer'}</span>}
                {(c.gstNumber || phone) && (
                  <span className="block text-xs text-slate-400">{[c.gstNumber && `GSTIN ${c.gstNumber}`, phone].filter(Boolean).join(' · ')}</span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
