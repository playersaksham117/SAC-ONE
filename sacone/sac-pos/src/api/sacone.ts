import { request } from './client';
import type { PayBank } from '../domain/upi';
import type { ServerQuotation, ServerSale, ServerSaleStatus } from '../domain/serverSale';

/** Typed calls to SACONE. Auth → ERP session; everything else → device sync key (/api/v1/sync). */

export interface DeviceConfig {
  baseUrl: string;
  deviceKey: string;
  deviceId: string;
}

export interface CompanyInfo {
  businessName?: string | null;
  gstNumber?: string | null;
  gstStateCode?: string | null;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  phone?: string | null;
}

/** Delivery challan (goods out without a sale: on approval, job work, sample); made in the ERP or here. */
/** Ageing buckets: days past the due date (no due date: the bill date). */
export type AgeingBucket = 'current' | '1-30' | '31-60' | '61-90' | '91-180' | '180+';
/** One customer's open bills by age, as the ERP statement shows them (as of today). */
export interface CustomerAgeing {
  asOf: string;
  buckets: { key: AgeingBucket; amount: number; count: number }[];
  total: number;
  overdueTotal: number;
  oldestDaysOverdue: number;
  items: { id: string; number: string; date: string; dueDate: string | null; amount: number; paid: number; due: number; daysOverdue: number; bucket: AgeingBucket }[];
  firmName: string;
}
/** Every customer's dues in short, by customer id. */
export interface CustomersAgeing {
  asOf: string;
  customers: Record<string, { total: number; overdue: number; oldestDaysOverdue: number; bills: number; buckets: Record<AgeingBucket, number> }>;
}
export type ReminderTone = 'friendly' | 'firm' | 'final';

export type ChallanPurpose = 'approval' | 'job_work' | 'sample' | 'other';
export type ChallanStatus = 'open' | 'returned' | 'invoiced' | 'kept' | 'cancelled';
export interface DeliveryChallan {
  id: string;
  challanNumber: string;
  challanDate: string;
  purpose: ChallanPurpose;
  purposeLabel: string;
  customerId: string | null;
  partyName: string;
  partyAddress: string | null;
  partyGstin: string | null;
  partyPhone: string | null;
  warehouseName: string | null;
  status: ChallanStatus;
  closedAt: string | null;
  closeNote: string | null;
  invoiceNumber: string | null;
  vehicleNumber: string | null;
  notes: string | null;
  totalValue: number;
  totalQuantity: number;
  createdByName: string | null;
  createdAt: string;
  items: { productId: string; productName: string; sku: string | null; hsnCode: string | null; quantity: number; unit: string | null; rate: number; value: number; description: string | null }[];
}
export interface NewChallan {
  userId: string;
  purpose: ChallanPurpose;
  customerId?: string | null;
  partyName?: string;
  partyPhone?: string;
  partyAddress?: string;
  vehicleNumber?: string;
  notes?: string;
  items: { productId: string; quantity: number; rate: number; description?: string | null }[];
}

export interface PingResult {
  message: string;
  serverTime: string;
  device: { id: string; code: string; name: string };
  warehouse: { id: string; code: string; name: string } | null;
  company: CompanyInfo | null;
  settings: {
    invoicePrefix: string; allowNegativeStock: boolean;
    invoice?: {
      layout?: 'classic' | 'modern'; copyLabel?: string; bankDetails?: string; terms?: string; declaration?: string;
      /** Usual terms on a quotation (one per line); older servers send none. */
      quotationTerms?: string;
      /** The terminal's bank (else the firm's default) for "Our Bankers" and the UPI pay QR. */
      bank?: PayBank | null;
      /** Settings → Invoice printing → UPI QR for Quick Bills (null = same as bank). */
      quickBank?: PayBank | null;
      /** Settings → Invoice printing: print the UPI QR on bills / show the scan-to-pay QR here. */
      printUpiQr?: boolean;
      posUpiQr?: boolean;
      /** 'uploaded' = show the firm's own QR image; 'generated' = QR from the UPI ID. */
      upiQrSource?: 'generated' | 'uploaded';
      /** Signature & stamp: whether to print them and the version of the images (fetched separately). */
      signStamp?: { print?: boolean; hasSign?: boolean; hasStamp?: boolean; version?: string | null };
    };
    /** Registered firms' addresses (the group's own shops / branches) for the Ship To picker. */
    shipToAddresses?: { firmId: string; name: string; address: string; city: string; state: string; stateCode: string; gstin: string; phone: string }[];
    /** ERP → Settings → Barcode labels (default size, details on each label, footer). */
    labels?: { size?: string | null; fields?: string | null; footer?: string | null; businessName?: string };
    /** Cash drawer on the receipt printer at the SACONE PC (older servers send none). */
    cashDrawer?: { enabled: boolean; autoOpen: boolean; countNotes: boolean };
  };
}

export interface CashDrawerOpen {
  userId: string;
  reason: 'sale' | 'manual';
  billRef?: string;
  cashAmount?: number;
  tendered?: number;
  change?: number;
  received?: Record<string, number>;
  changeNotes?: Record<string, number>;
}

export interface LoginResult {
  token: string;
  expiresAt: string;
  user: { id: string; email: string; fullName: string; roleName: string; roleSlug: string };
  permissions: string[];
}

export interface PushResult {
  message: string;
  received: number;
  applied: number;
  duplicate: number;
  failed: number;
  results: { ref: string | null; status: string; stored: boolean; id?: string | null; number?: string | null; error?: string; errorCode?: string; warnings?: { code: string; message: string }[] }[];
}

export interface ServerProduct {
  uuid: string; name: string; sku: string; barcode: string | null; category: string | null; brand: string | null;
  warranty_value?: number | null; warranty_unit?: string | null; guarantee_value?: number | null; guarantee_unit?: string | null;
  short_description?: string | null;
  description?: string | null;
  unit: string; hsn: string | null; gst_rate: number; mrp: number; selling_price: number; min_selling_price?: number; item_type?: 'goods' | 'service';
  current_stock: number; available_stock: number; is_active: boolean; approval_status?: string; updated_at: string;
}

export interface ServerCustomer {
  uuid: string; code: string; name: string; phone: string | null; email: string | null; gstin: string | null;
  gst_state_code: string | null; address: string | null; city: string | null; state: string | null;
  credit_limit: number; credit_days?: number | null; outstanding: number; credit_approved?: boolean; is_active: boolean; updated_at: string;
}

export interface Page {
  page: number; limit: number; total: number; has_more: boolean; server_time: string;
}

export interface StaffStatus {
  id: string; exists: boolean; isActive: boolean; fullName?: string; email?: string; roleName?: string; permissions: string[];
  /** When the ERP last set this person's SAC-POS PIN (null = no PIN): a change means sign in again. */
  pinSetAt?: string | null;
}

/** Warranty Check result (SACONE ERP invoices). */
export interface WarrantyPeriod { period: string; till: string; daysLeft: number; active: boolean }
export interface WarrantyCheck {
  query: string; today: string;
  results: {
    saleId: string; invoiceNumber: string; date: string; branch?: string | null; status: string; customerName: string | null; customerPhone: string | null; matchedSerial: string | null;
    matchedBatch?: string | null;
    lines: {
      itemId: string; productName: string; sku: string; quantity: number; quantityReturned: number; serials: string[]; warranty: WarrantyPeriod | null; guarantee: WarrantyPeriod | null;
      batchNumber?: string | null; batch?: BatchOrigin | null;
    }[];
  }[];
  /** Batches matching the search (where they came from, sold / left); older servers send none. */
  batches?: BatchInfo[];
}
/** Purchase bills a batch came in on. */
export interface BatchBill { billId: string; billNumber: string; supplierInvoiceNumber: string | null; date: string; supplierName: string | null; quantity: number }
export interface BatchOrigin { registered: boolean; bills: BatchBill[]; received?: number; sold?: number }
export interface BatchInfo {
  productId: string; productName: string; sku: string; batchNumber: string; registered: boolean;
  received: number; sold: number; balance: number | null; bills: BatchBill[];
}
/** A registered batch of a product, to pick on a bill line. */
export interface ProductBatch { batchNumber: string; received: number; sold: number; balance: number; firstReceived: string | null }


/** Long-poll result: `changed` once data this terminal pulls was written on the server. */
export interface ChangeFeed {
  changed: boolean; seq: number; tables: string[]; reset?: boolean;
}

/** A SAC-POS release the shop server holds (built by GitHub Actions). */
export interface AppRelease {
  versionName: string; versionCode: number; size: number; sha256: string; notes: string; publishedAt: string; tag: string;
}

/** This app's real version, so ERP → POS Devices shows what each phone / browser runs. */
let appVersionHeader: string | null = null;
function appVersion(): string {
  if (appVersionHeader) return appVersionHeader;
  let name = '';
  let build = '';
  let platform = 'web';
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { Platform } = require('react-native');
    platform = Platform.OS;
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const Application = require('expo-application');
    name = Application.nativeApplicationVersion ?? '';
    build = Application.nativeBuildVersion ?? '';
  } catch { /* tests / web without the native module */ }
  if (!name) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      name = require('expo-constants').default?.expoConfig?.version ?? '';
    } catch { /* ignore */ }
  }
  appVersionHeader = `sac-pos/${name || 'unknown'}${build ? ` (${build})` : ''} ${platform}`;
  return appVersionHeader;
}

export const deviceHeaders = (c: DeviceConfig) => ({
  'X-API-Key': c.deviceKey,
  'X-Device-Id': c.deviceId,
  'X-App-Version': appVersion(),
  'X-Device-Platform': 'sac-pos',
});


/** Exchange a pairing code (ERP → POS Devices → Connect a device) for the terminal's new key; no key needed. */
export const pairWithCode = (baseUrl: string, code: string, deviceId: string) =>
  request<{ syncKey: string; device: { id: string; code: string; name: string } }>(baseUrl, '/api/v1/sync/pair', { method: 'POST', body: { code, deviceId } });

export const sync = {
  /** Staff sign-in on this terminal: Login ID or email + the PIN set in ERP → Users. */
  login: (c: DeviceConfig, identifier: string, pin: string) =>
    request<LoginResult & { pinSetAt: string }>(c.baseUrl, '/api/v1/sync/login', { method: 'POST', body: { identifier: identifier.trim(), pin }, headers: deviceHeaders(c) }),

  ping: (c: DeviceConfig) => request<PingResult>(c.baseUrl, '/api/v1/sync/ping', { method: 'POST', body: {}, headers: deviceHeaders(c) }),

  staff: (c: DeviceConfig, ids: string[]) =>
    request<{ staff: StaffStatus[] }>(c.baseUrl, '/api/v1/sync/staff', { query: { ids: ids.join(',') }, headers: deviceHeaders(c) }),

  push: (c: DeviceConfig, kind: 'sales' | 'returns' | 'payments' | 'customers' | 'quotations', records: unknown[]) =>
    request<PushResult>(c.baseUrl, `/api/v1/sync/push/${kind}`, {
      method: 'POST', body: { [kind]: records }, headers: deviceHeaders(c), timeoutMs: 60000,
    }),

  products: (c: DeviceConfig, since: string, page: number) =>
    request<Page & { products: ServerProduct[]; all_total?: number }>(c.baseUrl, '/api/v1/sync/products', {
      query: { since, page, limit: 500 }, headers: deviceHeaders(c), timeoutMs: 60000,
    }),

  customers: (c: DeviceConfig, since: string, page: number) =>
    request<Page & { customers: ServerCustomer[]; all_total?: number }>(c.baseUrl, '/api/v1/sync/customers', {
      query: { since, page, limit: 500 }, headers: deviceHeaders(c), timeoutMs: 60000,
    }),

  /** Just these customers as they are now (an older server answers with none: `since` is in the future). */
  customersById: (c: DeviceConfig, ids: string[]) =>
    request<Page & { customers: ServerCustomer[] }>(c.baseUrl, '/api/v1/sync/customers', {
      query: { ids: ids.join(','), since: '9999-12-31T00:00:00.000Z', page: 1, limit: 50 }, headers: deviceHeaders(c), timeoutMs: 15000,
    }),

  /** The uploaded UPI QR image of this terminal's bank (only fetched when its version changes). */
  upiQr: (c: DeviceConfig, series?: 'quick') =>
    request<{ accountId: string | null; version: string | null; image: string | null }>(c.baseUrl, '/api/v1/sync/upi-qr', { headers: deviceHeaders(c), timeoutMs: 30000, query: series ? { series } : undefined }),

  /** Open the cash drawer on the receipt printer at the SACONE PC; 'sale' carries the counted cash. */
  openCashDrawer: (c: DeviceConfig, body: CashDrawerOpen) =>
    request<{ opened: boolean; id: string }>(c.baseUrl, '/api/v1/sync/cash-drawer/open', { method: 'POST', body, headers: deviceHeaders(c), timeoutMs: 20000 }),

  /** Registered batches of a product (received on purchase bills), for the batch box on a bill line. */
  batches: (c: DeviceConfig, productId: string) =>
    request<{ productId: string; batches: ProductBatch[] }>(c.baseUrl, '/api/v1/sync/batches', { query: { product_id: productId }, headers: deviceHeaders(c) }),
  /** Warranty Check: invoice number or a unit's serial number. */
  warranty: (c: DeviceConfig, q: string) =>
    request<WarrantyCheck>(c.baseUrl, '/api/v1/sync/warranty', { query: { q }, headers: deviceHeaders(c) }),

  /** The firm's signature and stamp images (only fetched when their version changes). */
  signStamp: (c: DeviceConfig) =>
    request<{ version: string | null; signImage: string | null; stampImage: string | null }>(c.baseUrl, '/api/v1/sync/sign-stamp', { headers: deviceHeaders(c), timeoutMs: 30000 }),

  /** productId → minimum selling price (before GST, after discounts). Full list every sync. */
  minPrices: (c: DeviceConfig) =>
    request<{ prices: Record<string, number> }>(c.baseUrl, '/api/v1/sync/min-prices', { headers: deviceHeaders(c) }),

  /** The ERP's current copy of bills this phone synced (refs = the phone's bill numbers). */
  currentSales: (c: DeviceConfig, refs: string[]) =>
    request<{ sales: ServerSaleStatus[] }>(c.baseUrl, '/api/v1/sync/sales/current', {
      method: 'POST', body: { refs }, headers: deviceHeaders(c), timeoutMs: 60000,
    }),

  /**
   * Bills and quotations made in the ERP or on other terminals that `userId` may see
   * (null = not allowed by their ERP role). Last 30 days, plus quotations still open.
   */
  documents: (c: DeviceConfig, userId: string) =>
    request<{ sales: (ServerSale & { source: 'erp' | 'terminal' | 'this_terminal'; phoneRef?: string | null; createdBy: string | null })[] | null; quotations: ServerQuotation[] | null }>(
      c.baseUrl, '/api/v1/sync/documents', { query: { userId, days: 30 }, headers: deviceHeaders(c), timeoutMs: 60000 },
    ),

  /** Delivery challans (online only: the ERP numbers them and takes the stock out at once). */
  challans: (c: DeviceConfig, userId: string, q: { status?: string; search?: string } = {}) =>
    request<{ items: DeliveryChallan[]; total: number }>(c.baseUrl, '/api/v1/sync/challans', { query: { userId, ...q }, headers: deviceHeaders(c), timeoutMs: 30000 }),
  challan: (c: DeviceConfig, userId: string, id: string) =>
    request<DeliveryChallan>(c.baseUrl, `/api/v1/sync/challans/${encodeURIComponent(id)}`, { query: { userId }, headers: deviceHeaders(c) }),
  createChallan: (c: DeviceConfig, body: NewChallan) =>
    request<DeliveryChallan>(c.baseUrl, '/api/v1/sync/challans', { method: 'POST', body, headers: deviceHeaders(c), timeoutMs: 30000 }),
  /** Close: returned (stock back), invoiced (billed on SAC-POS; give the bill number), kept, or cancelled. */
  closeChallan: (c: DeviceConfig, id: string, body: { userId: string; as: 'returned' | 'invoiced' | 'kept' | 'cancelled'; invoiceNumber?: string; note?: string }) =>
    request<DeliveryChallan>(c.baseUrl, `/api/v1/sync/challans/${encodeURIComponent(id)}/close`, { method: 'POST', body, headers: deviceHeaders(c), timeoutMs: 30000 }),

  /** Customer dues by age (online only; staff who may collect payments or see sales). */
  customerAgeing: (c: DeviceConfig, userId: string, customerId: string) =>
    request<CustomerAgeing>(c.baseUrl, `/api/v1/sync/customers/${encodeURIComponent(customerId)}/ageing`, { query: { userId }, headers: deviceHeaders(c), timeoutMs: 20000 }),
  customersAgeing: (c: DeviceConfig, userId: string) =>
    request<CustomersAgeing>(c.baseUrl, '/api/v1/sync/customers/ageing', { query: { userId }, headers: deviceHeaders(c), timeoutMs: 30000 }),
  /** Notes a sent payment reminder on the customer's CRM timeline (and a follow-up), when the staff may. */
  logReminder: (c: DeviceConfig, customerId: string, body: { userId: string; channel: 'whatsapp' | 'sms' | 'share'; tone: ReminderTone; amount: number; followUpDate?: string }) =>
    request<{ logged: boolean; followUp: string | null }>(c.baseUrl, `/api/v1/sync/customers/${encodeURIComponent(customerId)}/reminder`, { method: 'POST', body, headers: deviceHeaders(c) }),

  /** The newest SAC-POS app on the shop server (null when it has none yet). */
  appLatest: (c: DeviceConfig) =>
    request<{ latest: AppRelease | null }>(c.baseUrl, '/api/v1/sync/app/latest', { headers: deviceHeaders(c) }),

  /** Waits up to `wait` seconds for a catalogue / stock / customer / staff change. */
  changes: (c: DeviceConfig, since: number | undefined, wait = 25) =>
    request<ChangeFeed>(c.baseUrl, '/api/v1/sync/changes', {
      query: { since, wait }, headers: deviceHeaders(c), timeoutMs: (wait + 10) * 1000,
    }),
};
