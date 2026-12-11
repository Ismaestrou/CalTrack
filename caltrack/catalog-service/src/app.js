import express from 'express';
import { validateBarcode } from './barcode.js';
import { missingFields, normalizeOffProduct } from './normalize.js';
import { ProviderUnavailableError } from './offClient.js';

const PRODUCT_COLUMNS = `id, barcode, product_name, brand, serving_size, serving_quantity_g,
  kcal_100g, protein_100g, carbs_100g, fat_100g, source, fetched_at`;

function sendError(res, status, code, message, details) {
  res.status(status).json({ error: { code, message, ...(details ? { details } : {}) } });
}

function toApiProduct(row, lookupStatus) {
  return {
    ...row,
    id: Number(row.id),
    lookup_status: lookupStatus,
    missing_fields: missingFields(row),
    basis: 'per_100g',
  };
}

function isValidTimeZone(tz) {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Builds the catalog service app.
 * @param {{ pool: import('pg').Pool, offClient: { getProduct(code: string): Promise<object|null> },
 *           cacheTtlHours?: number, internalToken?: string }} deps
 */
export function createApp({ pool, offClient, cacheTtlHours = 168, internalToken }) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '50kb' }));

  app.get('/health', (_req, res) => res.json({ status: 'ok', service: 'catalog' }));

  // Only the gateway may call this service (shared secret on the internal network).
  app.use((req, res, next) => {
    if (internalToken && req.get('X-Internal-Token') !== internalToken) {
      return sendError(res, 401, 'UNAUTHORIZED', 'Missing or invalid internal token.');
    }
    return next();
  });

  async function recordScan(userId, barcode, status) {
    if (!userId || !UUID_RE.test(userId)) return;
    await pool.query(
      'INSERT INTO catalog.scan_events (user_id, barcode, lookup_status) VALUES ($1, $2, $3)',
      [userId, String(barcode).slice(0, 32), status],
    );
  }

  async function upsertProduct(p) {
    const { rows } = await pool.query(
      `INSERT INTO catalog.food_products
         (barcode, product_name, brand, serving_size, serving_quantity_g, kcal_100g, protein_100g, carbs_100g, fat_100g, source, fetched_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, now())
       ON CONFLICT (barcode) DO UPDATE SET
         product_name = EXCLUDED.product_name, brand = EXCLUDED.brand,
         serving_size = EXCLUDED.serving_size, serving_quantity_g = EXCLUDED.serving_quantity_g,
         kcal_100g = EXCLUDED.kcal_100g, protein_100g = EXCLUDED.protein_100g,
         carbs_100g = EXCLUDED.carbs_100g, fat_100g = EXCLUDED.fat_100g,
         source = EXCLUDED.source, fetched_at = now()
       RETURNING ${PRODUCT_COLUMNS}`,
      [p.barcode, p.product_name, p.brand, p.serving_size, p.serving_quantity_g,
        p.kcal_100g, p.protein_100g, p.carbs_100g, p.fat_100g, p.source],
    );
    return rows[0];
  }

  // Barcode lookup: validate -> cache -> Open Food Facts -> normalize -> cache.
  app.get('/products/barcode/:code', async (req, res, next) => {
    const userId = req.get('X-User-Id');
    try {
      const check = validateBarcode(req.params.code);
      if (!check.ok) {
        await recordScan(userId, req.params.code, 'invalid');
        return sendError(res, 400, 'INVALID_BARCODE', check.reason);
      }
      const { code } = check;

      const cached = (
        await pool.query(`SELECT ${PRODUCT_COLUMNS} FROM catalog.food_products WHERE barcode = $1`, [code])
      ).rows[0];
      const fresh = cached && Date.now() - new Date(cached.fetched_at).getTime() < cacheTtlHours * 3600 * 1000;
      if (fresh) {
        await recordScan(userId, code, 'cached');
        return res.json(toApiProduct(cached, 'cached'));
      }

      let offProduct;
      try {
        offProduct = await offClient.getProduct(code);
      } catch (err) {
        if (!(err instanceof ProviderUnavailableError)) throw err;
        if (cached) {
          // Stale cache is better than nothing when the provider is down.
          await recordScan(userId, code, 'cached');
          return res.json(toApiProduct(cached, 'cached'));
        }
        await recordScan(userId, code, 'provider_error');
        return sendError(res, 503, 'PROVIDER_UNAVAILABLE',
          'The product database is not reachable right now. You can enter the food manually.');
      }

      if (!offProduct) {
        await recordScan(userId, code, 'not_found');
        return sendError(res, 404, 'PRODUCT_NOT_FOUND',
          'No product found for this barcode. You can enter the food manually.', { barcode: code });
      }

      const saved = await upsertProduct(normalizeOffProduct(code, offProduct));
      await recordScan(userId, code, 'found');
      return res.json(toApiProduct(saved, 'found'));
    } catch (err) {
      return next(err);
    }
  });

  // Internal: product by id (used by the gateway to link diary entries to products).
  app.get('/products/:id', async (req, res, next) => {
    try {
      if (!/^\d+$/.test(req.params.id)) return sendError(res, 400, 'VALIDATION_ERROR', 'Product id must be an integer.');
      const { rows } = await pool.query(`SELECT ${PRODUCT_COLUMNS} FROM catalog.food_products WHERE id = $1`, [req.params.id]);
      if (!rows[0]) return sendError(res, 404, 'PRODUCT_NOT_FOUND', 'Product not found.');
      return res.json(toApiProduct(rows[0], 'cached'));
    } catch (err) {
      return next(err);
    }
  });

  // Internal: number of scans for a user on a local calendar date.
  app.get('/scans/count', async (req, res, next) => {
    try {
      const { user_id: userId, date, tz = 'UTC' } = req.query;
      if (!UUID_RE.test(String(userId))) return sendError(res, 400, 'VALIDATION_ERROR', 'user_id must be a UUID.');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) return sendError(res, 400, 'VALIDATION_ERROR', 'date must be YYYY-MM-DD.');
      if (!isValidTimeZone(String(tz))) return sendError(res, 400, 'VALIDATION_ERROR', 'tz must be an IANA time zone.');
      const { rows } = await pool.query(
        `SELECT count(*)::int AS scans FROM catalog.scan_events
          WHERE user_id = $1 AND (scanned_at AT TIME ZONE $2)::date = $3::date`,
        [userId, tz, date],
      );
      return res.json({ user_id: userId, date, scans: rows[0].scans });
    } catch (err) {
      return next(err);
    }
  });

  // Internal: data export and deletion for a user (GDPR workflow driven by the gateway).
  app.get('/users/:userId/data', async (req, res, next) => {
    try {
      if (!UUID_RE.test(req.params.userId)) return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid user id.');
      const { rows } = await pool.query(
        'SELECT barcode, lookup_status, scanned_at FROM catalog.scan_events WHERE user_id = $1 ORDER BY scanned_at',
        [req.params.userId],
      );
      return res.json({ scan_events: rows });
    } catch (err) {
      return next(err);
    }
  });

  app.delete('/users/:userId/data', async (req, res, next) => {
    try {
      if (!UUID_RE.test(req.params.userId)) return sendError(res, 400, 'VALIDATION_ERROR', 'Invalid user id.');
      await pool.query('DELETE FROM catalog.scan_events WHERE user_id = $1', [req.params.userId]);
      return res.status(204).end();
    } catch (err) {
      return next(err);
    }
  });

  app.use((_req, res) => sendError(res, 404, 'NOT_FOUND', 'Route not found.'));

  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    console.error('[catalog] unexpected error', err);
    sendError(res, 500, 'INTERNAL_ERROR', 'Unexpected error in the catalog service.');
  });

  return app;
}
