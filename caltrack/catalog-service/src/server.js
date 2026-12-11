import { createApp } from './app.js';
import { createPool, migrate, waitForDatabase } from './db.js';
import { createOffClient } from './offClient.js';

const {
  DATABASE_URL = 'postgres://caltrack:caltrack@localhost:5432/caltrack',
  PORT = '4001',
  OFF_BASE_URL = 'https://world.openfoodfacts.org',
  OFF_USER_AGENT = 'CalTrack/0.1 (student prototype)',
  OFF_TIMEOUT_MS = '5000',
  PRODUCT_CACHE_TTL_HOURS = '168',
  INTERNAL_TOKEN,
} = process.env;

const pool = createPool(DATABASE_URL);
await waitForDatabase(pool);
await migrate(pool);

const offClient = createOffClient({
  baseUrl: OFF_BASE_URL,
  userAgent: OFF_USER_AGENT,
  timeoutMs: Number(OFF_TIMEOUT_MS),
});

const app = createApp({
  pool,
  offClient,
  cacheTtlHours: Number(PRODUCT_CACHE_TTL_HOURS),
  internalToken: INTERNAL_TOKEN,
});

const server = app.listen(Number(PORT), () => {
  console.log(`[catalog] listening on port ${PORT}`);
});

const shutdown = () => server.close(() => pool.end().then(() => process.exit(0)));
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
