// `npm run seed`: apply migrations and base data without starting the server.
import { migrate } from "../db/migrate";
import { pool } from "../db/pool";
import { seedBase } from "./base";

await migrate();
await seedBase();
await pool.end();
console.log("Database ready.");
