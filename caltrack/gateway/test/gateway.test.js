// Gateway tests: auth, JWT protection, product enrichment and error format.
// Needs PostgreSQL in DATABASE_URL (identity schema); downstream services are faked.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { createPool, migrate } from '../src/db.js';

const { DATABASE_URL } = process.env;
const email = `test-${Date.now()}@example.com`;
let pool;
let server;
let base;
let lastDiaryCall;

const diary = {
  name: 'diary',
  async call(path, opts = {}) {
    lastDiaryCall = { path, ...opts };
    if (path === '/dashboard/today') {
      return { status: 200, body: { date: '2026-12-09', tz: 'Europe/Madrid', totals: { calories_kcal: 0 } } };
    }
    if (opts.method === 'POST' && path === '/food-logs') return { status: 201, body: { id: 1, ...opts.body } };
    return { status: 200, body: [] };
  },
};
const catalog = {
  name: 'catalog',
  async call(path) {
    if (path === '/products/5') {
      return { status: 200, body: { id: 5, product_name: 'Oats', brand: 'Acme', kcal_100g: 370, protein_100g: 13, carbs_100g: 60, fat_100g: null } };
    }
    if (path === '/scans/count') return { status: 200, body: { scans: 3 } };
    return { status: 404, body: { error: { code: 'PRODUCT_NOT_FOUND', message: 'x' } } };
  },
};

before(async () => {
  if (!DATABASE_URL) return;
  pool = createPool(DATABASE_URL);
  await migrate(pool);
  server = createApp({ pool, diary, catalog, jwtSecret: 'x'.repeat(40) }).listen(0);
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
});

after(async () => {
  if (!DATABASE_URL) return;
  await pool.query('DELETE FROM identity.users WHERE email = $1', [email]);
  server.close();
  await pool.end();
});

const post = (path, body, token) => fetch(base + path, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  body: JSON.stringify(body),
});

test('register, login and reject bad credentials', { skip: !DATABASE_URL }, async () => {
  let res = await post('/auth/register', { email, password: 'short' });
  assert.equal(res.status, 422);
  assert.equal((await res.json()).error.code, 'VALIDATION_ERROR');

  res = await post('/auth/register', { email, password: 'correct-horse' });
  assert.equal(res.status, 201);
  const reg = await res.json();
  assert.equal(reg.token_type, 'Bearer');
  assert.ok(reg.access_token);

  res = await post('/auth/register', { email: email.toUpperCase(), password: 'correct-horse' });
  assert.equal(res.status, 409);

  res = await post('/auth/login', { email, password: 'wrong-password' });
  assert.equal(res.status, 401);
  assert.equal((await res.json()).error.code, 'INVALID_CREDENTIALS');

  res = await post('/auth/login', { email, password: 'correct-horse' });
  assert.equal(res.status, 200);
});

test('protects user routes with JWT and enriches product entries', { skip: !DATABASE_URL }, async () => {
  let res = await fetch(`${base}/food-logs`);
  assert.equal(res.status, 401);
  res = await fetch(`${base}/food-logs`, { headers: { Authorization: 'Bearer nope' } });
  assert.equal(res.status, 401);

  const { access_token: token, user } = await (await post('/auth/login', { email, password: 'correct-horse' })).json();

  res = await post('/food-logs', { product_id: 5, portion_grams: 40, meal_type: 'breakfast', fat_100g: 7 }, token);
  assert.equal(res.status, 201);
  assert.equal(lastDiaryCall.userId, user.id);
  assert.deepEqual(
    { name: lastDiaryCall.body.food_name, kcal: lastDiaryCall.body.kcal_100g, fat: lastDiaryCall.body.fat_100g },
    { name: 'Oats (Acme)', kcal: 370, fat: 7 },
  );

  res = await post('/food-logs', { product_id: 999, portion_grams: 40, meal_type: 'lunch' }, token);
  assert.equal(res.status, 422);

  res = await fetch(`${base}/dashboard/today?tz=Europe/Madrid`, { headers: { Authorization: `Bearer ${token}` } });
  const dash = await res.json();
  assert.equal(dash.scans_today, 3);
});

test('serves the OpenAPI contract and JSON errors', { skip: !DATABASE_URL }, async () => {
  const spec = await (await fetch(`${base}/openapi.json`)).json();
  assert.equal(spec.openapi, '3.1.0');
  assert.ok(spec.paths['/products/barcode/{code}']);

  const res = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{bad' });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error.code, 'INVALID_JSON');
});
