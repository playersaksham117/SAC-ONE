import express, { Router } from 'express';
import { AppError, asyncHandler, sendSuccess } from '../core/http.js';
import { authenticate } from '../middleware/auth.js';
import { isGroupOwner } from '../services/index.js';
import { ownerBooks } from '../owner-books/service.js';
import { parseUpload } from '../owner-books/parse.js';

/**
 * SACONE Owner books (/api/owner-books): the owner's own income, expenses and P&L, kept in a
 * separate database file. Only the group owner (signed in with the owner key) can open it.
 */
export const ownerBooksRouter = Router();
ownerBooksRouter.use(authenticate(true, { firm: 'optional' }));
ownerBooksRouter.use((req, _res, next) => {
  if (!isGroupOwner(req.actor?.user)) return next(new AppError('Only the owner can open the owner books', 403, 'OWNER_ONLY'));
  return next();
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

ownerBooksRouter.get('/pnl', h((req) => ownerBooks.profitAndLoss(req.query)));
ownerBooksRouter.get('/tax-sets', h(() => ownerBooks.taxSets()));
ownerBooksRouter.put('/tax-sets', h((req) => ownerBooks.saveTaxSets(req.body?.sets)));
ownerBooksRouter.post('/tax-sets/reset', h(() => ownerBooks.resetTaxSets()));
ownerBooksRouter.get('/tax', h((req) => ownerBooks.tax({ profit: Number(req.query.profit), setId: req.query.setId })));
ownerBooksRouter.get('/export', h(() => ownerBooks.exportAll()));
