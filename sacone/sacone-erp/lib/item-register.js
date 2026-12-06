/**
 * Item-wise sales / purchase register CSV: one row per bill line with the firm, the bill, the
 * party, product, HSN, quantity, rate, discount, taxable value, CGST / SGST / IGST and totals.
 * Rows come from /api/pos/sales/item-lines and /api/purchases/bills/item-lines.
 */
const firmCols = [
  { label: 'Firm', value: (r) => r.firmName },
  { label: 'Firm GSTIN', value: (r) => r.firmGstin },
];
const lineCols = [
  { label: 'Supply', value: (r) => r.supply },
  { label: 'Line', value: (r) => r.line },
  { label: 'Item', value: (r) => r.item },
  { label: 'SKU', value: (r) => r.sku },
  { label: 'HSN', value: (r) => r.hsn },
  { label: 'Qty', value: (r) => r.quantity },
  { label: 'Unit', value: (r) => r.unit },
  { label: 'Rate', value: (r) => r.rate },
  { label: 'Discount %', value: (r) => r.discountPercent },
  { label: 'Discount', value: (r) => r.discountAmount },
  { label: 'Taxable value', value: (r) => r.taxable },
  { label: 'GST %', value: (r) => r.gstPercent },
  { label: 'CGST', value: (r) => r.cgst },
  { label: 'SGST', value: (r) => r.sgst },
  { label: 'IGST', value: (r) => r.igst },
  { label: 'Total GST', value: (r) => r.gst },
  { label: 'Line amount', value: (r) => r.amount },
];
const billCols = [
  { label: 'Bill taxable', value: (r) => r.billTaxable },
  { label: 'Bill GST', value: (r) => r.billGst },
  { label: 'Bill total', value: (r) => r.billTotal },
  { label: 'Paid', value: (r) => r.paid },
  { label: 'Due', value: (r) => r.due },
];

export const SALES_ITEM_COLUMNS = [
  ...firmCols,
  { label: 'Invoice', value: (r) => r.number },
  { label: 'Date', value: (r) => r.date },
  { label: 'Type', value: (r) => r.type },
  { label: 'Customer', value: (r) => r.party },
  { label: 'Customer GSTIN', value: (r) => r.partyGstin },
  { label: 'Customer state', value: (r) => r.partyState },
  ...lineCols.slice(0, 3),
  { label: 'Short description', value: (r) => r.description },
  ...lineCols.slice(3),
  { label: 'Bill discount', value: (r) => r.billDiscount },
  ...billCols,
];

export const PURCHASE_ITEM_COLUMNS = [
  ...firmCols,
  { label: 'Bill #', value: (r) => r.number },
  { label: 'Supplier invoice', value: (r) => r.supplierInvoice },
  { label: 'Bill date', value: (r) => r.date },
  { label: 'Supplier', value: (r) => r.party },
  { label: 'Supplier GSTIN', value: (r) => r.partyGstin },
  { label: 'Supplier state', value: (r) => r.partyState },
  ...lineCols.slice(0, 7),
  { label: 'Batch', value: (r) => r.batch },
  ...lineCols.slice(7),
  ...billCols,
];

/** File-name-safe firm name ("SARTHI ENTERPRISES" -> "sarthi-enterprises"). */
export const firmSlug = (rows) => String(rows[0]?.firmName || 'firm').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
