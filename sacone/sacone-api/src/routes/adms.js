import express, { Router } from 'express';
import { attendanceDeviceService } from '../services/attendance-devices.js';

/**
 * Fingerprint attendance machines (ZKTeco / eSSL ADMS push): /iclock/cdata, /iclock/getrequest,
 * /iclock/devicecmd (with or without .aspx). No login: a machine is known by its serial number,
 * which must be added in the ERP first. Bodies are plain text, so this mounts before the JSON parser.
 */
export const admsRouter = Router();
admsRouter.use(express.text({ type: () => true, limit: '2mb' }));
admsRouter.all(/^\/(cdata|getrequest|devicecmd|ping)(\.aspx)?$/i, (req, res) => {
  let result;
  try {
    result = attendanceDeviceService.handle({
      path: req.path, method: req.method, query: req.query,
      body: typeof req.body === 'string' ? req.body : '', ip: req.ip,
    });
  } catch (e) {
    console.error('[attendance machine]', e.message);
    result = { status: 500, text: 'ERROR' };
  }
  res.status(result.status).type('text/plain').send(result.text);
});
