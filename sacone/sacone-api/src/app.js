import express from 'express';
import cors from 'cors';
import './database/firm-provision.js'; // registers how firm database files are prepared
import { config, isLocalNetworkOrigin } from './config/index.js';
import { AppError, sendError } from './core/http.js';
import { ROUTES } from './routes/registry.js';
import { getDatabaseHealth } from './database/mongo.js';
import { compressReplies } from './core/compress.js';
import { admsRouter } from './routes/adms.js';

/**
 * Build the Express application (no network listener) — used by the server
 * bootstrap in index.js and by integration scripts/tests.
 */
export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  // The local gateway proxies from this PC; trust its X-Forwarded-For only (rate limits, audit IPs).
  app.set('trust proxy', 'loopback');

  const allowedOrigins = config.corsOrigins;
  app.use(cors({
    credentials: true,
    origin(origin, callback) {
      // Native POS/mobile apps send no Origin header.
      if (!origin || allowedOrigins.includes('*') || allowedOrigins.includes(origin) || isLocalNetworkOrigin(origin)) {
        return callback(null, true);
      }
      return callback(new AppError(`Origin not allowed: ${origin}`, 403, 'CORS_BLOCKED'));
    },
  }));
  app.use(compressReplies());
  // Fingerprint attendance machines send plain text: before the JSON / form parsers.
  app.use('/iclock', admsRouter);
  app.use(express.json({ limit: config.jsonBodyLimit }));
  app.use(express.urlencoded({ extended: true }));

  // Public: says only whether the server and its database are up (no environment or driver details).
  app.get('/health', async (_req, res) => {
    try {
      const dbHealth = await getDatabaseHealth();
      res.status(dbHealth.ok ? 200 : 503).json({
        status: dbHealth.ok ? 'ok' : 'degraded',
        service: 'sacone-api',
        database: dbHealth.ok ? 'CONNECTED' : 'ERROR',
        timestamp: new Date().toISOString(),
      });
    } catch {
      res.status(503).json({ status: 'error', service: 'sacone-api', database: 'ERROR', timestamp: new Date().toISOString() });
    }
  });

  for (const [path, router] of ROUTES) {
    app.use(path, router);
  }

  app.use((_req, res) => {
    sendError(res, 'Not found', 404, 'NOT_FOUND');
  });

  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    if (err instanceof AppError) {
      return sendError(res, err.message, err.statusCode, err.code);
    }
    if (err?.type === 'entity.too.large') {
      return sendError(res, 'Request body too large — sync in smaller batches', 413, 'PAYLOAD_TOO_LARGE');
    }
    if (err?.type === 'entity.parse.failed') {
      return sendError(res, 'Malformed JSON body', 400, 'BAD_JSON');
    }
    console.error(err);
    return sendError(res, 'Internal server error', 500, 'INTERNAL_ERROR');
  });

  return app;
}
