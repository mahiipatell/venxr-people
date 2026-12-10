// Load test: the 9:30 AM rush. Run against a LOCAL server with the demo company:
//   npm run seed:demo && npm run dev   (in one terminal)
//   npm run loadtest                    (in another)
// 1. 200 different people check in at the same moment.
// 2. 30 seconds of sustained traffic on the Home screen endpoint from 50 connections.
import autocannon from "autocannon";
import { pool } from "../src/db/pool";
import { signAccessToken } from "../src/lib/tokens";
import { DEMO_DOMAIN, DEMO_OFFICE } from "../src/seed/demo";

const BASE = process.env.LOADTEST_URL ?? "http://localhost:4000";

const { rows: people } = await pool.query<{ id: string }>(
  "SELECT id FROM users WHERE email LIKE $1 ORDER BY email LIMIT 200",
  [`%@${DEMO_DOMAIN}`],
);
if (people.length < 200) throw new Error("Run `npm run seed:demo` first.");
await pool.query("DELETE FROM attendance_sessions WHERE user_id = ANY($1)", [people.map((p) => p.id)]);
await pool.query(
  `INSERT INTO consents (user_id, kind, version) SELECT unnest($1::uuid[]), 'location', 1 ON CONFLICT DO NOTHING`,
  [people.map((p) => p.id)],
);
const tokens = people.map((p) => signAccessToken(p.id));

// 1. Burst: 200 simultaneous check-ins.
const started = Date.now();
const timings: number[] = [];
const results = await Promise.all(
  tokens.map(async (t) => {
    const t0 = Date.now();
    const r = await fetch(`${BASE}/attendance/check-in`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${t}` },
      body: JSON.stringify({ mode: "office", lat: DEMO_OFFICE.lat + Math.random() * 0.0003, lng: DEMO_OFFICE.lng, accuracy: 20 }),
    });
    timings.push(Date.now() - t0);
    return r.status;
  }),
);
timings.sort((a, b) => a - b);
const pct = (p: number) => timings[Math.min(timings.length - 1, Math.floor((p / 100) * timings.length))];
console.log("\n200 simultaneous check-ins");
console.log(`  succeeded: ${results.filter((s) => s === 201).length}/200, errors: ${results.filter((s) => s >= 500).length}`);
console.log(`  total time: ${Date.now() - started} ms; median ${pct(50)} ms, p95 ${pct(95)} ms, max ${timings.at(-1)} ms`);

// 2. Sustained load on the Home screen.
let i = 0;
const result = await autocannon({
  url: `${BASE}/attendance/today`,
  connections: 50,
  duration: 30,
  requests: [{ setupRequest: (req) => ({ ...req, headers: { authorization: `Bearer ${tokens[i++ % tokens.length]}` } }) }],
});
console.log("\n30 s of Home screen traffic, 50 connections");
console.log(`  requests: ${result.requests.total}, ${Math.round(result.requests.average)}/s`);
console.log(`  latency: median ${result.latency.p50} ms, p97.5 ${result.latency.p97_5} ms, p99 ${result.latency.p99} ms`);
console.log(`  errors: ${result.errors}, non-2xx: ${result.non2xx}`);
await pool.end();
