import { config } from './config/index.js';
import { createApp } from './app.js';
import { closeMongo } from './database/mongo.js';
import { closeDatabase } from './database/connection.js';
import { appUpdateService, staffAppUpdateService } from './services/app-updates.js';
import { startMaintenance } from './database/maintenance.js';
import { startErpRefresh } from './owner-books/erp-sync.js';
import { repos } from './repositories/index.js';

const app = createApp();

const server = app.listen(config.port, config.host, () => {
  appUpdateService.start();
  staffAppUpdateService.start();
  if (config.databaseDriver === 'sqlite') {
    startMaintenance();
    startErpRefresh(); // SACONE Owner's hourly copy of ERP summaries
    try {
      const n = repos.sessions.hashLegacyTokens();
      if (n) console.log(`  Sessions: ${n} sign-in token(s) now stored hashed`);
    } catch (err) { console.warn('  Sessions: could not hash old tokens:', err.message); }
  }
  console.log(`SACONE API running on http://${config.host}:${config.port} [${config.appEnv}, ${config.serverMode} server]`);
  console.log(`  Database: ${config.databaseDriver} · real-time feed: /api/events · POS sync: /api/v1/sync`);
  if (config.serverMode === 'local') {
    console.log(`  Local domain: http://api.${config.localDomain} (run "npm run gateway"); LAN browsers allowed`);
  } else {
    console.log(`  CORS: ${config.corsOrigins.join(', ')}`);
  }
});

async function shutdown() {
  server.close();
  try { closeDatabase(); } catch { /* ignore */ }
  try { await closeMongo(); } catch { /* ignore */ }
  process.exit(0);
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
