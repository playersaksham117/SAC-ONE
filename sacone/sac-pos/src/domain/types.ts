import type { ShipTo, Transport } from './dispatch';
import type { Period } from './warranty';
/** Core SAC-POS domain types (pure — no React Native imports). */

export type PaymentMethod = 'cash' | 'upi' | 'bank' | 'credit';
export type RefundMethod = 'cash' | 'upi' | 'bank' | 'credit_note';
export type SyncState = 'pending' | 'synced' | 'review' ;

export interface Product {
  id: string;            // SACONE product id
  name: string;
  sku: string;
  barcode?: string | null;
  category?: string | null;
  brand?: string | null;
  unit: string;
  hsn?: string | null;
  gstRate: number;
  mrp: number;
  price: number;         // retail price (billed by default), GST-exclusive
  /** Minimum selling price before GST (ERP product master); null on an older server = price. */
  minPrice?: number | null;
  itemType?: 'goods' | 'service'; // services have no stock (never blocked, not on the stock screen)
  /** Warranty / guarantee from the invoice date (ERP product master). */
  warranty?: Period | null;
  guarantee?: Period | null;
  /** One line of specs, printed under the item on A4 / A5 bills and quotations. */
  shortDescription?: string | null;
  /** The product's description in the ERP (searched, not printed). */
  description?: string | null;
  onHand: number;
  available: number;     // server stock for this device's warehouse
  isActive: boolean;
  updatedAt: string;
}

export interface Customer {
  id: string;            // SACONE id, or `local-…` until synced
  code?: string | null;
  name: string;
  phone?: string | null;
  email?: string | null;
  gstin?: string | null;
  gstStateCode?: string | null;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  creditLimit: number;
  /** Days a credit bill may stay unpaid (set in the ERP); null = 30. */
  creditDays?: number | null;
  outstanding: number;
  /** Credit (udhar) allowed: the firm admin approved this customer in SACONE ERP. */
  creditApproved?: boolean;
  isActive: boolean;
  isLocal?: boolean;
  updatedAt: string;
}

export interface CartLine {
  productId: string;
  /** Set on a second line of the same product (triple tap); lines are told apart by lineKey(). */
  lineId?: string;
  name: string;
  sku: string;
  barcode?: string | null;
  hsn?: string | null;
  unit: string;
  quantity: number;
  unitPrice: number;
  listPrice: number;     // catalog price when added (to detect overrides)
  discountAmount: number;
  gstRate: number;
  /** Copied from the product when added, printed on the bill with the date it runs till. */
  warranty?: Period | null;
  guarantee?: Period | null;
  /** Serial numbers of the units sold (warranty claims), printed on the bill and synced. */
  serialNumbers?: string[];
  /** Batch the units came from (registered on a purchase bill in SACONE, or typed), printed on the bill and synced. */
  batchNumber?: string | null;
  /** Printed under the item; starts as the product's, can be typed per bill (the work done for this customer). */
  shortDescription?: string | null;
  /** What this line cost us to provide (services: this job), ₹ before GST for the whole line. */
  costAmount?: number | null;
  itemType?: 'goods' | 'service';
  /** Print the item code (SKU) in place of its name (and short description) on this bill. */
  skuOnly?: boolean;
}

export interface ComputedLine extends CartLine {
  gross: number;
  invoiceDiscountShare: number;
  taxableAmount: number;
  gstAmount: number;
  lineTotal: number;
}

export interface CartTotals {
  lines: ComputedLine[];
  subtotal: number;
  itemDiscountTotal: number;
  invoiceDiscount: number;
  taxableAmount: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  gstAmount: number;
  /** Whole-rupee rounding of the final amount (grandTotal − exact total). */
  roundOff?: number;
  grandTotal: number;
  taxSplit: 'cgst_sgst' | 'igst';
}

export interface Payment {
  method: PaymentMethod;
  amount: number;
  reference?: string | null;
}

export interface SyncMeta {
  sync: SyncState;
  serverNumber?: string | null;
  serverId?: string | null;
  syncError?: string | null;
  syncWarnings?: string[];
  syncedAt?: string | null;
}

/** Who approved a return / exchange on the phone (a user with "POS Returns – approve"). */
export interface Approval {
  userId: string;
  name: string;
  at: string;
}

export interface Sale extends SyncMeta {
  id: string;
  number: string;
  createdAt: string;
  userId: string;
  userName: string;
  customer: Pick<Customer, 'id' | 'name' | 'phone' | 'gstin' | 'gstStateCode' | 'address' | 'city' | 'state'> | null;
  totals: CartTotals;
  payments: Payment[];
  amountPaid: number;
  amountDue: number;
  tendered?: number;
  change?: number;
  /** Notes/coins counted into and out of the cash drawer for this bill. */
  cashDrawer?: { received: Record<string, number>; change: Record<string, number> };
  /** Set when this bill is the new half of an exchange: the return that paid for part of it. */
  exchange?: { returnId: string; returnNumber: string; credit: number } | null;
  notes?: string | null;
  /** Local number of the phone quotation this bill was made from (ERP marks it converted). */
  quotationNo?: string | null;
  /** Print-only: render this document as a quotation (see quotationForPrint). */
  docKind?: 'quotation';
  /** Print-only: the quotation's own terms & conditions. */
  terms?: string | null;
  validUntil?: string;
  /** The customer's purchase order (B2B), printed on the bill and synced to SACONE. */
  customerPo?: { number: string; date: string | null } | null;
  /** GST bills: transport / dispatch details and a consignee other than the buyer. */
  transport?: Transport | null;
  shipTo?: ShipTo | null;
  /** Credit bills: the date the due amount should be paid by ('YYYY-MM-DD'). */
  dueDate?: string | null;
  /** 'quick' = Quick Bill (walk-in / unregistered customer, own number series; still a GST invoice). */
  series?: 'quick' | null;
  returned: Record<string, number>;   // productId → qty returned
  /** The bill was cancelled in the ERP after it synced. */
  cancelledInErp?: boolean;
  /** Made in the ERP ('erp') or on another terminal ('terminal'), pulled for viewing / returns / dues. */
  origin?: 'erp' | 'terminal';
}

/** A quotation made on this phone (Sale / Quotation toggle); synced to SACONE quotations. */
export interface Quotation extends SyncMeta {
  id: string;
  number: string;
  createdAt: string;
  userId: string;
  userName: string;
  customer: Pick<Customer, 'id' | 'name' | 'phone' | 'gstin' | 'gstStateCode' | 'address' | 'city' | 'state'> | null;
  totals: CartTotals;
  validUntil: string; // YYYY-MM-DD
  notes?: string | null;
  /** Terms & conditions, one per line; none = the firm's usual quotation terms. */
  terms?: string | null;
  status: 'open' | 'converted';
  convertedSaleId?: string | null;
  /** Made in the ERP (or another terminal) and pulled; its ERP status (draft / sent / accepted / converted). */
  origin?: 'erp';
  erpStatus?: string;
  customerPo?: { number: string; date: string | null } | null;
}

export interface ReturnLine {
  productId: string;
  sku: string;
  name: string;
  quantity: number;
  amount: number;
}

export interface SaleReturn extends SyncMeta {
  id: string;
  number: string;
  saleId: string;
  saleNumber: string;
  createdAt: string;
  userId: string;
  userName: string;
  lines: ReturnLine[];
  refundMethod: RefundMethod;
  reason: string;
  total: number;
  /** 'exchange': the value goes into a new bill instead of back to the customer. */
  type?: 'return' | 'exchange';
  approvedBy?: Approval | null;
}

export interface CustomerPayment extends SyncMeta {
  id: string;
  number: string;
  createdAt: string;
  userId: string;
  userName: string;
  customerId: string;
  customerName: string;
  customerPhone?: string | null;
  invoiceNumber?: string | null;
  amount: number;
  method: Exclude<PaymentMethod, 'credit'>;
  reference?: string | null;
  notes?: string | null;
}

export interface HeldBill {
  id: string;
  createdAt: string;
  label: string;
  lines: CartLine[];
  customerId: string | null;
  invoiceDiscount: number;
}
