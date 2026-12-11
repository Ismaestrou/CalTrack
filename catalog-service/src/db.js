import pg from 'pg';

// numeric columns are returned as strings by default; convert them to numbers.
pg.types.setTypeParser(1700, (v) => (v === null ? null : Number(v)));

export const SCHEMA_SQL = `
CREATE SCHEMA IF NOT EXISTS catalog;

CREATE TABLE IF NOT EXISTS catalog.food_products (
  id                 BIGSERIAL PRIMARY KEY,
  barcode            VARCHAR(14) NOT NULL UNIQUE,
  product_name       TEXT NOT NULL,
  brand              TEXT,
  serving_size       TEXT,
  serving_quantity_g NUMERIC(7,1),
  kcal_100g          NUMERIC(7,1),
  protein_100g       NUMERIC(6,2),
  carbs_100g         NUMERIC(6,2),
  fat_100g           NUMERIC(6,2),
  source             TEXT NOT NULL DEFAULT 'openfoodfacts',
  fetched_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS catalog.scan_events (
  id            BIGSERIAL PRIMARY KEY,
  user_id       UUID NOT NULL,
  barcode       VARCHAR(32) NOT NULL,
  lookup_status TEXT NOT NULL CHECK (lookup_status IN ('found', 'cached', 'not_found', 'invalid', 'provider_error')),
  scanned_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS scan_events_user_time_idx ON catalog.scan_events (user_id, scanned_at);
`;

export function createPool(connectionString) {
  return new pg.Pool({ connectionString, max: 10 });
}

export async function migrate(pool) {
  await pool.query(SCHEMA_SQL);
}

/** Retries the first connection so the service can start before the database is ready. */
export async function waitForDatabase(pool, attempts = 30) {
  for (let i = 1; i <= attempts; i += 1) {
    try {
      await pool.query('SELECT 1');
      return;
    } catch (err) {
      if (i === attempts) throw err;
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}
