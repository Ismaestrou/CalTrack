import pg from 'pg';

// The gateway owns identity (users). Goals and food logs belong to the diary service.
export const SCHEMA_SQL = `
CREATE SCHEMA IF NOT EXISTS identity;

CREATE TABLE IF NOT EXISTS identity.users (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email         TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_unique ON identity.users (lower(email));
`;

export function createPool(connectionString) {
  return new pg.Pool({ connectionString, max: 10 });
}

export async function migrate(pool) {
  await pool.query(SCHEMA_SQL);
}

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
