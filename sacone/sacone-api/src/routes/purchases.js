import { Router } from 'express';
import { asyncHandler, sendSuccess } from '../core/http.js';
import { authenticate } from '../middleware/auth.js';
import { purchaseService } from '../services/purchases.js';
import { itemRegisterService } from '../services/item-register.js';

export const purchaseRouter = Router();
purchaseRouter.use(authenticate());

purchaseRouter.get('/bootstrap', asyncHandler(async (req, res) => {
  sendSuccess(res, purchaseService.bootstrap(req.actor));
}));

purchaseRouter.get('/dashboard', asyncHandler(async (req, res) => {
  sendSuccess(res, purchaseService.dashboard(req.actor));
}));

purchaseRouter.post('/preview', asyncHandler(async (req, res) => {
  sendSuccess(res, purchaseService.previewLines(req.body, req.actor));
}));

purchaseRouter.get('/orders', asyncHandler(async (req, res) => {
  sendSuccess(res, purchaseService.listOrders(req.query, req.actor));
}));

purchaseRouter.post('/orders', asyncHandler(async (req, res) => {
  sendSuccess(res, purchaseService.createOrder(req.body, req.actor, req), 201);
}));

purchaseRouter.get('/orders/:id', asyncHandler(async (req, res) => {
  sendSuccess(res, purchaseService.getOrder(req.params.id, req.actor));
}));

purchaseRouter.put('/orders/:id', asyncHandler(async (req, res) => {
  sendSuccess(res, purchaseService.updateOrder(req.params.id, req.body, req.actor, req));
}));

purchaseRouter.post('/orders/:id/approve', asyncHandler(async (req, res) => {
  sendSuccess(res, purchaseService.approveOrder(req.params.id, req.actor, req));
}));

purchaseRouter.post('/orders/:id/cancel', asyncHandler(async (req, res) => {
  sendSuccess(res, purchaseService.cancelOrder(req.params.id, req.actor, req));
}));

purchaseRouter.post('/orders/:id/bill', asyncHandler(async (req, res) => {
  sendSuccess(res, purchaseService.createBillFromPo(req.params.id, req.body, req.actor, req), 201);
}));

purchaseRouter.get('/bills', asyncHandler(async (req, res) => {
  sendSuccess(res, purchaseService.listBills(req.query, req.actor));
}));

// Item-wise purchase register (one row per bill line) for the same filters, for CSV.
purchaseRouter.get('/bills/item-lines', asyncHandler(async (req, res) => {
  sendSuccess(res, itemRegisterService.purchases(req.query, req.actor));
}));

purchaseRouter.post('/bills', asyncHandler(async (req, res) => {
  sendSuccess(res, purchaseService.createBill(req.body, req.actor, req), 201);
}));

// Owner only: edit a debit note (same number; stock and balances follow the change).
purchaseRouter.put('/returns/:id', asyncHandler(async (req, res) => {
  sendSuccess(res, purchaseService.updateReturn(req.params.id, req.body || {}, req.actor, req));
}));

// Owner only: delete a debit note (goods back in stock, payable and bill balance restored).
purchaseRouter.delete('/returns/:id', asyncHandler(async (req, res) => {
  sendSuccess(res, purchaseService.deleteReturn(req.params.id, req.body || {}, req.actor, req));
}));

// Delete a purchase order nothing is billed against.
purchaseRouter.delete('/orders/:id', asyncHandler(async (req, res) => {
  sendSuccess(res, purchaseService.deleteOrder(req.params.id, req.body || {}, req.actor, req));
}));

purchaseRouter.get('/bills/:id', asyncHandler(async (req, res) => {
  sendSuccess(res, purchaseService.getBill(req.params.id, req.actor));
}));

// Owner only: edit a purchase bill (same number; stock and payable follow the change).
purchaseRouter.put('/bills/:id', asyncHandler(async (req, res) => {
  sendSuccess(res, purchaseService.updateBill(req.params.id, req.body || {}, req.actor, req));
}));

// Owner only: delete a purchase bill (stock comes back out, payable drops; kept in the audit log).
purchaseRouter.delete('/bills/:id', asyncHandler(async (req, res) => {
  sendSuccess(res, purchaseService.deleteBill(req.params.id, req.body || {}, req.actor, req));
}));

// Owner only: mark a bill as from an unregistered supplier (no GST / input credit) or registered.
purchaseRouter.post('/bills/:id/registration', asyncHandler(async (req, res) => {
  sendSuccess(res, purchaseService.setBillRegistration(req.params.id, req.body?.unregistered, req.actor, req));
}));

purchaseRouter.post('/price-lists/parse', asyncHandler(async (req, res) => {
  sendSuccess(res, purchaseService.parsePriceList(req.body, req.actor));
}));

purchaseRouter.get('/price-lists', asyncHandler(async (req, res) => {
  sendSuccess(res, purchaseService.listPriceLists(req.query, req.actor));
}));

purchaseRouter.post('/price-lists', asyncHandler(async (req, res) => {
  sendSuccess(res, purchaseService.savePriceList(req.body, req.actor, req), 201);
}));

purchaseRouter.get('/price-lists/:id', asyncHandler(async (req, res) => {
  sendSuccess(res, purchaseService.getPriceList(req.params.id, req.actor));
}));

purchaseRouter.post('/price-lists/:id/create-po', asyncHandler(async (req, res) => {
  sendSuccess(res, purchaseService.createPoFromPriceList(req.params.id, req.body, req.actor, req), 201);
}));

purchaseRouter.get('/returns', asyncHandler(async (req, res) => {
  sendSuccess(res, purchaseService.listReturns(req.query, req.actor));
}));

purchaseRouter.get('/returns/:id', asyncHandler(async (req, res) => {
  sendSuccess(res, purchaseService.getReturn(req.params.id, req.actor));
}));

purchaseRouter.post('/returns', asyncHandler(async (req, res) => {
  sendSuccess(res, purchaseService.createReturn(req.body, req.actor, req), 201);
}));

purchaseRouter.get('/suppliers/:id/ledger', asyncHandler(async (req, res) => {
  sendSuccess(res, purchaseService.getSupplierLedger(req.params.id, req.query, req.actor));
}));

purchaseRouter.get('/reports/summary', asyncHandler(async (req, res) => {
  sendSuccess(res, purchaseService.reports(req.query, req.actor));
}));
