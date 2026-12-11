import path from 'node:path';
import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import swaggerUi from 'swagger-ui-dist';
import { HttpError, sendError } from './errors.js';
import { openapi } from './openapi.js';

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;
const ID_RE = /^\d{1,18}$/;
const MEALS = new Set(['breakfast', 'lunch', 'dinner', 'snack']);

/**
 * @param {{ pool: import('pg').Pool, diary: any, catalog: any, jwtSecret: string,
 *           jwtExpiresIn?: string, webDir?: string }} deps
 */
export function createApp({ pool, diary, catalog, jwtSecret, jwtExpiresIn = '1h', webDir }) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Basic security headers (camera is only requested by our own origin, when scanning).
  app.use((_req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'DENY',
      'Permissions-Policy': 'camera=(self), microphone=(), geolocation=()',
      'Content-Security-Policy':
        "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; " +
        "script-src 'self'; connect-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
    });
    next();
  });

  app.use(express.json({ limit: '100kb' }));

  const api = express.Router();

  // ---------- helpers ----------
  const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

  const issueToken = (user) => {
    const token = jwt.sign({ sub: user.id, email: user.email }, jwtSecret, {
      algorithm: 'HS256',
      expiresIn: jwtExpiresIn,
    });
    const { exp } = jwt.decode(token);
    return {
      access_token: token,
      token_type: 'Bearer',
      expires_in: exp - Math.floor(Date.now() / 1000),
      user: { id: user.id, email: user.email },
    };
  };

  const requireAuth = (req, res, next) => {
    const header = req.get('Authorization') ?? '';
    const [scheme, token] = header.split(' ');
    if (scheme !== 'Bearer' || !token) {
      return sendError(res, 401, 'UNAUTHORIZED', 'Missing bearer token.');
    }
    try {
      const payload = jwt.verify(token, jwtSecret, { algorithms: ['HS256'] });
      req.user = { id: payload.sub, email: payload.email };
      return next();
    } catch (err) {
      const expired = err?.name === 'TokenExpiredError';
      return sendError(res, 401, expired ? 'TOKEN_EXPIRED' : 'UNAUTHORIZED',
        expired ? 'Session expired, please log in again.' : 'Invalid token.');
    }
  };

  const relay = (res, { status, body }) => (status === 204 ? res.status(204).end() : res.status(status).json(body));

  function credentials(body) {
    const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body?.password === 'string' ? body.password : '';
    const details = [];
    if (!EMAIL_RE.test(email)) details.push({ field: 'email', message: 'Enter a valid email address.' });
    if (password.length < 8 || password.length > 128) {
      details.push({ field: 'password', message: 'Password must be 8-128 characters long.' });
    }
    return { email, password, details };
  }

  const pick = (src, keys) => Object.fromEntries(keys.filter((k) => src[k] !== undefined).map((k) => [k, src[k]]));

  // ---------- docs ----------
  api.get('/openapi.json', (_req, res) => res.json(openapi));

  // ---------- auth ----------
  api.post('/auth/register', wrap(async (req, res) => {
    const { email, password, details } = credentials(req.body);
    if (details.length) throw new HttpError(422, 'VALIDATION_ERROR', details.map((d) => d.message).join(' '), details);
    const hash = await bcrypt.hash(password, 10);
    try {
      const { rows } = await pool.query(
        'INSERT INTO identity.users (email, password_hash) VALUES ($1, $2) RETURNING id, email',
        [email, hash],
      );
      return res.status(201).json(issueToken(rows[0]));
    } catch (err) {
      if (err.code === '23505') throw new HttpError(409, 'EMAIL_TAKEN', 'An account with this email already exists.');
      throw err;
    }
  }));

  api.post('/auth/login', wrap(async (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const { rows } = await pool.query(
      'SELECT id, email, password_hash FROM identity.users WHERE lower(email) = $1',
      [email],
    );
    const user = rows[0];
    const ok = user ? await bcrypt.compare(password, user.password_hash) : false;
    if (!ok) throw new HttpError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.');
    return res.json(issueToken(user));
  }));

  // Everything below works on the authenticated user's data only.
  api.use(['/food-logs', '/products', '/goals', '/dashboard', '/custom-foods', '/account'], requireAuth);

  // ---------- products ----------
  api.get('/products/barcode/:code', wrap(async (req, res) => {
    relay(res, await catalog.call(`/products/barcode/${encodeURIComponent(req.params.code)}`, { userId: req.user.id }));
  }));

  // ---------- food diary ----------
  const listQuery = (q) => pick(q, ['date', 'tz', 'from', 'to', 'limit']);

  api.get('/food-logs', wrap(async (req, res) => {
    relay(res, await diary.call('/food-logs', { userId: req.user.id, query: listQuery(req.query) }));
  }));

  api.post('/food-logs', wrap(async (req, res) => {
    const body = { ...(req.body ?? {}) };
    if (body.product_id !== undefined && body.product_id !== null) {
      if (!ID_RE.test(String(body.product_id))) {
        throw new HttpError(422, 'VALIDATION_ERROR', 'product_id must be a positive integer.');
      }
      const product = await catalog.call(`/products/${body.product_id}`);
      if (product.status === 404) throw new HttpError(422, 'VALIDATION_ERROR', 'product_id does not match a known product.');
      if (product.status !== 200) return relay(res, product);
      // Values confirmed or corrected by the user win; missing ones come from the product record.
      const p = product.body;
      body.product_id = p.id;
      body.food_name ??= p.brand ? `${p.product_name} (${p.brand})` : p.product_name;
      for (const k of ['kcal_100g', 'protein_100g', 'carbs_100g', 'fat_100g']) {
        if (body[k] === undefined || body[k] === null) {
          if (p[k] !== null) body[k] = p[k];
          else delete body[k];
        }
      }
    }
    if (body.meal_type !== undefined && !MEALS.has(body.meal_type)) {
      throw new HttpError(422, 'VALIDATION_ERROR', 'meal_type must be breakfast, lunch, dinner or snack.');
    }
    relay(res, await diary.call('/food-logs', { method: 'POST', userId: req.user.id, body }));
  }));

  api.get('/food-logs/:id', wrap(async (req, res) => {
    if (!ID_RE.test(req.params.id)) throw new HttpError(404, 'FOOD_LOG_NOT_FOUND', 'Food diary entry not found.');
    relay(res, await diary.call(`/food-logs/${req.params.id}`, { userId: req.user.id }));
  }));

  api.patch('/food-logs/:id', wrap(async (req, res) => {
    if (!ID_RE.test(req.params.id)) throw new HttpError(404, 'FOOD_LOG_NOT_FOUND', 'Food diary entry not found.');
    relay(res, await diary.call(`/food-logs/${req.params.id}`, { method: 'PATCH', userId: req.user.id, body: req.body ?? {} }));
  }));

  api.delete('/food-logs/:id', wrap(async (req, res) => {
    if (!ID_RE.test(req.params.id)) throw new HttpError(404, 'FOOD_LOG_NOT_FOUND', 'Food diary entry not found.');
    relay(res, await diary.call(`/food-logs/${req.params.id}`, { method: 'DELETE', userId: req.user.id }));
  }));

  // ---------- goals ----------
  api.get('/goals', wrap(async (req, res) => {
    relay(res, await diary.call('/goals', { userId: req.user.id }));
  }));

  api.post('/goals', wrap(async (req, res) => {
    relay(res, await diary.call('/goals', { method: 'POST', userId: req.user.id, body: req.body ?? {} }));
  }));

  // ---------- custom foods (manual entry) ----------
  api.get('/custom-foods', wrap(async (req, res) => {
    relay(res, await diary.call('/custom-foods', { userId: req.user.id, query: pick(req.query, ['q']) }));
  }));

  api.post('/custom-foods', wrap(async (req, res) => {
    relay(res, await diary.call('/custom-foods', { method: 'POST', userId: req.user.id, body: req.body ?? {} }));
  }));

  api.delete('/custom-foods/:id', wrap(async (req, res) => {
    if (!ID_RE.test(req.params.id)) throw new HttpError(404, 'CUSTOM_FOOD_NOT_FOUND', 'Custom food not found.');
    relay(res, await diary.call(`/custom-foods/${req.params.id}`, { method: 'DELETE', userId: req.user.id }));
  }));

  // ---------- dashboard ----------
  async function dashboard(req, res, result) {
    if (result.status !== 200) return relay(res, result);
    const data = result.body;
    let scans = null;
    try {
      const count = await catalog.call('/scans/count', {
        query: { user_id: req.user.id, date: data.date, tz: data.tz },
      });
      if (count.status === 200) scans = count.body.scans;
    } catch {
      scans = null; // the dashboard still works if the catalog service is down
    }
    return res.json({ ...data, scans_today: scans });
  }

  api.get('/dashboard/today', wrap(async (req, res) => {
    const result = await diary.call('/dashboard/today', { userId: req.user.id, query: pick(req.query, ['date', 'tz']) });
    return dashboard(req, res, result);
  }));

  api.post('/dashboard/today', wrap(async (req, res) => {
    const result = await diary.call('/dashboard/today', {
      method: 'POST', userId: req.user.id, body: pick(req.body ?? {}, ['date', 'tz']),
    });
    return dashboard(req, res, result);
  }));

  // ---------- data rights: export and account deletion ----------
  api.get('/account/export', wrap(async (req, res) => {
    const { rows } = await pool.query('SELECT id, email, created_at FROM identity.users WHERE id = $1', [req.user.id]);
    if (!rows[0]) throw new HttpError(404, 'USER_NOT_FOUND', 'Account not found.');
    const [diaryData, catalogData] = await Promise.all([
      diary.call(`/users/${req.user.id}/data`),
      catalog.call(`/users/${req.user.id}/data`),
    ]);
    if (diaryData.status !== 200) return relay(res, diaryData);
    if (catalogData.status !== 200) return relay(res, catalogData);
    res.set('Content-Disposition', 'attachment; filename="caltrack-export.json"');
    return res.json({ exported_at: new Date().toISOString(), account: rows[0], ...diaryData.body, ...catalogData.body });
  }));

  api.delete('/account', wrap(async (req, res) => {
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const { rows } = await pool.query('SELECT password_hash FROM identity.users WHERE id = $1', [req.user.id]);
    if (!rows[0] || !(await bcrypt.compare(password, rows[0].password_hash))) {
      throw new HttpError(401, 'INVALID_CREDENTIALS', 'Password is incorrect.');
    }
    for (const svc of [diary, catalog]) {
      const r = await svc.call(`/users/${req.user.id}/data`, { method: 'DELETE' });
      if (r.status !== 204) return relay(res, r);
    }
    await pool.query('DELETE FROM identity.users WHERE id = $1', [req.user.id]);
    return res.status(204).end();
  }));

  api.use((_req, res) => sendError(res, 404, 'NOT_FOUND', 'Route not found.'));

  app.use('/api/v1', api);

  // ---------- interactive API docs ----------
  app.use('/api/docs/assets', express.static(swaggerUi.getAbsoluteFSPath(), { index: false }));
  app.get('/api/docs', (_req, res) => {
    res.type('html').send(`<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>CalTrack API docs</title><link rel="icon" href="data:,">
<link rel="stylesheet" href="/api/docs/assets/swagger-ui.css"></head>
<body><div id="swagger-ui"></div>
<script src="/api/docs/assets/swagger-ui-bundle.js"></script>
<script src="/api/docs/init.js"></script></body></html>`);
  });
  app.get('/api/docs/init.js', (_req, res) => {
    res.type('application/javascript').send(
      "window.ui = SwaggerUIBundle({ url: '/api/v1/openapi.json', dom_id: '#swagger-ui' });",
    );
  });

  app.get('/health', (_req, res) => res.json({ status: 'ok', service: 'gateway' }));

  // ---------- static web client ----------
  if (webDir) {
    app.use(express.static(path.resolve(webDir), { extensions: ['html'] }));
  }

  app.use((_req, res) => sendError(res, 404, 'NOT_FOUND', 'Not found.'));

  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    if (err instanceof HttpError) return sendError(res, err.status, err.code, err.message, err.details);
    if (err?.type === 'entity.parse.failed') return sendError(res, 400, 'INVALID_JSON', 'Request body is not valid JSON.');
    if (err?.type === 'entity.too.large') return sendError(res, 413, 'PAYLOAD_TOO_LARGE', 'Request body is too large.');
    console.error('[gateway] unexpected error', err);
    return sendError(res, 500, 'INTERNAL_ERROR', 'Unexpected error.');
  });

  return app;
}
