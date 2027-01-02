import { warrantyService } from '../services/warranty.js';
import { batchService } from '../services/batches.js';
import { signStampForPrint } from '../services/pos.js';
import { posPins } from '../services/pos-pins.js';
import { authService } from '../services/index.js';
import { AppError } from '../core/http.js';
import { Router } from 'express';
import { asyncHandler, sendSuccess } from '../core/http.js';
import { authenticate } from '../middleware/auth.js';
import { authenticateDevice } from '../middleware/device-auth.js';
import { posSyncService, posDeviceAdminService } from '../services/pos-sync.js';
import { currentSeq, waitForChange } from '../realtime/change-feed.js';
import { currentFirmId } from '../database/context.js';
import { serverAddresses } from '../core/server-addresses.js';
import { attendanceService } from '../services/attendance.js';
import { appUpdateService, staffAppUpdateService } from '../services/app-updates.js';
import { signInLimit } from '../core/login-guard.js';
import { posPairing } from '../services/pos-pairing.js';
import { cashDrawerService } from '../services/cash-drawer.js';
import { deliveryChallanService } from '../services/delivery-challans.js';
import { allCustomersAgeing, customerAgeing } from '../services/party-statements.js';
import { crmService } from '../services/crm.js';

/** Tables behind what a terminal pulls (catalogue, stock, customers, staff, settings). */
const POS_PULL_TABLES = new Set([
  'products', 'categories', 'brands', 'units', 'stock_levels', 'location_stock_levels',
  'customers', 'users', 'roles', 'role_permissions', 'pos_users', 'system_settings',
  'companies', 'warehouses', 'min_selling_prices',
  // bills and quotations made or edited in the ERP: the phone refreshes its copies
  'pos_sales', 'pos_quotations',
]);

/* ───────────── Terminal-facing: /api/v1/sync (device key auth) ───────────── */

/**
 * SAC-POS connects with the short pairing code from ERP → POS Devices (no key yet, so this is
 * mounted before the device-key check): returns the terminal's new key for this device.
 */
export const posPairRouter = Router();
posPairRouter.post('/', signInLimit, asyncHandler(async (req, res) => {
  sendSuccess(res, posPairing.exchange(req.body?.code, req.body?.deviceId || req.headers['x-device-id'], req));
}));

/**
 * Install SAC-POS on a phone from the shop network (no key yet): the newest APK this server holds.
 * The APK holds no secrets; phones open it from the QR in ERP → POS Devices → Install on a phone.
 */
export const appInstallRouter = Router();
appInstallRouter.get('/', asyncHandler(async (req, res) => {
  sendSuccess(res, appUpdateService.latest());
}));
appInstallRouter.get('/sac-pos.apk', asyncHandler(async (req, res) => {
  const { file, name, size } = appUpdateService.apkFile();
  res.setHeader('Content-Type', 'application/vnd.android.package-archive');
  res.setHeader('Content-Length', String(size));
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.sendFile(file);
}));

/**
 * SACONE Staff app: the newest version this server holds (the app checks it to offer "Update"),
 * and the APK itself (first install from the QR in ERP → Employees & Payroll, or the in-app update).
 */
appInstallRouter.get('/staff', asyncHandler(async (req, res) => {
  sendSuccess(res, staffAppUpdateService.latest());
}));
appInstallRouter.get('/sacone-staff.apk', asyncHandler(async (req, res) => {
  const { file, name, size } = staffAppUpdateService.apkFile(req.query.versionCode);
  res.setHeader('Content-Type', 'application/vnd.android.package-archive');
  res.setHeader('Content-Length', String(size));
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.sendFile(file);
}));

export const posSyncRouter = Router();
posSyncRouter.use(authenticateDevice());

const ping = asyncHandler(async (req, res) => sendSuccess(res, posSyncService.ping(req.device, req)));
posSyncRouter.get('/ping', ping);
posSyncRouter.post('/ping', ping);
posSyncRouter.get('/bootstrap', ping);
/** The firm's signature and stamp images, fetched by phones only when their version changes. */
posSyncRouter.get('/sign-stamp', asyncHandler(async (req, res) => {
  sendSuccess(res, signStampForPrint());
}));
posSyncRouter.get('/upi-qr', asyncHandler(async (req, res) => {
  sendSuccess(res, posSyncService.upiQrImage(req.device, String(req.query.series || '')));
}));

posSyncRouter.post('/push', asyncHandler(async (req, res) => {
  sendSuccess(res, posSyncService.pushAll(req.device, req.body || {}, req));
}));
posSyncRouter.post('/push/sales', asyncHandler(async (req, res) => {
  sendSuccess(res, posSyncService.pushSales(req.device, req.body || {}, req));
}));
posSyncRouter.post('/push/returns', asyncHandler(async (req, res) => {
  sendSuccess(res, posSyncService.pushReturns(req.device, req.body || {}, req));
}));
posSyncRouter.post('/push/payments', asyncHandler(async (req, res) => {
  sendSuccess(res, posSyncService.pushPayments(req.device, req.body || {}, req));
}));
posSyncRouter.post('/push/quotations', asyncHandler(async (req, res) => {
  sendSuccess(res, posSyncService.pushQuotations(req.device, req.body || {}, req));
}));
/** The ERP's current copy of this phone's synced bills (edited / cancelled in the ERP). */
posSyncRouter.post('/sales/current', asyncHandler(async (req, res) => {
  sendSuccess(res, posSyncService.currentSales(req.device, req.body || {}));
}));
posSyncRouter.post('/push/customers', asyncHandler(async (req, res) => {
  sendSuccess(res, posSyncService.pushCustomers(req.device, req.body || {}, req));
}));
posSyncRouter.post('/push/stock-events', asyncHandler(async (req, res) => {
  sendSuccess(res, posSyncService.pushStockEvents(req.device, req.body || {}, req));
}));
posSyncRouter.post('/push/products', asyncHandler(async (req, res) => {
  sendSuccess(res, posSyncService.pushProducts(req.device, req.body || {}, req));
}));

/**
 * Long-poll for real-time pulls: resolves as soon as data a terminal pulls changes
 * (or after `wait` seconds with changed=false). Send back the returned `seq` as `since`.
 */
posSyncRouter.get('/changes', asyncHandler(async (req, res) => {
  const since = Number.parseInt(req.query.since, 10);
  const wait = Math.min(Math.max(Number.parseInt(req.query.wait, 10) || 25, 0), 30);
  const event = await waitForChange({
    since: Number.isFinite(since) ? since : currentSeq(),
    tables: POS_PULL_TABLES,
    firmId: currentFirmId(),
    timeoutMs: wait * 1000,
  });
  if (res.destroyed) return;
  sendSuccess(res, event
    ? { changed: true, seq: event.seq, tables: event.tables, reset: Boolean(event.reset) }
    : { changed: false, seq: currentSeq(), tables: [] });
}));

posSyncRouter.get('/products', asyncHandler(async (req, res) => {
  sendSuccess(res, posSyncService.pullProducts(req.device, req.query));
}));
posSyncRouter.get('/products/pending-count', asyncHandler(async (req, res) => {
  sendSuccess(res, posSyncService.pendingProductCount(req.device, req.query));
}));
posSyncRouter.post('/products/ack', asyncHandler(async (req, res) => {
  sendSuccess(res, posSyncService.acknowledge(req.device, req.body, 'products'));
}));
/** No separate minimum prices: the selling price is the minimum. Older phones still ask, so answer with none. */
posSyncRouter.get('/min-prices', asyncHandler(async (req, res) => {
  sendSuccess(res, { prices: {} });
}));

/**
 * Staff sign-in on a paired terminal: Login ID or email + the PIN set in ERP → Users.
 * Only staff who may open this terminal's firm and use the POS terminal get a session.
 */
posSyncRouter.post('/login', signInLimit, asyncHandler(async (req, res) => {
  const { userRow, pinSetAt } = posPins.verify(req.body?.identifier, req.body?.pin);
  const staff = posSyncService.staffStatus(req.device, { ids: userRow.id }).staff[0];
  if (!staff?.isActive) throw new AppError('You do not have access to this firm in SACONE. Ask the owner to add it in Users → Edit.', 403, 'FIRM_FORBIDDEN');
  if (!staff.permissions.includes('pos.terminal.view')) throw new AppError('Your ERP role does not allow POS access (needs "POS Terminal – view").', 403, 'FORBIDDEN');
  const session = authService.openSession(userRow, req, { firmId: currentFirmId(), method: 'pos_pin' });
  sendSuccess(res, { ...session, pinSetAt });
}));

/** Registered batches of a product (received on purchase bills), for the batch box on a bill line. */
posSyncRouter.get('/batches', asyncHandler(async (req, res) => {
  sendSuccess(res, batchService.forProduct(String(req.query.product_id || req.query.productId || '')));
}));

/** Warranty Check from the terminal: invoice, serial or batch number. */
posSyncRouter.get('/warranty', asyncHandler(async (req, res) => {
  sendSuccess(res, warrantyService.lookup(req.query.q));
}));

/** Attendance from the terminal for the signed-in staff member: action 'in' | 'out' | 'status'. */
posSyncRouter.post('/attendance', asyncHandler(async (req, res) => {
  const userId = String(req.body?.userId || '');
  const staff = posSyncService.staffStatus(req.device, { ids: userId }).staff[0];
  sendSuccess(res, attendanceService.posPunch(staff, String(req.body?.action || 'status')));
}));

/** Open the cash drawer on the receipt printer: a cash bill ('sale', with the counted notes) or the button ('manual'). */
posSyncRouter.post('/cash-drawer/open', asyncHandler(async (req, res) => {
  const userId = String(req.body?.userId || '');
  const staff = userId ? posSyncService.staffStatus(req.device, { ids: userId }).staff[0] : null;
  sendSuccess(res, await cashDrawerService.openFromTerminal(req.device, staff && { ...staff, id: userId }, req.body || {}));
}));

/**
 * Delivery challans from the terminal (goods out without a sale: on approval, job work, sample).
 * Online only: the ERP gives the challan its number and takes the stock out at once. Acts as the
 * signed-in staff member (?userId= / body.userId) with their ERP role's permissions.
 */
function challanActor(req) {
  const userId = String(req.body?.userId || req.query.userId || '');
  const staff = userId ? posSyncService.staffStatus(req.device, { ids: userId }).staff[0] : null;
  if (!staff?.isActive) throw new AppError('Sign in on SAC-POS again: this staff member may not use this terminal', 403);
  const perms = staff.permissions;
  const has = (key) => perms.includes('*') || perms.includes(key);
  return { actor: { user: { id: userId, fullName: staff.fullName, email: staff.email || '' }, permissions: perms }, has };
}
/**
 * Customer dues by age (same as the ERP statement), for staff who may collect payments or see
 * sales. A payment reminder sent from the terminal is noted on the customer's CRM timeline (with
 * an optional follow-up) when the staff member may add CRM activity.
 */
function duesActor(req) {
  const { actor, has } = challanActor(req);
  if (!has('parties.customer_receipts.create') && !has('pos.sales.view') && !has('parties.customers.view')) {
    throw new AppError('Not allowed to see customer dues', 403);
  }
  return { actor: { ...actor, permissions: ['parties.customers.view'] }, has, staff: actor };
}
posSyncRouter.get('/customers/ageing', asyncHandler(async (req, res) => {
  sendSuccess(res, allCustomersAgeing(duesActor(req).actor));
}));
posSyncRouter.get('/customers/:id/ageing', asyncHandler(async (req, res) => {
  sendSuccess(res, customerAgeing(req.params.id, duesActor(req).actor));
}));
posSyncRouter.post('/customers/:id/reminder', asyncHandler(async (req, res) => {
  const { has, staff } = duesActor(req);
  if (!has('crm.activities.create')) return sendSuccess(res, { logged: false });
  const b = req.body || {};
  const channel = ['whatsapp', 'sms', 'share'].includes(b.channel) ? b.channel : 'whatsapp';
  const tone = ['friendly', 'firm', 'final'].includes(b.tone) ? b.tone : 'friendly';
  const amount = Math.max(Number(b.amount) || 0, 0).toFixed(2);
  const who = { ...staff, permissions: ['crm.activities.create', 'crm.activities.view'] };
  crmService.addActivity({ customerId: req.params.id, kind: channel === 'whatsapp' ? 'whatsapp' : 'call', notes: `Payment reminder (${tone}) sent from SAC-POS by ${channel}: ₹${amount}` }, who);
  let followUp = null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(b.followUpDate || ''))) {
    crmService.addFollowUp({ customerId: req.params.id, kind: 'call', dueDate: b.followUpDate, purpose: `Payment follow-up: ₹${amount}` }, who);
    followUp = b.followUpDate;
  }
  sendSuccess(res, { logged: true, followUp });
}));
posSyncRouter.get('/challans', asyncHandler(async (req, res) => {
  const { actor, has } = challanActor(req);
  if (!has('pos.sales.view') && !has('pos.sales.create')) throw new AppError('Not allowed to see delivery challans', 403);
  const own = has('pos.sales.view') ? {} : { createdBy: actor.user.id };
  const filters = { ...own, status: req.query.status, search: req.query.search, limit: req.query.limit || 100 };
  sendSuccess(res, deliveryChallanService.list(filters, { ...actor, permissions: ['pos.sales.view'] }));
}));
posSyncRouter.get('/challans/:id', asyncHandler(async (req, res) => {
  const { actor, has } = challanActor(req);
  if (!has('pos.sales.view') && !has('pos.sales.create')) throw new AppError('Not allowed to see delivery challans', 403);
  const challan = deliveryChallanService.get(req.params.id, { ...actor, permissions: ['pos.sales.view'] });
  if (!has('pos.sales.view') && challan.createdBy !== actor.user.id) throw new AppError('Delivery challan not found', 404);
  sendSuccess(res, challan);
}));
posSyncRouter.post('/challans', asyncHandler(async (req, res) => {
  const { actor } = challanActor(req);
  const { userId, ...data } = req.body || {};
  sendSuccess(res, deliveryChallanService.create({ ...data, warehouseId: req.device.warehouseId }, actor, req), 201);
}));
posSyncRouter.post('/challans/:id/close', asyncHandler(async (req, res) => {
  const { actor } = challanActor(req);
  sendSuccess(res, deliveryChallanService.close(req.params.id, req.body || {}, actor, req));
}));

posSyncRouter.get('/staff', asyncHandler(async (req, res) => {
  sendSuccess(res, posSyncService.staffStatus(req.device, req.query));
}));
/** The newest SAC-POS app this server holds (copied from GitHub releases), and its APK. */
posSyncRouter.get('/app/latest', asyncHandler(async (req, res) => {
  sendSuccess(res, appUpdateService.latest());
}));
posSyncRouter.get('/app/download', asyncHandler(async (req, res) => {
  const { file, name, size } = appUpdateService.apkFile(req.query.versionCode);
  res.setHeader('Content-Type', 'application/vnd.android.package-archive');
  res.setHeader('Content-Length', String(size));
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.sendFile(file);
}));

/** ERP / other terminals' bills and quotations the signed-in staff member may see (?userId=). */
posSyncRouter.get('/documents', asyncHandler(async (req, res) => {
  sendSuccess(res, posSyncService.pullDocuments(req.device, req.query));
}));
posSyncRouter.get('/customers', asyncHandler(async (req, res) => {
  sendSuccess(res, posSyncService.pullCustomers(req.device, req.query));
}));
posSyncRouter.get('/users', asyncHandler(async (req, res) => {
  sendSuccess(res, posSyncService.pullUsers(req.device, req.query));
}));
posSyncRouter.post('/users/ack', asyncHandler(async (req, res) => {
  sendSuccess(res, posSyncService.acknowledge(req.device, req.body, 'users'));
}));

/* ───────────── ERP admin: /api/pos-devices (session auth) ───────────── */

export const posDeviceAdminRouter = Router();
posDeviceAdminRouter.use(authenticate());

posDeviceAdminRouter.get('/', asyncHandler(async (req, res) => {
  sendSuccess(res, posDeviceAdminService.list(req.actor));
}));
posDeviceAdminRouter.post('/', asyncHandler(async (req, res) => {
  sendSuccess(res, posDeviceAdminService.create(req.body, req.actor, req), 201);
}));

// This PC's current LAN / Tailscale addresses, for the SAC-POS "Server URL" field.
posDeviceAdminRouter.get('/server-addresses', asyncHandler(async (req, res) => {
  sendSuccess(res, serverAddresses());
}));

// SAC-POS app updates held by this server (declared before /:id)
posDeviceAdminRouter.get('/app-release', asyncHandler(async (req, res) => {
  sendSuccess(res, appUpdateService.status(req.actor));
}));
posDeviceAdminRouter.post('/app-release/check', asyncHandler(async (req, res) => {
  sendSuccess(res, await appUpdateService.checkNow(req.actor));
}));

// Cash drawer on the receipt printer (declared before /:id)
posDeviceAdminRouter.get('/cash-drawer', asyncHandler(async (req, res) => {
  sendSuccess(res, cashDrawerService.config(req.actor));
}));
posDeviceAdminRouter.put('/cash-drawer', asyncHandler(async (req, res) => {
  sendSuccess(res, cashDrawerService.saveConfig(req.body, req.actor));
}));
posDeviceAdminRouter.get('/cash-drawer/printers', asyncHandler(async (req, res) => {
  sendSuccess(res, await cashDrawerService.printers(req.actor));
}));
posDeviceAdminRouter.post('/cash-drawer/test', asyncHandler(async (req, res) => {
  sendSuccess(res, await cashDrawerService.test(req.actor));
}));
posDeviceAdminRouter.get('/cash-drawer/log', asyncHandler(async (req, res) => {
  sendSuccess(res, cashDrawerService.log(req.query, req.actor));
}));

// Sync inbox (declared before /:id so the paths don't collide)
posDeviceAdminRouter.get('/inbox', asyncHandler(async (req, res) => {
  sendSuccess(res, posSyncService.listInbox(req.query, req.actor));
}));
posDeviceAdminRouter.get('/inbox/summary', asyncHandler(async (req, res) => {
  sendSuccess(res, posSyncService.inboxSummary(req.actor));
}));
posDeviceAdminRouter.post('/inbox/:id/retry', asyncHandler(async (req, res) => {
  sendSuccess(res, posSyncService.retryInboxItem(req.params.id, req.actor, req));
}));
posDeviceAdminRouter.post('/inbox/:id/approve', asyncHandler(async (req, res) => {
  sendSuccess(res, posSyncService.approveProductRequest(req.params.id, req.body || {}, req.actor, req));
}));
posDeviceAdminRouter.post('/inbox/:id/reject', asyncHandler(async (req, res) => {
  sendSuccess(res, posSyncService.rejectInboxItem(req.params.id, req.body?.reason, req.actor));
}));

// SAC-POS staff are ERP users: add and manage them in User Management (/api/users).
posDeviceAdminRouter.all(['/users', '/users/:id'], (req, res) => {
  res.status(410).json({ success: false, error: { message: 'POS users are managed in User Management. Give the user a role with SAC-POS access.', code: 'MOVED_TO_USERS' } });
});

posDeviceAdminRouter.put('/:id', asyncHandler(async (req, res) => {
  sendSuccess(res, posDeviceAdminService.update(req.params.id, req.body, req.actor, req));
}));
/** One-time pairing code to connect a phone / browser to this terminal (nothing changes until used). */
posDeviceAdminRouter.post('/:id/pairing-code', asyncHandler(async (req, res) => {
  sendSuccess(res, posPairing.createCode(req.params.id, req.actor, req));
}));
posDeviceAdminRouter.post('/:id/rotate-key', asyncHandler(async (req, res) => {
  sendSuccess(res, posDeviceAdminService.rotateKey(req.params.id, req.actor, req));
}));
posDeviceAdminRouter.post('/:id/revoke', asyncHandler(async (req, res) => {
  sendSuccess(res, posDeviceAdminService.revoke(req.params.id, req.actor, req));
}));
