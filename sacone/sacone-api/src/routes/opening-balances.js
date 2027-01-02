import { Router } from 'express';
import { asyncHandler, sendSuccess } from '../core/http.js';
import { authenticate } from '../middleware/auth.js';
import { openingBalanceFor, openingBalanceService, productOpening } from '../services/opening-balances.js';
import { authService } from '../services/index.js';

export const openingBalanceRouter = Router();
openingBalanceRouter.use(authenticate());

openingBalanceRouter.get('/stock', asyncHandler(async (req, res) => {
  sendSuccess(res, openingBalanceService.stockSheet(req.query, req.actor));
}));

openingBalanceRouter.post('/stock', asyncHandler(async (req, res) => {
  sendSuccess(res, openingBalanceService.postOpeningStock(req.body || {}, req.actor, req), 201);
}));

// Owner only: correct the opening stock already posted for one product.
openingBalanceRouter.put('/stock', asyncHandler(async (req, res) => {
  sendSuccess(res, openingBalanceService.setOpeningStock(req.body || {}, req.actor, req));
}));

openingBalanceRouter.get('/parties', asyncHandler(async (req, res) => {
  sendSuccess(res, openingBalanceService.partySheet(req.query, req.actor));
}));

openingBalanceRouter.put('/parties', asyncHandler(async (req, res) => {
  sendSuccess(res, openingBalanceService.saveParty(req.body || {}, req.actor, req));
}));

// One party's opening balance (for the customer / supplier form).
openingBalanceRouter.get('/party', asyncHandler(async (req, res) => {
  const type = req.query.type === 'supplier' ? 'supplier' : 'customer';
  authService.checkPermission(req.actor.permissions, type === 'customer' ? 'parties.customers.view' : 'parties.suppliers.view');
  sendSuccess(res, openingBalanceFor(type, String(req.query.id || '')) || { amount: 0, remaining: 0, asOfDate: null });
}));

// One product's opening stock (for the product form).
openingBalanceRouter.get('/product', asyncHandler(async (req, res) => {
  authService.checkPermission(req.actor.permissions, 'inventory.stock.view');
  sendSuccess(res, productOpening(String(req.query.id || ''), req.query.warehouseId || null));
}));
