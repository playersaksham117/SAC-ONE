import { Router } from 'express';
import { asyncHandler, sendSuccess } from '../core/http.js';
import { authenticate } from '../middleware/auth.js';
import { ceoDashboardService } from '../services/ceo-dashboard.js';
import { writeCache } from '../core/write-cache.js';
import { currentContext } from '../database/context.js';

// The dashboard runs dozens of queries; repeat views reuse the result until something is written.
const cached = writeCache({ maxAgeMs: 60_000 });
const keyOf = (name, req) => JSON.stringify([name, currentContext(), req.actor?.user?.id, req.query]);

export const ceoDashboardRouter = Router();
ceoDashboardRouter.use(authenticate());

/** Filter option lists for CEO dashboard controls */
ceoDashboardRouter.get('/filters', asyncHandler(async (req, res) => {
  sendSuccess(res, ceoDashboardService.getFilterOptions(req.actor));
}));

/** Full executive dashboard aggregate (read-only) */
ceoDashboardRouter.get('/', asyncHandler(async (req, res) => {
  sendSuccess(res, cached(keyOf('dashboard', req), () => ceoDashboardService.getDashboard(req.query, req.actor)));
}));

/** Invoice / line profitability drill-down */
ceoDashboardRouter.get('/profitability', asyncHandler(async (req, res) => {
  sendSuccess(res, cached(keyOf('profitability', req), () => ceoDashboardService.getProfitability(req.query, req.actor)));
}));

/** AR / AP aging bucket → party list */
ceoDashboardRouter.get('/aging', asyncHandler(async (req, res) => {
  sendSuccess(res, ceoDashboardService.getAgingDrilldown(req.query, req.actor));
}));
