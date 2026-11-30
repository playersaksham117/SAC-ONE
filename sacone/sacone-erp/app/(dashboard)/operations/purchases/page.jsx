'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiRequest } from '../../../../lib/api';
import { useLiveRefresh } from '../../../../lib/live';
import { useAuth, RequirePermission } from '../../../../lib/auth-context';
import PageHeader, { Alert, LoadingState, Modal, StatusBadge } from '../../../../components/ui';
import SupplierPaymentPanel from '../../../../components/parties/SupplierPaymentPanel';
import OutstandingPanel from '../../../../components/parties/OutstandingPanel';
import PartyStatementView from '../../../../components/parties/PartyStatementView';
import DocumentDialog from '../../../../components/documents/DocumentDialog';
import { documentHtml, purchaseDocument } from '../../../../lib/bill-document';
import { loadDebitNote } from '../../../../lib/note-documents';
import DebitNoteDialog from '../../../../components/notes/DebitNoteDialog';
import PurchaseBillForm from '../../../../components/purchases/PurchaseBillForm';
import PurchaseDocView from '../../../../components/purchases/PurchaseDocView';
import { downloadCsv, toCsv } from '../../../../lib/csv';

function money(n) {
  return `₹${Number(n || 0).toFixed(2)}`;
}

/** Print / PDF / CSV support for the three purchase documents. */
const PURCHASE_DOCS = {
  order: {
    path: 'orders', label: 'Purchase order', numberKey: 'poNumber', dateKey: 'orderDate',
    columns: [
      { label: 'PO #', value: (r) => r.poNumber }, { label: 'Supplier', value: (r) => r.supplierName },
      { label: 'Order date', value: (r) => r.orderDate }, { label: 'Expected', value: (r) => r.expectedDate },
      { label: 'Warehouse', value: (r) => r.warehouseName }, { label: 'Status', value: (r) => r.status },
      { label: 'Subtotal', value: (r) => r.subtotal }, { label: 'Taxable value', value: (r) => r.taxableAmount },
      { label: 'CGST', value: (r) => r.cgstAmount }, { label: 'SGST', value: (r) => r.sgstAmount }, { label: 'IGST', value: (r) => r.igstAmount },
      { label: 'GST', value: (r) => r.gstAmount }, { label: 'Net amount', value: (r) => r.grandTotal },
    ],
  },
  bill: {
    path: 'bills', label: 'Purchase bill', numberKey: 'billNumber', dateKey: 'billDate',
    columns: [
      { label: 'Bill #', value: (r) => r.billNumber }, { label: 'Supplier invoice', value: (r) => r.supplierInvoiceNumber },
      { label: 'Supplier', value: (r) => r.supplierName }, { label: 'Bill date', value: (r) => r.billDate },
      { label: 'Due date', value: (r) => r.dueDate }, { label: 'PO #', value: (r) => r.poNumber },
      { label: 'Warehouse', value: (r) => r.warehouseName }, { label: 'Stock posted', value: (r) => (r.stockPosted ? 'Yes' : 'No') },
      { label: 'Subtotal', value: (r) => r.subtotal }, { label: 'Taxable value', value: (r) => r.taxableAmount },
      { label: 'CGST', value: (r) => r.cgstAmount }, { label: 'SGST', value: (r) => r.sgstAmount }, { label: 'IGST', value: (r) => r.igstAmount },
      { label: 'GST', value: (r) => r.gstAmount }, { label: 'Net amount', value: (r) => r.grandTotal }, { label: 'Paid', value: (r) => r.amountPaid },
      { label: 'Payable', value: (r) => r.amountPayable }, { label: 'Status', value: (r) => r.status },
    ],
  },
  return: {
    path: 'returns', label: 'Debit note', numberKey: 'noteNumber', dateKey: 'returnDate',
    columns: [
      { label: 'Debit note', value: (r) => r.noteNumber }, { label: 'Supplier', value: (r) => r.supplierName },
      { label: 'Date', value: (r) => r.returnDate }, { label: 'Against bill', value: (r) => r.billNumber },
      { label: 'Supplier invoice', value: (r) => r.supplierInvoiceNumber },
      { label: 'Taxable', value: (r) => r.subtotal }, { label: 'CGST', value: (r) => r.cgstAmount },
      { label: 'SGST', value: (r) => r.sgstAmount }, { label: 'IGST', value: (r) => r.igstAmount },
      { label: 'Total', value: (r) => r.grandTotal }, { label: 'Set against bill', value: (r) => r.adjustedAmount },
      { label: 'Reason', value: (r) => r.reason }, { label: 'Return ref', value: (r) => r.returnNumber },
    ],
  },
};
const TAB_DOC = { orders: 'order', bills: 'bill', log: 'bill', returns: 'return' };

async function loadPurchaseDocument(kind, id) {
  if (kind === 'return') return loadDebitNote(id);
  const spec = PURCHASE_DOCS[kind];
  const [doc, company, invoice] = await Promise.all([
    apiRequest(`/api/purchases/${spec.path}/${id}`),
    apiRequest('/api/company').catch(() => null),
    apiRequest('/api/settings/invoice').catch(() => ({})),
  ]);
  const supplier = doc.supplierId ? await apiRequest(`/api/suppliers/${doc.supplierId}`).catch(() => null) : null;
  const model = purchaseDocument(kind, doc, supplier);
  return {
    summary: [
      [spec.label, doc[spec.numberKey]],
      ['Date', doc[spec.dateKey] ? new Date(doc[spec.dateKey]).toLocaleDateString('en-IN') : '—'],
      ['Supplier', doc.supplierName || '—'],
      ['Total', money(doc.grandTotal)],
    ],
    html: (size, layout) => documentHtml(model, company, size, { layout, invoice }),
    defaultLayout: invoice.layout,
    items: doc.items,
    csvName: doc[spec.numberKey],
  };
}

const printButton = 'btn-secondary !min-h-0 whitespace-nowrap !px-3 !py-1.5 text-xs';

const TABS = [
  { id: 'dashboard', label: 'Dashboard', permission: 'purchases.orders.view' },
  { id: 'price-lists', label: 'Price List Reader', permission: 'purchases.price_lists.view' },
  { id: 'orders', label: 'Purchase Orders', permission: 'purchases.orders.view' },
  { id: 'bills', label: 'Purchase Bill', permission: 'purchases.bills.view' },
  { id: 'log', label: 'Purchase Log', permission: 'purchases.bills.view' },
  { id: 'returns', label: 'Returns', permission: 'purchases.returns.view' },
  { id: 'payments', label: 'Payment Vouchers', permission: 'purchases.bills.view' },
  { id: 'outstanding', label: 'Outstanding', permission: 'parties.suppliers.view' },
  { id: 'ledger', label: 'Supplier Ledger', permission: 'purchases.orders.view' },
  { id: 'statements', label: 'Statements', permission: 'parties.suppliers.view' },
  { id: 'reports', label: 'Reports', permission: 'purchases.reports.view' },
];

export default function PurchasesPage() {
  const { checkPermission, session } = useAuth();
  // Only the owner may change a posted purchase bill.
  const isOwner = ['owner_admin', 'firm_admin'].includes(session?.user?.roleSlug);
  const visibleTabs = useMemo(() => TABS.filter((t) => checkPermission(t.permission)), [checkPermission]);
  const [tab, setTab] = useState(visibleTabs[0]?.id || 'dashboard');
  const [docOpen, setDocOpen] = useState(null);
  const [viewDoc, setViewDoc] = useState(null);
  const [editNote, setEditNote] = useState(null);
  const [exporting, setExporting] = useState(false);

  const exportCsv = async () => {
    const spec = PURCHASE_DOCS[TAB_DOC[tab]];
    setExporting(true);
    try {
      const data = await apiRequest(`/api/purchases/${spec.path}?limit=5000`);
      const rows = Array.isArray(data) ? data : data.items || [];
      downloadCsv(`purchase-${spec.path}-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(rows, spec.columns));
    } catch (e) {
      setError(e.message);
    } finally {
      setExporting(false);
    }
  };

  const [bootstrap, setBootstrap] = useState(null);
  const [dashboard, setDashboard] = useState(null);
  const [orders, setOrders] = useState([]);
  const [bills, setBills] = useState([]);
  const [priceLists, setPriceLists] = useState([]);
  const [returns, setReturns] = useState([]);
  const [reports, setReports] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);

  const [poModal, setPoModal] = useState(false);
  const [editPoId, setEditPoId] = useState(null);
  const [billModal, setBillModal] = useState(false);
  const [editBillId, setEditBillId] = useState(null);
  const [priceModal, setPriceModal] = useState(false);
  const [returnModal, setReturnModal] = useState(false);
  const [ledgerSupplierId, setLedgerSupplierId] = useState('');
  const [ledger, setLedger] = useState(null);

  const [poForm, setPoForm] = useState({ supplierId: '', warehouseId: '', orderDate: '', notes: '' });
  const [poLines, setPoLines] = useState([{ productId: '', quantity: 1, unitPrice: '', discountPercent: 0, hsnCode: '' }]);

  const [billForm, setBillForm] = useState({ supplierId: '', warehouseId: '', supplierInvoiceNumber: '', billDate: '', purchaseOrderId: '', notes: '' });
  const [gstFilter, setGstFilter] = useState('');
  const [billLines, setBillLines] = useState([{ productId: '', quantity: 1, unitPrice: '', discountPercent: 0, hsnCode: '' }]);

  const [priceForm, setPriceForm] = useState({ supplierId: '', name: '', csv: '' });
  const [pricePreview, setPricePreview] = useState(null);


  const loadBootstrap = useCallback(async () => {
    const data = await apiRequest('/api/purchases/bootstrap');
    setBootstrap(data);
  }, []);

  const loadTab = useCallback(async (silent = false) => {
    if (silent !== true) setLoading(true);
    setError('');
    try {
      if (tab === 'dashboard') {
        setDashboard(await apiRequest('/api/purchases/dashboard'));
      } else if (tab === 'orders') {
        setOrders((await apiRequest('/api/purchases/orders?limit=100')).items || []);
      } else if (tab === 'bills' || tab === 'log') {
        setBills((await apiRequest(`/api/purchases/bills?limit=100${gstFilter ? `&gst=${gstFilter}` : ''}`)).items || []);
      } else if (tab === 'price-lists') {
        setPriceLists((await apiRequest('/api/purchases/price-lists?limit=50')).items || []);
      } else if (tab === 'returns') {
        setReturns((await apiRequest('/api/purchases/returns?limit=50')).items || []);
      } else if (tab === 'reports') {
        setReports(await apiRequest('/api/purchases/reports/summary'));
      } else if (tab === 'ledger' && ledgerSupplierId) {
        setLedger(await apiRequest(`/api/suppliers/${ledgerSupplierId}/statement`));
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [tab, ledgerSupplierId, gstFilter]);

  useEffect(() => {
    loadBootstrap().catch((e) => setError(e.message));
  }, [loadBootstrap]);

  useEffect(() => { loadTab(); }, [loadTab]);

  useLiveRefresh(() => {
    loadBootstrap().catch(() => {});
    loadTab(true);
  });

  const savePo = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      await apiRequest(editPoId ? `/api/purchases/orders/${editPoId}` : '/api/purchases/orders', {
        method: editPoId ? 'PUT' : 'POST',
        body: JSON.stringify({
          ...poForm,
          orderDate: poForm.orderDate || new Date().toISOString().slice(0, 10),
          items: poLines.filter((l) => l.productId).map((l) => ({
            productId: l.productId,
            quantity: Number(l.quantity),
            unitPrice: Number(l.unitPrice),
            discountPercent: Number(l.discountPercent) || 0,
            hsnCode: l.hsnCode || '',
          })),
        }),
      });
      setMessage(editPoId ? 'Purchase order updated.' : 'Purchase order created.');
      setPoModal(false);
      setEditPoId(null);
      setTab('orders');
      await loadTab();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const saveBill = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const items = billLines.filter((l) => l.productId).map((l) => ({
        productId: l.productId,
        quantity: Number(l.quantity),
        unitPrice: Number(l.unitPrice),
        discountPercent: Number(l.discountPercent) || 0,
        hsnCode: l.hsnCode || '',
        batchNumber: l.batchNumber || null,
      }));
      if (editBillId) {
        const { purchaseOrderId: _po, ...form } = billForm;
        await apiRequest(`/api/purchases/bills/${editBillId}`, { method: 'PUT', body: JSON.stringify({ ...form, items }) });
        setMessage('Purchase bill updated — stock and supplier balance adjusted.');
      } else {
        await apiRequest('/api/purchases/bills', {
          method: 'POST',
          body: JSON.stringify({
            ...billForm,
            billDate: billForm.billDate || new Date().toISOString().slice(0, 10),
            purchaseOrderId: billForm.purchaseOrderId || null,
            items,
          }),
        });
        setMessage('Purchase bill posted — stock updated, payable recorded.');
      }
      setBillModal(false);
      setEditBillId(null);
      setTab('log');
      await loadTab();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const parsePriceList = async () => {
    setSaving(true);
    setError('');
    try {
      const data = await apiRequest('/api/purchases/price-lists/parse', {
        method: 'POST',
        body: JSON.stringify({ csv: priceForm.csv }),
      });
      setPricePreview(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const savePriceList = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const list = await apiRequest('/api/purchases/price-lists', {
        method: 'POST',
        body: JSON.stringify(priceForm),
      });
      setMessage(`Price list saved — ${list.matchedCount}/${list.rowCount} rows matched.`);
      setPriceModal(false);
      await loadTab();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const createPoFromList = async (listId) => {
    setSaving(true);
    try {
      await apiRequest(`/api/purchases/price-lists/${listId}/create-po`, {
        method: 'POST',
        body: JSON.stringify({ defaultQty: 1 }),
      });
      setMessage('Purchase order created from price list.');
      setTab('orders');
      await loadTab();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const approvePo = async (id) => {
    try {
      await apiRequest(`/api/purchases/orders/${id}/approve`, { method: 'POST' });
      setMessage('PO approved/sent.');
      await loadTab();
    } catch (err) {
      setError(err.message);
    }
  };

  const editPo = async (po) => {
    setError('');
    try {
      const full = await apiRequest(`/api/purchases/orders/${po.id}`);
      setPoForm({
        supplierId: full.supplierId,
        warehouseId: full.warehouseId || '',
        orderDate: String(full.orderDate || '').slice(0, 10),
        expectedDate: full.expectedDate ? String(full.expectedDate).slice(0, 10) : '',
        notes: full.notes || '',
      });
      setPoLines((full.items || []).map((i) => ({
        productId: i.productId,
        productLabel: i.productName,
        sku: i.sku || '',
        gstPercentage: i.gstPercentage,
        quantity: i.quantity,
        unitPrice: i.unitPrice,
        discountPercent: i.discountPercent || 0,
        hsnCode: i.hsnCode || '',
        receivedQty: i.receivedQty || 0,
      })));
      setError('');
      setEditPoId(full.id);
      setPoModal(true);
    } catch (e) {
      setError(e.message);
    }
  };

  // Owner: a bill from a supplier without GSTIN carries no GST / input credit (stock and cost stay).
  const setRegistration = async (b, unregistered) => {
    const msg = unregistered
      ? `Mark ${b.billNumber} as from an unregistered supplier? GST is removed from the bill (no input credit); the total and the supplier balance change.`
      : `Mark ${b.billNumber} as registered? GST is added at each item's rate; the total and the supplier balance change.`;
    if (!window.confirm(msg)) return;
    setError('');
    try {
      const saved = await apiRequest(`/api/purchases/bills/${b.id}/registration`, { method: 'POST', body: JSON.stringify({ unregistered }) });
      setMessage(`${saved.billNumber}: ${saved.isUnregistered ? 'unregistered, no GST' : 'registered, GST'} · total ${money(saved.grandTotal)}`);
      await loadTab(true);
    } catch (err) {
      setError(err.message);
    }
  };

  const editBill = async (b) => {
    setError('');
    try {
      const bill = await apiRequest(`/api/purchases/bills/${b.id}`);
      setBillForm({
        supplierId: bill.supplierId,
        warehouseId: bill.warehouseId || '',
        supplierInvoiceNumber: bill.supplierInvoiceNumber || '',
        billDate: String(bill.billDate || '').slice(0, 10),
        dueDate: bill.dueDate || '',
        purchaseOrderId: bill.purchaseOrderId || '',
        notes: bill.notes || '',
        unregistered: Boolean(bill.isUnregistered),
      });
      setBillLines((bill.items || []).map((i) => ({
        productId: i.productId,
        productLabel: i.productName,
        sku: i.sku || '',
        quantity: i.quantity,
        unitPrice: i.unitPrice,
        discountPercent: i.discountPercent || 0,
        hsnCode: i.hsnCode || '',
        gstPercentage: i.gstPercentage,
        batchNumber: i.batchNumber || '',
      })));
      setEditBillId(bill.id);
      setBillModal(true);
    } catch (e) {
      setError(e.message);
    }
  };

  const deleteBill = async (b) => {
    const reason = window.prompt(`Delete purchase bill ${b.billNumber}${b.supplierInvoiceNumber ? ` (supplier inv. ${b.supplierInvoiceNumber})` : ''} for ${money(b.grandTotal)}?
Its items come back out of stock and ${money(b.grandTotal)} comes off the supplier's balance. This cannot be undone.

Reason (optional):`);
    if (reason === null) return;
    setError('');
    try {
      await apiRequest(`/api/purchases/bills/${b.id}`, { method: 'DELETE', body: JSON.stringify({ reason }) });
      setViewDoc(null);
      setMessage(`Purchase bill ${b.billNumber} deleted; stock and supplier balance reversed.`);
      loadTab(true);
    } catch (e) {
      setError(e.message);
    }
  };

  const deleteOrder = async (po) => {
    if (!window.confirm(`Delete purchase order ${po.poNumber} for ${money(po.grandTotal)}? This cannot be undone.`)) return;
    setError('');
    try {
      await apiRequest(`/api/purchases/orders/${po.id}`, { method: 'DELETE', body: JSON.stringify({}) });
      setViewDoc(null);
      setMessage(`Purchase order ${po.poNumber} deleted.`);
      loadTab(true);
    } catch (e) {
      setError(e.message);
    }
  };

  const editReturn = async (r) => {
    setError('');
    try {
      setEditNote(await apiRequest(`/api/purchases/returns/${r.id}`));
      setViewDoc(null);
    } catch (e) {
      setError(e.message);
    }
  };

  const deleteReturn = async (r) => {
    const number = r.noteNumber || r.returnNumber;
    const reason = window.prompt(`Delete debit note ${number} for ${money(r.grandTotal)}?
Its goods come back into stock and ${money(r.grandTotal)} goes back onto the supplier's balance${r.billNumber ? ` (and bill ${r.billNumber})` : ''}. This cannot be undone.

Reason (optional):`);
    if (reason === null) return;
    setError('');
    try {
      await apiRequest(`/api/purchases/returns/${r.id}`, { method: 'DELETE', body: JSON.stringify({ reason }) });
      setViewDoc(null);
      setMessage(`Debit note ${number} deleted; stock and supplier balance restored.`);
      loadTab(true);
    } catch (e) {
      setError(e.message);
    }
  };

  const canEditPo = (po) => !['received', 'closed', 'cancelled'].includes(po.status) && checkPermission('purchases.orders.edit');
  const canDeletePo = (po) => !['partial', 'received', 'closed'].includes(po.status) && checkPermission('purchases.orders.delete');
  const canChangeBill = (b) => isOwner && b.status !== 'cancelled';
  const canChangeNote = (r) => isOwner && r.status !== 'cancelled';

  /** Footer buttons of the View window: the same actions as the row. */
  const viewActions = (kind) => (d) => {
    const btn = 'btn-secondary';
    const del = 'btn-secondary !text-red-600';
    const print = <button type="button" className={btn} onClick={() => { setViewDoc(null); setDocOpen({ kind, id: d.id }); }}>Print / PDF</button>;
    if (kind === 'order') {
      return (
        <>
          {canDeletePo(d) && <button type="button" className={del} onClick={() => deleteOrder(d)}>🗑 Delete</button>}
          {canEditPo(d) && <button type="button" className={btn} onClick={() => { setViewDoc(null); editPo(d); }}>✏ Edit</button>}
          {print}
        </>
      );
    }
    if (kind === 'bill') {
      return (
        <>
          {canChangeBill(d) && <button type="button" className={del} disabled={d.amountPaid > 0} onClick={() => deleteBill(d)}>🗑 Delete</button>}
          {canChangeBill(d) && <button type="button" className={btn} onClick={() => { setViewDoc(null); editBill(d); }}>✏ Edit</button>}
          {print}
        </>
      );
    }
    return (
      <>
        {canChangeNote(d) && <button type="button" className={del} onClick={() => deleteReturn(d)}>🗑 Delete</button>}
        {canChangeNote(d) && <button type="button" className={btn} onClick={() => editReturn(d)}>✏ Edit</button>}
        {print}
      </>
    );
  };

  const billFromPo = async (row) => {
    setError('');
    // The list has no item lines: load the order with them.
    let po = row;
    try {
      po = await apiRequest(`/api/purchases/orders/${row.id}`);
    } catch (e) {
      setError(e.message);
      return;
    }
    const sup = (bootstrap?.suppliers || []).find((s) => s.id === po.supplierId);
    setBillForm({
      supplierId: po.supplierId,
      warehouseId: po.warehouseId || '',
      supplierInvoiceNumber: '',
      billDate: new Date().toISOString().slice(0, 10),
      dueDate: '',
      purchaseOrderId: po.id,
      notes: `GRN for ${po.poNumber}`,
      unregistered: Boolean(sup && !String(sup.gstNumber || '').trim()),
    });
    setBillLines(po.items?.map((i) => ({
      productId: i.productId,
      productLabel: i.productName,
      sku: i.sku || '',
      gstPercentage: i.gstPercentage,
      quantity: Math.max(0, i.quantity - i.receivedQty),
      unitPrice: i.unitPrice,
      discountPercent: i.discountPercent,
      hsnCode: i.hsnCode || '',
    })).filter((l) => l.quantity > 0) || []);
    setBillModal(true);
  };

  const suppliers = bootstrap?.suppliers || [];
  const warehouses = bootstrap?.warehouses || [];

  // Purchase order entry: the same full page as the bill.
  if (poModal) {
    return (
      <RequirePermission permission="purchases.orders.view">
        <PurchaseBillForm
          kind="order"
          editing={Boolean(editPoId)}
          form={poForm}
          setForm={setPoForm}
          lines={poLines}
          setLines={setPoLines}
          suppliers={suppliers}
          warehouses={warehouses}
          saving={saving}
          error={error}
          onSubmit={savePo}
          onCancel={() => { setPoModal(false); setEditPoId(null); setError(''); }}
        />
      </RequirePermission>
    );
  }

  // Purchase bill entry is a full page, laid out like the GST sale invoice.
  if (billModal) {
    return (
      <RequirePermission permission="purchases.orders.view">
        <PurchaseBillForm
          editing={Boolean(editBillId)}
          form={billForm}
          setForm={setBillForm}
          lines={billLines}
          setLines={setBillLines}
          suppliers={suppliers}
          warehouses={warehouses}
          saving={saving}
          error={error}
          onSubmit={saveBill}
          onCancel={() => { setBillModal(false); setEditBillId(null); setError(''); }}
        />
      </RequirePermission>
    );
  }

  return (
    <RequirePermission permission="purchases.orders.view">
      <PageHeader
        title="Purchase Management"
        description="Supplier price lists → PO → purchase bill → stock IN → supplier payable"
        actions={(
          <>
            {checkPermission('purchases.price_lists.create') && tab === 'price-lists' && (
              <button type="button" className="btn-secondary" onClick={() => { setPriceForm({ supplierId: '', name: '', csv: '' }); setPricePreview(null); setPriceModal(true); }}>Import Price List</button>
            )}
            {checkPermission('purchases.orders.create') && tab === 'orders' && (
              <button type="button" className="btn-primary" onClick={() => { setError(''); setMessage(''); setPoForm({ supplierId: '', warehouseId: '', orderDate: new Date().toISOString().slice(0, 10), expectedDate: '', notes: '' }); setPoLines([]); setEditPoId(null); setPoModal(true); }}>+ Purchase Order</button>
            )}
            {checkPermission('purchases.bills.create') && tab === 'bills' && (
              <button type="button" className="btn-primary" onClick={() => { setError(''); setMessage(''); setBillForm({ supplierId: '', warehouseId: '', supplierInvoiceNumber: '', billDate: new Date().toISOString().slice(0, 10), dueDate: '', purchaseOrderId: '', notes: '' }); setBillLines([]); setEditBillId(null); setBillModal(true); }}>+ Purchase Bill</button>
            )}
            {checkPermission('purchases.returns.create') && tab === 'returns' && (
              <button type="button" className="btn-secondary" onClick={() => { setMessage(''); setReturnModal(true); }}>+ Debit Note</button>
            )}
            {TAB_DOC[tab] && (
              <button type="button" className="btn-secondary" onClick={exportCsv} disabled={exporting}>{exporting ? 'Exporting…' : '⬇ Export CSV'}</button>
            )}
          </>
        )}
      />

      <div className="mb-6 flex flex-wrap gap-2">
        {visibleTabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`rounded-lg px-4 py-2 text-sm font-medium transition ${tab === t.id ? 'bg-brand-600 text-white' : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-50'}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <Alert type="error" message={error} />
      <Alert type="success" message={message} />

      {loading ? <LoadingState /> : (
        <>
          {tab === 'dashboard' && dashboard && (
            <div className="grid gap-4 md:grid-cols-3">
              {[
                ['Open POs', dashboard.openPurchaseOrders],
                ['Pending Bills', dashboard.pendingBills],
                ['Payable', money(dashboard.pendingPayable)],
                ['This Month Purchases', money(dashboard.monthPurchaseTotal)],
                ['Price Lists', dashboard.processedPriceLists],
                ['Returns (month)', dashboard.monthReturns],
              ].map(([label, val]) => (
                <div key={label} className="card">
                  <div className="text-sm text-slate-500">{label}</div>
                  <div className="mt-1 text-2xl font-bold text-slate-900">{val}</div>
                </div>
              ))}
            </div>
          )}

          {tab === 'price-lists' && (
            <div className="card overflow-hidden p-0">
              <table className="min-w-full text-sm">
                <thead className="bg-slate-50"><tr>
                  <th className="px-4 py-3 text-left">Name</th>
                  <th className="px-4 py-3 text-left">Supplier</th>
                  <th className="px-4 py-3 text-left">Matched</th>
                  <th className="px-4 py-3 text-left">Date</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {priceLists.map((pl) => (
                    <tr key={pl.id}>
                      <td className="px-4 py-3 font-medium">{pl.name}</td>
                      <td className="px-4 py-3">{pl.supplierName}</td>
                      <td className="px-4 py-3">{pl.matchedCount}/{pl.rowCount}</td>
                      <td className="px-4 py-3 text-slate-500">{pl.effectiveDate || pl.createdAt?.slice(0, 10)}</td>
                      <td className="px-4 py-3 text-right">
                        {checkPermission('purchases.orders.create') && (
                          <button type="button" className="btn-secondary" onClick={() => createPoFromList(pl.id)} disabled={saving}>Create PO</button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {!priceLists.length && <tr><td colSpan={5} className="px-4 py-8 text-center text-slate-400">No price lists yet</td></tr>}
                </tbody>
              </table>
            </div>
          )}

          {tab === 'orders' && (
            <div className="card overflow-hidden p-0">
              <table className="min-w-full text-sm">
                <thead className="bg-slate-50"><tr>
                  <th className="px-4 py-3 text-left">PO #</th>
                  <th className="px-4 py-3 text-left">Supplier</th>
                  <th className="px-4 py-3 text-left">Date</th>
                  <th className="px-4 py-3 text-left">Status</th>
                  <th className="px-4 py-3 text-right">Taxable value</th>
                  <th className="px-4 py-3 text-right">GST</th>
                  <th className="px-4 py-3 text-right">Net amount</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {orders.map((po) => (
                    <tr key={po.id}>
                      <td className="px-4 py-3 font-mono text-xs">{po.poNumber}</td>
                      <td className="px-4 py-3">{po.supplierName}</td>
                      <td className="px-4 py-3">{po.orderDate}</td>
                      <td className="px-4 py-3"><StatusBadge active={po.status !== 'cancelled'} labelActive={po.status} labelInactive={po.status} /></td>
                      <td className="px-4 py-3 text-right text-slate-700">{money(po.taxableAmount)}</td>
                      <td className="px-4 py-3 text-right text-slate-700" title={po.igstAmount > 0 ? `IGST ${money(po.igstAmount)}` : `CGST ${money(po.cgstAmount)} + SGST ${money(po.sgstAmount)}`}>
                        {money(po.gstAmount)}
                        <div className="text-[11px] text-slate-400">{po.igstAmount > 0 ? 'IGST' : 'CGST + SGST'}</div>
                      </td>
                      <td className="px-4 py-3 text-right font-semibold">{money(po.grandTotal)}</td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex justify-end gap-2">
                          <button type="button" className={printButton} onClick={() => setViewDoc({ kind: 'order', id: po.id })}>👁 View</button>
                          {canEditPo(po) && (
                            <button type="button" className={printButton} onClick={() => editPo(po)}>✏ Edit</button>
                          )}
                          <button type="button" className={printButton} onClick={() => setDocOpen({ kind: 'order', id: po.id })}>Print / PDF</button>
                          {po.status === 'draft' && checkPermission('purchases.orders.approve') && (
                            <button type="button" className="btn-secondary" onClick={() => approvePo(po.id)}>Approve</button>
                          )}
                          {['sent', 'partial'].includes(po.status) && checkPermission('purchases.bills.create') && (
                            <button type="button" className="btn-primary" onClick={() => billFromPo(po)}>Receive / Bill</button>
                          )}
                          {canDeletePo(po) && (
                            <button type="button" className={`${printButton} !text-red-600`} onClick={() => deleteOrder(po)} data-testid={`delete-po-${po.poNumber}`}>🗑 Delete</button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {!orders.length && <tr><td colSpan={8} className="px-4 py-8 text-center text-slate-400">No purchase orders</td></tr>}
                </tbody>
              </table>
            </div>
          )}

          {(tab === 'bills' || tab === 'log') && (
            <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
              <span className="text-slate-500">Show</span>
              {[['', 'All bills'], ['registered', 'Registered (GST)'], ['unregistered', 'Unregistered (no GST)']].map(([v, l]) => (
                <button key={v} type="button" className={`rounded-full px-3 py-1 ${gstFilter === v ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'}`} onClick={() => setGstFilter(v)}>{l}</button>
              ))}
            </div>
          )}
          {(tab === 'bills' || tab === 'log') && (
            <div className="card overflow-x-auto p-0">
              <table className="min-w-full text-sm">
                <thead className="bg-slate-50"><tr>
                  <th className="px-4 py-3 text-left">Bill #</th>
                  <th className="px-4 py-3 text-left">Supplier Inv.</th>
                  <th className="px-4 py-3 text-left">Supplier</th>
                  <th className="px-4 py-3 text-left">Date</th>
                  <th className="px-4 py-3 text-left">Stock</th>
                  <th className="px-4 py-3 text-right">Taxable value</th>
                  <th className="px-4 py-3 text-right">GST</th>
                  <th className="px-4 py-3 text-right">Net amount</th>
                  <th className="px-4 py-3 text-right">Paid</th>
                  <th className="px-4 py-3 text-right">Due</th>
                  <th className="px-4 py-3 text-left">Status</th>
                  <th className="px-4 py-3" />
                </tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {bills.map((b) => (
                    <tr key={b.id}>
                      <td className="px-4 py-3 font-mono text-xs">{b.billNumber}</td>
                      <td className="px-4 py-3 text-slate-500">{b.supplierInvoiceNumber || '—'}</td>
                      <td className="px-4 py-3">{b.supplierName}</td>
                      <td className="px-4 py-3">{b.billDate}</td>
                      <td className="px-4 py-3">{b.stockPosted ? '✓ IN' : '—'}</td>
                      <td className="px-4 py-3 text-right text-slate-700">{money(b.taxableAmount)}</td>
                      <td className="px-4 py-3 text-right text-slate-700" title={b.isUnregistered ? 'Unregistered supplier: no GST, no input tax credit' : b.igstAmount > 0 ? `IGST ${money(b.igstAmount)}` : `CGST ${money(b.cgstAmount)} + SGST ${money(b.sgstAmount)}`}>
                        {b.isUnregistered ? <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700">Unregistered</span> : (
                          <>
                            {money(b.gstAmount)}
                            <div className="text-[11px] text-slate-400">{b.igstAmount > 0 ? 'IGST' : 'CGST + SGST'}</div>
                          </>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-semibold">{money(b.grandTotal)}</td>
                      <td className="px-4 py-3 text-right">{money(b.amountPaid)}</td>
                      <td className="px-4 py-3 text-right">{money(b.amountPayable)}</td>
                      <td className="px-4 py-3 capitalize">{b.status}</td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <button type="button" className={`${printButton} mr-2`} onClick={() => setViewDoc({ kind: 'bill', id: b.id })} data-testid={`view-bill-${b.billNumber}`}>👁 View</button>
                        {isOwner && b.status !== 'cancelled' ? <button type="button" className={`${printButton} mr-2`} onClick={() => editBill(b)} title="Edit bill (admin)">✏ Edit</button> : null}
                        {isOwner && b.status !== 'cancelled' ? (
                          <button type="button" className={`${printButton} mr-2`} onClick={() => setRegistration(b, !b.isUnregistered)} title={b.isUnregistered ? 'Supplier is registered: GST at each item rate' : 'Supplier has no GSTIN: remove GST and input credit'}>
                            {b.isUnregistered ? 'Mark registered' : 'Mark unregistered'}
                          </button>
                        ) : null}
                        <button type="button" className={printButton} onClick={() => setDocOpen({ kind: 'bill', id: b.id })}>Print / PDF</button>
                        {isOwner && b.status !== 'cancelled' ? (
                          <button
                            type="button"
                            className={`${printButton} ml-2 !text-red-600`}
                            onClick={() => deleteBill(b)}
                            disabled={b.amountPaid > 0}
                            title={b.amountPaid > 0 ? 'A payment is recorded on this bill: delete or move the payment first' : 'Delete bill (admin): stock and supplier balance are reversed'}
                            data-testid={`delete-bill-${b.billNumber}`}
                          >
                            🗑 Delete
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                  {!bills.length && <tr><td colSpan={12} className="px-4 py-8 text-center text-slate-400">No purchase bills</td></tr>}
                </tbody>
              </table>
            </div>
          )}

          {tab === 'returns' && (
            <div className="card overflow-hidden p-0">
              <table className="min-w-full text-sm">
                <thead className="bg-slate-50"><tr>
                  <th className="px-4 py-3 text-left">Debit note</th>
                  <th className="px-4 py-3 text-left">Supplier</th>
                  <th className="px-4 py-3 text-left">Date</th>
                  <th className="px-4 py-3 text-left">Against bill</th>
                  <th className="px-4 py-3 text-right">Total</th>
                  <th className="px-4 py-3" />
                </tr></thead>
                <tbody>
                  {returns.map((r) => (
                    <tr key={r.id} className="border-t border-slate-100">
                      <td className="px-4 py-3 font-mono text-xs font-semibold">{r.noteNumber || r.returnNumber}</td>
                      <td className="px-4 py-3">{r.supplierName}</td>
                      <td className="px-4 py-3">{r.returnDate}</td>
                      <td className="px-4 py-3 font-mono text-xs">{r.billNumber || <span className="font-sans text-slate-400">direct</span>}</td>
                      <td className="px-4 py-3 text-right">{money(r.grandTotal)}</td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <button type="button" className={`${printButton} mr-2`} onClick={() => setViewDoc({ kind: 'return', id: r.id })}>👁 View</button>
                        {canChangeNote(r) && <button type="button" className={`${printButton} mr-2`} onClick={() => editReturn(r)}>✏ Edit</button>}
                        <button type="button" className={printButton} onClick={() => setDocOpen({ kind: 'return', id: r.id })}>Print / PDF</button>
                        {canChangeNote(r) && (
                          <button type="button" className={`${printButton} ml-2 !text-red-600`} onClick={() => deleteReturn(r)} data-testid={`delete-note-${r.noteNumber || r.returnNumber}`}>🗑 Delete</button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {!returns.length && <tr><td colSpan={6} className="px-4 py-8 text-center text-slate-400">No debit notes</td></tr>}
                </tbody>
              </table>
            </div>
          )}

          {tab === 'ledger' && (
            <div className="space-y-4">
              <div className="flex gap-2">
                <select className="input-field max-w-md" value={ledgerSupplierId} onChange={(e) => setLedgerSupplierId(e.target.value)}>
                  <option value="">Select supplier</option>
                  {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </div>
              {ledger && (
                <div className="card overflow-hidden p-0">
                  <div className="border-b border-slate-100 px-4 py-3 text-sm">
                    Outstanding payable: <strong>{money(ledger.supplier?.outstandingPayable)}</strong>
                  </div>
                  <table className="min-w-full text-sm">
                    <thead className="bg-slate-50"><tr>
                      <th className="px-4 py-2 text-left">Date</th>
                      <th className="px-4 py-2 text-left">Type</th>
                      <th className="px-4 py-2 text-left">Reference</th>
                      <th className="px-4 py-2 text-right">Debit</th>
                      <th className="px-4 py-2 text-right">Credit</th>
                      <th className="px-4 py-2 text-right">Balance</th>
                    </tr></thead>
                    <tbody>
                      {(ledger.lines || []).map((line, i) => (
                        <tr key={i} className="border-t border-slate-100">
                          <td className="px-4 py-2">{String(line.date).slice(0, 10)}</td>
                          <td className="px-4 py-2">{line.particulars || line.description || line.type}</td>
                          <td className="px-4 py-2">{line.documentNumber || line.reference}</td>
                          <td className="px-4 py-2 text-right">{line.debit ? money(line.debit) : '—'}</td>
                          <td className="px-4 py-2 text-right">{line.credit ? money(line.credit) : '—'}</td>
                          <td className="px-4 py-2 text-right font-medium">{money(line.balance)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {tab === 'payments' && (
            <SupplierPaymentPanel
              suppliers={suppliers}
              onMessage={setMessage}
              onError={setError}
            />
          )}

          {tab === 'outstanding' && (
            <OutstandingPanel partyType="supplier" onError={setError} />
          )}

          {tab === 'statements' && (
            <div className="space-y-3">
              <select className="input-field max-w-md" value={ledgerSupplierId} onChange={(e) => setLedgerSupplierId(e.target.value)}>
                <option value="">Select supplier</option>
                {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              <PartyStatementView partyType="supplier" partyId={ledgerSupplierId} onError={setError} />
            </div>
          )}

          {tab === 'reports' && reports && (
            <div className="space-y-4">
              <div className="grid gap-4 md:grid-cols-3">
                <div className="card"><div className="text-sm text-slate-500">Bills</div><div className="text-2xl font-bold">{reports.totals.billCount}</div></div>
                <div className="card"><div className="text-sm text-slate-500">Purchase Total</div><div className="text-2xl font-bold">{money(reports.totals.purchaseTotal)}</div></div>
                <div className="card"><div className="text-sm text-slate-500">Input GST</div><div className="text-2xl font-bold">{money(reports.totals.gstTotal)}</div></div>
              </div>
              <div className="card overflow-hidden p-0">
                <table className="min-w-full text-sm">
                  <thead className="bg-slate-50"><tr>
                    <th className="px-4 py-3 text-left">Supplier</th>
                    <th className="px-4 py-3 text-right">Bills</th>
                    <th className="px-4 py-3 text-right">Purchases</th>
                    <th className="px-4 py-3 text-right">Payable</th>
                  </tr></thead>
                  <tbody>
                    {reports.bySupplier?.map((s) => (
                      <tr key={s.id} className="border-t border-slate-100">
                        <td className="px-4 py-3">{s.name}</td>
                        <td className="px-4 py-3 text-right">{s.billCount}</td>
                        <td className="px-4 py-3 text-right">{money(s.purchaseTotal)}</td>
                        <td className="px-4 py-3 text-right">{money(s.payableTotal)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      <Modal open={priceModal} title="Supplier Price List Reader" onClose={() => setPriceModal(false)} size="xl"
        footer={<><button type="button" className="btn-secondary" onClick={() => setPriceModal(false)}>Cancel</button><button type="button" className="btn-secondary" onClick={parsePriceList} disabled={saving}>Preview Match</button><button type="submit" form="price-form" className="btn-primary" disabled={saving}>Save List</button></>}>
        <form id="price-form" onSubmit={savePriceList} className="space-y-4">
          <div className="grid gap-4 md:grid-cols-2">
            <div><label className="label">Supplier *</label><select className="input-field" required value={priceForm.supplierId} onChange={(e) => setPriceForm({ ...priceForm, supplierId: e.target.value })}><option value="">Select</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
            <div><label className="label">List Name *</label><input className="input-field" required value={priceForm.name} onChange={(e) => setPriceForm({ ...priceForm, name: e.target.value })} placeholder="HALONIX Aug 2026" /></div>
          </div>
          <div><label className="label">CSV *</label><textarea className="input-field min-h-[160px] font-mono text-xs" required value={priceForm.csv} onChange={(e) => setPriceForm({ ...priceForm, csv: e.target.value })} placeholder="sku,name,barcode,rate,mrp,gst" /></div>
          {pricePreview && <p className="text-sm text-slate-600">Matched {pricePreview.matchedCount} of {pricePreview.rowCount} rows</p>}
        </form>
      </Modal>

      {returnModal && (
        <DebitNoteDialog
          onClose={() => setReturnModal(false)}
          onCreated={(note) => {
            setReturnModal(false);
            setMessage(`Debit note ${note.noteNumber} issued for ${money(note.grandTotal)}; stock reduced.`);
            loadTab();
            setDocOpen({ kind: 'return', id: note.id });
          }}
        />
      )}

      {editNote && (
        <DebitNoteDialog
          editNote={editNote}
          onClose={() => setEditNote(null)}
          onCreated={(note) => {
            setEditNote(null);
            setMessage(`Debit note ${note.noteNumber || note.returnNumber} updated: ${money(note.grandTotal)}.`);
            loadTab(true);
          }}
        />
      )}

      {viewDoc && (
        <PurchaseDocView
          key={`${viewDoc.kind}-${viewDoc.id}`}
          kind={viewDoc.kind}
          id={viewDoc.id}
          onClose={() => setViewDoc(null)}
          actions={viewActions(viewDoc.kind)}
        />
      )}

      {docOpen && (
        <DocumentDialog
          title={PURCHASE_DOCS[docOpen.kind].label}
          documentLabel={PURCHASE_DOCS[docOpen.kind].label.toLowerCase()}
          load={() => loadPurchaseDocument(docOpen.kind, docOpen.id)}
          onClose={() => setDocOpen(null)}
        />
      )}
    </RequirePermission>
  );
}
