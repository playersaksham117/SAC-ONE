'use client';

import { useEffect, useState } from 'react';
import { apiRequest } from '../../lib/api';
import { Alert, LoadingState, Modal } from '../ui';
import CustomerPicker from '../common/CustomerPicker';

const istDay = (d) => (d ? new Date(new Date(d).getTime() + 330 * 60000).toISOString().slice(0, 10) : '');

/**
 * Quick Bill → GST invoice (firm admin). The Quick Bill is cancelled and a GST invoice is made from
 * it: same items, prices, payments and stock, the next GST invoice number, the customer chosen here
 * (usually the registered one with GSTIN). Receipts set against the Quick Bill move with it.
 */
export default function ConvertQuickBillDialog({ saleId, onClose, onSaved }) {
  const [sale, setSale] = useState(null);
  const [customers, setCustomers] = useState([]);
  const [customerId, setCustomerId] = useState('');
  const [billDate, setBillDate] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    Promise.all([apiRequest(`/api/pos/sales/${saleId}`), apiRequest('/api/customers?limit=2000').catch(() => ({ items: [] }))])
      .then(([s, c]) => {
        if (!live) return;
        const list = (c.items || c || []).filter((x) => x.isActive !== false);
        setSale(s);
        setCustomers(list.some((x) => x.id === s.customerId) ? list : [{ id: s.customerId, name: s.customerName }, ...list]);
        setCustomerId(s.customerId);
        setBillDate(istDay(s.completedAt || s.createdAt));
      })
      .catch((e) => live && setError(e.message));
    return () => { live = false; };
  }, [saleId]);

  const original = sale ? istDay(sale.completedAt || sale.createdAt) : '';
  const chosen = customers.find((c) => c.id === customerId);

  const convert = async () => {
    setSaving(true);
    setError('');
    try {
      const saved = await apiRequest(`/api/pos/sales/${saleId}/convert-to-invoice`, {
        method: 'POST',
        body: JSON.stringify({ customerId, ...(billDate && billDate !== original ? { billDate } : {}) }),
      });
      onSaved(saved, sale);
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      title={sale ? `Convert Quick Bill ${sale.invoiceNumber} to a GST invoice` : 'Convert to GST invoice'}
      onClose={onClose}
      footer={(
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="button" className="btn-primary" disabled={!sale || saving || !customerId} onClick={convert} data-testid="convert-qb-confirm">
            {saving ? 'Converting…' : 'Convert to GST invoice'}
          </button>
        </div>
      )}
    >
      <Alert message={error} />
      {!sale ? (!error && <LoadingState />) : (
        <div className="space-y-4 text-sm">
          <div className="rounded-lg bg-slate-50 p-3">
            <div className="font-semibold text-slate-900">{sale.invoiceNumber} · ₹{Number(sale.grandTotal).toFixed(2)}</div>
            <div className="text-slate-600">{sale.customerName} · {original} · {(sale.items || []).length} item{(sale.items || []).length === 1 ? '' : 's'}</div>
          </div>
          <div>
            <label className="label">Bill to (GST invoice)</label>
            <CustomerPicker customers={customers} value={customerId} onChange={setCustomerId} />
            {chosen && (chosen.gstNumber
              ? <p className="mt-1 text-xs text-emerald-700">GSTIN {chosen.gstNumber}: a B2B GST invoice.</p>
              : <p className="mt-1 text-xs text-slate-500">No GSTIN on this customer: a B2C GST invoice.</p>)}
          </div>
          <div>
            <label className="label">Invoice date</label>
            <input type="date" className="input-field max-w-xs" value={billDate} onChange={(e) => setBillDate(e.target.value)} />
            <p className="mt-1 text-xs text-slate-500">Blank or unchanged = the Quick Bill&apos;s date ({original}).</p>
          </div>
          <p className="text-xs text-slate-500">
            The Quick Bill is cancelled (it keeps its number, marked &quot;converted&quot;) and a GST invoice gets the next number of the invoice series,
            with the same items, prices, GST and payments. Stock does not change; the balance due moves to the customer above, and receipts set against the
            Quick Bill move to the invoice. In GST returns the invoice takes the Quick Bill&apos;s place.
          </p>
        </div>
      )}
    </Modal>
  );
}
