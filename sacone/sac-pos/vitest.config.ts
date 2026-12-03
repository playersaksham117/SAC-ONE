import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    // the phone's SQLite → Node's own (node:sqlite), so tests run the real catalogue SQL
    alias: { 'expo-sqlite': fileURLToPath(new URL('./tests/support/expoSqlite.ts', import.meta.url)) },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    // The parity test imports the SACONE API's tax function; point it at a scratch DB.
    env: { DATABASE_PATH: '/tmp/sac-pos-vitest.db' },
  },
});
