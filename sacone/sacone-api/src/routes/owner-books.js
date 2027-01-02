import express, { Router } from 'express';
import { AppError, asyncHandler, sendSuccess } from '../core/http.js';
import { authenticate } from '../middleware/auth.js';
import { isGroupOwner } from '../services/index.js';
import { ownerBooks } from '../owner-books/service.js';
import { parseUpload } from '../owner-books/parse.js';
import { ownerInsights } from '../owner-books/insights.js';
import { billIncomeRule, refreshFromErp, refreshIfStale, saveBillIncomeRule } from '../owner-books/erp-sync.js';
import { ownerOpenAccess } from '../services/owner-key.js';
import { webApp } from '../core/session-cookie.js';

/**
 * SACONE Owner books (/api/owner-books): the owner's own income, expenses and P&L, kept in a
 * separate database file. Only the group owner (signed in with the owner key) can open it.
 */
export const ownerBooksRouter = Router();
const signedIn = authenticate(true, { firm: 'optional' });
ownerBooksRouter.use((req, res, next) => {
  // Open access (`npm run owner-key -- open`): the Owner app's own books need no sign-in. Only these
  // routes; nothing else in the API is opened by it.
  if (webApp(req) === 'owner' && ownerOpenAccess()) return next();
  return signedIn(req, res, (err) => {
    if (err) return next(err);
    if (!isGroupOwner(req.actor?.user)) return next(new AppError('Only the owner can open the owner books', 403, 'OWNER_ONLY'));
    return next();
  });
});

const h = (fn) => asyncHandler(async (req, res) => sendSuccess(res, await fn(req, res)));

ownerBooksRouter.get('/categories', h(() => ownerBooks.categories()));
ownerBooksRouter.post('/categories', h((req) => ownerBooks.createCategory(req.body || {})));
ownerBooksRouter.put('/categories/:id', h((req) => ownerBooks.updateCategory(req.params.id, req.body || {})));
ownerBooksRouter.delete('/categories/:id', h((req) => ownerBooks.deleteCategory(req.params.id, { moveTo: req.query.moveTo || null })));

ownerBooksRouter.get('/entries', h((req) => ownerBooks.listEntries(req.query)));
ownerBooksRouter.post('/entries', h((req) => ownerBooks.createEntry(req.body || {})));
ownerBooksRouter.put('/entries/:id', h((req) => ownerBooks.updateEntry(req.params.id, req.body || {})));
ownerBooksRouter.post('/entries/delete', h((req) => ownerBooks.deleteEntries(req.body?.ids)));

// Read an uploaded file (raw bytes, name in ?name=) into rows to check; nothing is saved here.
ownerBooksRouter.post('/parse', express.raw({ type: () => true, limit: '15mb' }), h((req) => parseUpload(req.query.name, req.body)));
ownerBooksRouter.post('/import', h((req) => ownerBooks.importRows(req.body || {})));
ownerBooksRouter.get('/imports', h(() => ownerBooks.imports()));
ownerBooksRouter.post('/imports/:id/undo', h((req) => ownerBooks.undoImport(req.params.id)));

// The ERP figures come from the owner books' own copy of ERP summaries, refreshed when an hour old
// (and by the "Refresh from ERP" button); these pages never read the ERP books.
const fresh = () => { try { refreshIfStale(); } catch (err) { console.error(`[owner-books] ERP refresh: ${err.message}`); } };
ownerBooksRouter.get('/pnl', h((req) => { fresh(); return ownerBooks.profitAndLoss(req.query); }));
ownerBooksRouter.get('/erp/status', h(() => ownerInsights.erpStatus()));
ownerBooksRouter.post('/erp/refresh', h(() => refreshFromErp()));
ownerBooksRouter.get('/report', h((req) => { fresh(); return ownerBooks.report(req.query); }));
// each bill's income entry: its profit, or a % of its sale value; saving re-works every bill now
ownerBooksRouter.get('/bill-income', h(() => billIncomeRule()));
ownerBooksRouter.put('/bill-income', h((req) => { const rule = saveBillIncomeRule(req.body || {}); refreshFromErp(); return rule; }));
ownerBooksRouter.get('/cash-start', h(() => ownerInsights.cashStart()));
ownerBooksRouter.put('/cash-start', h((req) => ownerInsights.saveCashStart(req.body || {})));
ownerBooksRouter.get('/cash', h((req) => { fresh(); return ownerInsights.cashBook(req.query); }));
ownerBooksRouter.get('/tax-pref', h(() => ownerBooks.taxPref()));
ownerBooksRouter.put('/tax-pref', h((req) => ownerBooks.saveTaxPref(req.body || {})));
ownerBooksRouter.get('/budget', h((req) => { fresh(); return ownerInsights.budget(req.query.month); }));
ownerBooksRouter.put('/budget', h((req) => ownerInsights.saveBudget(req.body?.month, req.body?.lines)));
ownerBooksRouter.post('/budget/copy', h((req) => ownerInsights.copyBudget(req.body || {})));
ownerBooksRouter.get('/budget/year', h((req) => ownerInsights.budgetYear(req.query.fy)));
ownerBooksRouter.get('/tax-sets', h(() => ownerBooks.taxSets()));
ownerBooksRouter.put('/tax-sets', h((req) => ownerBooks.saveTaxSets(req.body?.sets)));
ownerBooksRouter.post('/tax-sets/reset', h(() => ownerBooks.resetTaxSets()));
ownerBooksRouter.get('/tax', h((req) => ({ ...ownerBooks.tax({ profit: Number(req.query.profit), setId: req.query.setId }), pref: ownerBooks.taxPref() })));
ownerBooksRouter.get('/export', h(() => ownerBooks.exportAll()));
