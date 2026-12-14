// One shared connection pool. `query` for single statements, `tx` for anything
// that must succeed or fail as a whole.
import { AsyncLocalStorage } from "node:async_hooks";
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

function makePool(schema: string, max: number): pg.Pool {
  const p = new pg.Pool({
    connectionString: config.DATABASE_URL,
    ssl: config.databaseSsl ? { rejectUnauthorized: false } : undefined,
    max,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    // Keep every query inside the schema (set at connect time, before the first query runs).
    options: `-c search_path=${schema}`,
  });
  p.on("error", (err) => {
    // An idle client lost its connection. The pool replaces it; log and carry on.
    console.error("Postgres pool error:", err.message);
  });
  return p;
}

/** The public demo (a fictional company) lives in its own schema, never in the real one. */
export const DEMO_SCHEMA = `${config.DB_SCHEMA}_demo`;
const mainPool = makePool(config.DB_SCHEMA, 10);
let demoPool: pg.Pool | null = null;

/** Requests under /demo run in this context, so every query goes to the demo schema. */
export const demoContext = new AsyncLocalStorage<{ demo: true }>();
export const isDemo = () => demoContext.getStore()?.demo === true;
export const inDemo = <T>(fn: () => T): T => demoContext.run({ demo: true }, fn);

function activePool(): pg.Pool {
  if (!isDemo()) return mainPool;
  return (demoPool ??= makePool(DEMO_SCHEMA, 4));
}

/** The pool for the current request: the real schema, or the demo schema under /demo. */
export const pool: pg.Pool = new Proxy({} as pg.Pool, {
  get(_t, key) {
    const p = activePool() as any;
    const v = p[key];
    return typeof v === "function" ? v.bind(p) : v;
  },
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
