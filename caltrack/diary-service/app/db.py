"""PostgreSQL access for the diary schema (goals, food logs, custom foods)."""

import time

import psycopg
from psycopg.rows import dict_row
from psycopg.types.numeric import FloatLoader
from psycopg_pool import ConnectionPool

# Return NUMERIC columns as float so they serialize as JSON numbers.
psycopg.adapters.register_loader("numeric", FloatLoader)

SCHEMA_SQL = """
CREATE SCHEMA IF NOT EXISTS diary;

CREATE TABLE IF NOT EXISTS diary.daily_goals (
  id               BIGSERIAL PRIMARY KEY,
  user_id          UUID NOT NULL,
  target_calories  INTEGER NOT NULL,
  target_protein_g NUMERIC(6,1),
  target_carbs_g   NUMERIC(6,1),
  target_fat_g     NUMERIC(6,1),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS daily_goals_user_idx ON diary.daily_goals (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS diary.food_log_entries (
  id            BIGSERIAL PRIMARY KEY,
  user_id       UUID NOT NULL,
  product_id    BIGINT,
  food_name     TEXT NOT NULL,
  portion_grams NUMERIC(7,1) NOT NULL CHECK (portion_grams > 0),
  meal_type     TEXT NOT NULL CHECK (meal_type IN ('breakfast', 'lunch', 'dinner', 'snack')),
  calories_kcal NUMERIC(8,1) NOT NULL,
  protein_g     NUMERIC(7,2) NOT NULL,
  carbs_g       NUMERIC(7,2) NOT NULL,
  fat_g         NUMERIC(7,2) NOT NULL,
  logged_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS food_logs_user_time_idx ON diary.food_log_entries (user_id, logged_at);

CREATE TABLE IF NOT EXISTS diary.custom_foods (
  id           BIGSERIAL PRIMARY KEY,
  user_id      UUID NOT NULL,
  food_name    TEXT NOT NULL,
  kcal_100g    NUMERIC(7,1) NOT NULL,
  protein_100g NUMERIC(6,2) NOT NULL DEFAULT 0,
  carbs_100g   NUMERIC(6,2) NOT NULL DEFAULT 0,
  fat_100g     NUMERIC(6,2) NOT NULL DEFAULT 0,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS custom_foods_user_idx ON diary.custom_foods (user_id);
"""


def create_pool(database_url: str) -> ConnectionPool:
    pool = ConnectionPool(
        database_url,
        min_size=1,
        max_size=10,
        kwargs={"row_factory": dict_row},
        open=False,
    )
    for attempt in range(30):
        try:
            pool.open(wait=True, timeout=5)
            break
        except Exception:  # database not ready yet
            if attempt == 29:
                raise
            time.sleep(1)
    return pool


def migrate(pool: ConnectionPool) -> None:
    with pool.connection() as conn:
        conn.execute(SCHEMA_SQL)
