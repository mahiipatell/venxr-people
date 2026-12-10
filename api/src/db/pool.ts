// One shared connection pool. `query` for single statements, `tx` for anything
// that must succeed or fail as a whole.
import pg from "pg";
import { config } from "../config";

// Return DATE columns as plain "YYYY-MM-DD" strings, never as JS Dates,
// so a work date can't shift by a day when converted between time zones.
pg.types.setTypeParser(1082, (v) => v);
// The same for arrays of dates (e.g. the dates of a multi-day WFH request).
pg.types.setTypeParser(1182 as any, pg.types.getTypeParser(1009 as any)); // date[] parsed like text[]
// NUMERIC (leave days) as JS numbers.
pg.types.setTypeParser(1700, (v) => Number(v));
// BIGINT counts as numbers (they stay far below 2^53 here).
pg.types.setTypeParser(20, (v) => Number(v));

export const pool = new pg.Pool({
  connectionString: config.DATABASE_URL,
  ssl: config.databaseSsl ? { rejectUnauthorized: false } : undefined,
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
});

// Keep every query inside the app's own schema.
pool.on("connect", (client) => {
  client.query(`SET search_path TO ${config.DB_SCHEMA}`).catch((err) => console.error("search_path failed:", err.message));
});

pool.on("error", (err) => {
  // An idle client lost its connection. The pool replaces it; log and carry on.
  console.error("Postgres pool error:", err.message);
});

export type Db = pg.Pool | pg.PoolClient;

export async function query<T extends pg.QueryResultRow = any>(
  sql: string,
  params: unknown[] = [],
  db: Db = pool,
): Promise<T[]> {
  const res = await db.query<T>(sql, params);
  return res.rows;
}

export async function one<T extends pg.QueryResultRow = any>(
  sql: string,
  params: unknown[] = [],
  db: Db = pool,
): Promise<T | undefined> {
  const rows = await query<T>(sql, params, db);
  return rows[0];
}

/** Run `fn` inside a transaction: all of it commits, or none of it does. */
export async function tx<T>(fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** Serialise work per person inside a transaction (e.g. two quick taps on Submit). */
export async function lockUser(client: pg.PoolClient, userId: string): Promise<void> {
  await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [userId]);
}
