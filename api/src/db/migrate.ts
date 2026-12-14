// Applies SQL files in src/db/migrations in name order, each once, each in a
// transaction. Safe to run on every start-up: an advisory lock stops two server
// instances from migrating at the same time.
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { DEMO_SCHEMA, isDemo, pool } from "./pool";
import { config } from "../config";

const MIGRATIONS_DIR = path.resolve(process.cwd(), "src/db/migrations");

export async function migrate(log = console.log): Promise<void> {
  const client = await pool.connect();
  try {
    const schema = isDemo() ? DEMO_SCHEMA : config.DB_SCHEMA;
    await client.query(`SELECT pg_advisory_lock(${isDemo() ? 727275 : 727274})`);
    await client.query(`CREATE SCHEMA IF NOT EXISTS ${schema}`);
    await client.query(`SET search_path TO ${schema}`);
    await client.query(
      "CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())",
    );
    await client.query("CREATE TABLE IF NOT EXISTS app_secrets (name text PRIMARY KEY, value text NOT NULL)");
    const done = new Set((await client.query("SELECT name FROM schema_migrations")).rows.map((r) => r.name));
    const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith(".sql")).sort();
    for (const file of files) {
      if (done.has(file)) continue;
      const sql = await readFile(path.join(MIGRATIONS_DIR, file), "utf8");
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [file]);
        await client.query("COMMIT");
        log(`Applied migration ${file}`);
      } catch (err) {
        await client.query("ROLLBACK");
        throw new Error(`Migration ${file} failed: ${(err as Error).message}`);
      }
    }
  } finally {
    await client.query(`SELECT pg_advisory_unlock(${isDemo() ? 727275 : 727274})`).catch(() => {});
    client.release();
  }
}

// `npm run migrate` runs this file directly.
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  migrate()
    .then(() => pool.end())
    .catch((err) => {
      console.error(err.message);
      process.exit(1);
    });
}
