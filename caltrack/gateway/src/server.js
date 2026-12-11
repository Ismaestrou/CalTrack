import { createApp } from './app.js';
import { createPool, migrate, waitForDatabase } from './db.js';
import { createServiceClient } from './services.js';

const {
  DATABASE_URL = 'postgres://caltrack:caltrack@localhost:5432/caltrack',
  PORT = '8080',
  DIARY_SERVICE_URL = 'http://localhost:8001',
  CATALOG_SERVICE_URL = 'http://localhost:4001',
  INTERNAL_TOKEN,
  JWT_EXPIRES_IN = '1h',
  WEB_DIR = '../web',
  NODE_ENV = 'development',
} = process.env;

let { JWT_SECRET } = process.env;
if (!JWT_SECRET || JWT_SECRET.length < 32) {
  if (NODE_ENV === 'production') {
    console.error('[gateway] JWT_SECRET must be set (at least 32 characters) in production.');
    process.exit(1);
  }
  JWT_SECRET = 'dev-only-secret-change-me-dev-only-secret';
  console.warn('[gateway] Using a development JWT secret. Set JWT_SECRET for real deployments.');
}

const pool = createPool(DATABASE_URL);
await waitForDatabase(pool);
await migrate(pool);

const app = createApp({
  pool,
  diary: createServiceClient({ name: 'diary', baseUrl: DIARY_SERVICE_URL, internalToken: INTERNAL_TOKEN }),
  catalog: createServiceClient({
    name: 'catalog',
    baseUrl: CATALOG_SERVICE_URL,
    internalToken: INTERNAL_TOKEN,
    timeoutMs: 20000, // the catalog itself retries Open Food Facts
  }),
  jwtSecret: JWT_SECRET,
  jwtExpiresIn: JWT_EXPIRES_IN,
  webDir: WEB_DIR,
});

const server = app.listen(Number(PORT), () => {
  console.log(`[gateway] listening on http://localhost:${PORT}`);
});

const shutdown = () => server.close(() => pool.end().then(() => process.exit(0)));
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
