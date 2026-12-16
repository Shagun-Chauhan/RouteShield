import { Pool } from 'pg';
import type { QueryResult, QueryResultRow } from 'pg';

export const pool = process.env.DATABASE_URL
  ? new Pool({ connectionString: process.env.DATABASE_URL })
  : null;

export const databaseConfigured = pool !== null;

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  values?: (string | number | boolean | Date | null)[],
): Promise<QueryResult<T>> {
  if (!pool) {
    throw new Error('DATABASE_URL is not configured');
  }

  return pool.query<T>(text, values);
}

export async function initializeDatabase(): Promise<void> {
  if (!pool) return;

  await query(`
    CREATE TABLE IF NOT EXISTS safe_havens (
      place_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      type TEXT NOT NULL CHECK (type IN ('hospital', 'police', 'public')),
      latitude DOUBLE PRECISION NOT NULL,
      longitude DOUBLE PRECISION NOT NULL,
      distance_m INTEGER NOT NULL,
      open_now BOOLEAN,
      hours TEXT,
      source TEXT NOT NULL DEFAULT 'openstreetmap'
        CHECK (source IN ('openstreetmap', 'google_places')),
      expires_at TIMESTAMPTZ NOT NULL
    )
  `);
  // Migrate older tables created when only 'google_places' was permitted.
  await query(`
    ALTER TABLE safe_havens
    DROP CONSTRAINT IF EXISTS safe_havens_source_check
  `);
  await query(`
    ALTER TABLE safe_havens
    ALTER COLUMN source SET DEFAULT 'openstreetmap'
  `);
  await query(`
    ALTER TABLE safe_havens
    ADD CONSTRAINT safe_havens_source_check
    CHECK (source IN ('openstreetmap', 'google_places'))
  `);
  await query(`
    CREATE INDEX IF NOT EXISTS safe_havens_expires_at_idx
    ON safe_havens (expires_at)
  `);
  await query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
}
