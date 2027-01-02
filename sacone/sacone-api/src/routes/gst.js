import { Router } from 'express';
import { asyncHandler, sendSuccess } from '../core/http.js';
import { authenticate } from '../middleware/auth.js';
import { gstReturnsService } from '../services/gst-returns.js';

/** GST returns: GSTR-1, GSTR-3B (with the portal JSON), GSTR-2B match and the month's filing record. */
export const gstRouter = Router();
gstRouter.use(authenticate());

gstRouter.get('/overview', asyncHandler(async (req, res) => sendSuccess(res, gstReturnsService.overview(req.query, req.actor))));
gstRouter.get('/gstr1', asyncHandler(async (req, res) => sendSuccess(res, gstReturnsService.gstr1(req.query, req.actor))));
gstRouter.get('/gstr1/json', asyncHandler(async (req, res) => sendSuccess(res, gstReturnsService.gstr1Json(req.query, req.actor))));
gstRouter.get('/gstr3b', asyncHandler(async (req, res) => sendSuccess(res, gstReturnsService.gstr3b(req.query, req.actor))));
gstRouter.get('/gstr3b/json', asyncHandler(async (req, res) => sendSuccess(res, gstReturnsService.gstr3bJson(req.query, req.actor))));
gstRouter.get('/gstr2', asyncHandler(async (req, res) => sendSuccess(res, gstReturnsService.gstr2(req.query, req.actor))));
gstRouter.get('/settings', asyncHandler(async (req, res) => sendSuccess(res, gstReturnsService.settings(req.actor))));
gstRouter.put('/settings', asyncHandler(async (req, res) => sendSuccess(res, gstReturnsService.saveSettings(req.body, req.actor))));
gstRouter.post('/gstr2b/match', asyncHandler(async (req, res) => sendSuccess(res, gstReturnsService.match2b(req.body, req.actor))));
gstRouter.put('/filings/:type/:period', asyncHandler(async (req, res) => sendSuccess(res, gstReturnsService.saveFiling(req.params.type, req.params.period, req.body, req.actor))));
