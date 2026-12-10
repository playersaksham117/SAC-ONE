import { Router } from 'express';
import { asyncHandler, sendSuccess } from '../core/http.js';
import { authenticate } from '../middleware/auth.js';
import { hrService } from '../services/hr.js';
import { attendanceDeviceService, serverInfo } from '../services/attendance-devices.js';
import { staffAppUpdateService } from '../services/app-updates.js';

const ok = (fn, status = 200) => asyncHandler(async (req, res) => sendSuccess(res, fn(req), status));

/** Employees, leave, advances and payroll (manager screens). Each method checks its hr.* permission. */
export const hrRouter = Router();
hrRouter.use(authenticate());

hrRouter.get('/bootstrap', ok((req) => hrService.bootstrap(req.actor)));
hrRouter.get('/settings', ok((req) => hrService.bootstrap(req.actor).settings));
hrRouter.put('/settings', ok((req) => hrService.saveSettings(req.body || {}, req.actor, req)));

hrRouter.get('/employees', ok((req) => hrService.listEmployees(req.query, req.actor)));
hrRouter.get('/employees/linkable-users', ok((req) => hrService.linkableUsers(req.actor)));
hrRouter.post('/employees', ok((req) => hrService.createEmployee(req.body || {}, req.actor, req), 201));
hrRouter.get('/employees/:id', ok((req) => hrService.getEmployee(req.params.id, req.actor)));
hrRouter.post('/employees/:id/app-login', ok((req) => hrService.giveAppLogin(req.params.id, req.body || {}, req.actor, req)));
hrRouter.put('/employees/:id', ok((req) => hrService.updateEmployee(req.params.id, req.body || {}, req.actor, req)));

// the Staff app release this server offers (ERP card with the install QR), and "check now"
hrRouter.get('/staff-app', ok((req) => ({ ...staffAppUpdateService.status(req.actor), server: serverInfo() })));
hrRouter.post('/staff-app/check', asyncHandler(async (req, res) => sendSuccess(res, { ...(await staffAppUpdateService.checkNow(req.actor)), server: serverInfo() })));
hrRouter.get('/checkin-code', ok((req) => hrService.checkinCode(req.actor)));
hrRouter.get('/attendance-devices', ok((req) => attendanceDeviceService.list(req.actor)));
hrRouter.post('/attendance-devices', ok((req) => attendanceDeviceService.add(req.body || {}, req.actor), 201));
hrRouter.post('/attendance-devices/:id/active', ok((req) => attendanceDeviceService.setActive(req.params.id, Boolean(req.body?.active), req.actor)));

hrRouter.get('/leave-types', ok((req) => hrService.listLeaveTypes(req.actor)));
hrRouter.post('/leave-types', ok((req) => hrService.saveLeaveType(req.body || {}, req.actor, req)));
hrRouter.get('/leave', ok((req) => hrService.listLeave(req.query, req.actor)));
// body: { action: 'approve' | 'reject' | 'cancel', note? }
hrRouter.post('/leave/:id/decide', ok((req) => hrService.decideLeave(req.params.id, req.body || {}, req.actor, req)));

hrRouter.get('/advances', ok((req) => hrService.listAdvances(req.query, req.actor)));
hrRouter.post('/advances', ok((req) => hrService.createAdvance(req.body || {}, req.actor, req), 201));
hrRouter.post('/advances/:id/cancel', ok((req) => hrService.cancelAdvance(req.params.id, req.actor, req)));

hrRouter.get('/payroll', ok((req) => hrService.listRuns(req.query, req.actor)));
hrRouter.post('/payroll', ok((req) => hrService.createRun(req.body || {}, req.actor, req), 201));
hrRouter.get('/payroll/:id', ok((req) => hrService.getRun(req.params.id, req.actor)));
hrRouter.post('/payroll/:id/recalculate', ok((req) => hrService.recalculateRun(req.params.id, req.actor, req)));
hrRouter.put('/payroll/:id/lines/:lineId', ok((req) => hrService.updateLine(req.params.id, req.params.lineId, req.body || {}, req.actor, req)));
hrRouter.get('/payroll/:id/lines/:lineId/payslip', ok((req) => ({ html: hrService.payslipHtml(req.params.id, req.params.lineId, req.actor) })));
hrRouter.post('/payroll/:id/approve', ok((req) => hrService.approveRun(req.params.id, req.actor, req)));
hrRouter.post('/payroll/:id/pay', ok((req) => hrService.payRun(req.params.id, req.body || {}, req.actor, req)));
hrRouter.post('/payroll/:id/cancel', ok((req) => hrService.cancelRun(req.params.id, req.actor, req)));

/**
 * My Work: the signed-in user's own profile, attendance, leave, advances and payslips.
 * Nothing here takes a user id: every method reads req.actor.user.id only.
 */
export const meRouter = Router();
meRouter.use(authenticate());

meRouter.get('/profile', ok((req) => hrService.myProfile(req.actor)));
meRouter.get('/attendance', ok((req) => hrService.myAttendance(req.query, req.actor)));
// body: { location?: { lat, lng, accuracy }, biometric?: true, code?: '123456' } — from the staff app
meRouter.post('/attendance/check-in', ok((req) => hrService.myPunch('in', req.body || {}, req.actor)));
meRouter.post('/attendance/check-out', ok((req) => hrService.myPunch('out', req.body || {}, req.actor)));
meRouter.get('/leave', ok((req) => hrService.myLeave(req.actor)));
meRouter.post('/leave', ok((req) => hrService.applyLeave(req.body || {}, req.actor, req), 201));
meRouter.post('/leave/:id/cancel', ok((req) => hrService.cancelMyLeave(req.params.id, req.actor, req)));
meRouter.get('/advances', ok((req) => hrService.myAdvances(req.actor)));
meRouter.get('/payslips', ok((req) => hrService.myPayslips(req.actor)));
meRouter.get('/payslips/:id', ok((req) => hrService.myPayslip(req.params.id, req.actor)));
meRouter.get('/payslips/:id/document', ok((req) => ({ html: hrService.myPayslipHtml(req.params.id, req.actor) })));
