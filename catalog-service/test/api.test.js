// Integration tests: need a PostgreSQL database in DATABASE_URL. Skipped otherwise.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { createPool, migrate } from '../src/db.js';
import { ProviderUnavailableError } from '../src/offClient.js';

const { DATABASE_URL } = process.env;
const USER = '11111111-1111-4111-8111-111111111111';
let pool;
let server;
let base;
let providerDown = false;
let providerCalls = 0;

const fakeOff = {
  async getProduct(code) {
    providerCalls += 1;
    if (providerDown) throw new ProviderUnavailableError('down');
    if (code === '3017624010701') {
      return { product_name: 'Hazelnut spread', brands: 'Test', serving_size: '15 g', serving_quantity: 15,
        nutriments: { 'energy-kcal_100g': 539, proteins_100g: 6.3, carbohydrates_100g: 57.5, fat_100g: 30.9 } };
    }
    return null;
  },
};

before(async () => {
  if (!DATABASE_URL) return;
  pool = createPool(DATABASE_URL);
  await migrate(pool);
  await pool.query("DELETE FROM catalog.food_products WHERE barcode IN ('3017624010701')");
  await pool.query('DELETE FROM catalog.scan_events WHERE user_id = $1', [USER]);
  server = createApp({ pool, offClient: fakeOff, internalToken: 'secret' }).listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (!DATABASE_URL) return;
  server.close();
  await pool.end();
});

const get = (path) => fetch(base + path, { headers: { 'X-Internal-Token': 'secret', 'X-User-Id': USER } });

test('rejects calls without the internal token', { skip: !DATABASE_URL }, async () => {
  const res = await fetch(`${base}/products/barcode/3017624010701`);
  assert.equal(res.status, 401);
});

test('looks up, caches and counts scans', { skip: !DATABASE_URL }, async () => {
  let res = await get('/products/barcode/3017624010701');
  assert.equal(res.status, 200);
  const product = await res.json();
  assert.equal(product.lookup_status, 'found');
  assert.equal(product.kcal_100g, 539);

  res = await get('/products/barcode/3017624010701');
  assert.equal((await res.json()).lookup_status, 'cached');
  assert.equal(providerCalls, 1);

  res = await get(`/products/${product.id}`);
  assert.equal((await res.json()).barcode, '3017624010701');

  const today = new Date().toISOString().slice(0, 10);
  res = await get(`/scans/count?user_id=${USER}&date=${today}&tz=UTC`);
  assert.equal((await res.json()).scans, 2);
});

test('returns 404 for unknown products, 400 for bad barcodes, 503 when provider is down', { skip: !DATABASE_URL }, async () => {
  let res = await get('/products/barcode/4006381333931');
  assert.equal(res.status, 404);
  assert.equal((await res.json()).error.code, 'PRODUCT_NOT_FOUND');

  res = await get('/products/barcode/12ab');
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error.code, 'INVALID_BARCODE');

  providerDown = true;
  res = await get('/products/barcode/5000112548167');
  assert.equal(res.status, 503);
  // Cached product is still served while the provider is down.
  res = await get('/products/barcode/3017624010701');
  assert.equal(res.status, 200);
  providerDown = false;
});
