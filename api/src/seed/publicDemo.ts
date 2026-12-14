// The public demo: a fictional company, "Lumora Labs", in its own schema (venxr_demo).
// Anyone can open the demo site and click "Try as Employee / Manager / HR". Every night it is
// wiped and rebuilt, so whatever visitors change disappears. Real Venxr data is never touched:
// everything here runs inside inDemo(), so every query goes to the demo schema.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { addDays, istDateTime } from "@venxr/shared";
import { DEMO_SCHEMA, inDemo, pool } from "../db/pool";
import { migrate } from "../db/migrate";
import { todayIST } from "../lib/clock";
import { seedBase } from "./base";
import { SAMPLE_DIR, seedSample } from "./sample";

export const DEMO_COMPANY = "Lumora Labs";
const DOMAIN = "lumoralabs.demo";

/** The sample team, moved to the fictional company (fictional names and emails). */
async function demoCsv(): Promise<string> {
  const csv = await readFile(path.join(SAMPLE_DIR, "employees.csv"), "utf8");
  return csv
    .replace(/Mahi Patel,mahi\.patel@/g, "Tara Mehra,tara.mehra@")
    .replace(/@venxr\.tech|@venanalytics\.io/g, `@${DOMAIN}`);
}

let resetting: Promise<void> | null = null;

/** Wipe and rebuild the demo company. Safe to call at any time; calls in flight are shared. */
export function resetDemo(log = console.log): Promise<void> {
  resetting ??= inDemo(async () => {
    try {
      await pool.query(`DROP SCHEMA IF EXISTS ${DEMO_SCHEMA} CASCADE`);
      await migrate(() => {});
      await seedBase(() => {});
      await seedSample(() => {}, await demoCsv());
      await extras();
      log(`Demo reset: ${DEMO_COMPANY} rebuilt in ${DEMO_SCHEMA}.`);
    } finally {
      resetting = null;
    }
  });
  return resetting;
}

/** Is the demo company there? (Used at start-up to build it the first time.) */
export async function demoReady(): Promise<boolean> {
  return inDemo(async () => {
    try {
      const r = await pool.query("SELECT 1 FROM users WHERE email = $1", [`tanvi.shah@${DOMAIN}`]);
      return (r.rowCount ?? 0) > 0;
    } catch {
      return false;
    }
  });
}

/** Things the generic sample doesn't have: the office boundary, goals, a review cycle, pauses, badges. */
async function extras() {
  const id = async (first: string) =>
    (await pool.query("SELECT id FROM users WHERE email LIKE $1", [`${first}.%@${DOMAIN}`])).rows[0]?.id as string;
  const today = todayIST();

  // The office: renamed, with a 4-corner boundary.
  await pool.query(`UPDATE locations SET name = 'Lumora Labs HQ, Pune', address = 'Baner, Pune (fictional)' WHERE name = 'Venxr Pune office'`);
  await pool.query(`UPDATE locations SET name = 'Client site, Mumbai (fictional)' WHERE name = 'Client site, Mumbai'`);
  await pool.query(
    `UPDATE locations SET corners = $1::jsonb WHERE name = 'Lumora Labs HQ, Pune'`,
    [JSON.stringify([[18.5585, 73.7863], [18.5585, 73.7873], [18.5595, 73.7873], [18.5595, 73.7863]])],
  );

  // Everyone the visitor can be is fully set up, with a profile.
  const tanvi = await id("tanvi"), aditi = await id("aditi"), sneha = await id("sneha"), meera = await id("meera");
  const arjun = await id("arjun"), rohan = await id("rohan"), nikhil = await id("nikhil"), sameer = await id("sameer");
  await pool.query(
    `UPDATE users SET onboarding_status = 'complete', phone = COALESCE(phone, '+91 90000 0' || lpad((random()*9999)::int::text, 4, '0'))
     WHERE id = ANY($1)`,
    [[tanvi, aditi, sneha, meera]],
  );

  // The three people a visitor can be are at work today, and the manager has things to approve.
  await pool.query(`DELETE FROM leave_requests WHERE user_id = ANY($1) AND $2 BETWEEN start_date AND end_date`, [[tanvi, aditi, sneha], today]);
  await pool.query(`DELETE FROM day_requests WHERE user_id = ANY($1) AND date = $2`, [[tanvi, aditi, sneha], today]);
  await pool.query(`DELETE FROM attendance_sessions WHERE user_id = ANY($1) AND work_date = $2`, [[tanvi, aditi, sneha], today]);
  const earned = (await pool.query(`SELECT id FROM leave_types WHERE code = 'casual'`)).rows[0].id;
  const nextWork = (n: number) => {
    let d = today;
    while (n > 0) { d = addDays(d, 1); const wd = new Date(`${d}T00:00:00Z`).getUTCDay(); if (wd !== 0 && wd !== 6) n--; }
    return d;
  };
  const leaveYear = Number(today.slice(5, 7)) >= 4 ? Number(today.slice(0, 4)) : Number(today.slice(0, 4)) - 1;
  await pool.query(
    `INSERT INTO leave_requests (user_id, leave_type_id, leave_year, start_date, end_date, days, reason, status, approver_id, created_at)
     VALUES ($1, $2, $3, $4, $4, 1, 'Cousin''s wedding in Nashik', 'pending', $5, now() - interval '3 hours'),
            ($6, $2, $3, $7, $7, 1, 'Doctor''s appointment', 'pending', $5, now() - interval '1 day')`,
    [arjun, earned, leaveYear, nextWork(8), aditi, await id("tara"), nextWork(9)],
  );
  await pool.query(
    `INSERT INTO day_requests (group_id, user_id, kind, date, reason, status, approver_id, created_at)
     VALUES (gen_random_uuid(), $1, 'wfh', $2, 'Waiting for a furniture delivery', 'pending', $3, now() - interval '5 hours')`,
    [rohan, nextWork(2), aditi],
  );

  // Pauses: people who stepped out of the office boundary on recent days.
  const recent = await pool.query(
    `SELECT id, in_at, out_at FROM attendance_sessions
     WHERE mode = 'office' AND status = 'closed' AND out_at IS NOT NULL AND work_date >= $1
     ORDER BY random() LIMIT 18`,
    [addDays(today, -14)],
  );
  for (const s of recent.rows) {
    const start = new Date(+new Date(s.in_at) + (3 + Math.random() * 2) * 3600_000);
    const mins = 15 + Math.floor(Math.random() * 40);
    const end = new Date(+start + mins * 60_000);
    if (end >= new Date(s.out_at)) continue;
    await pool.query(`INSERT INTO attendance_pauses (session_id, started_at, ended_at, minutes) VALUES ($1, $2, $3, $4)`, [s.id, start, end, mins]);
    await pool.query(`UPDATE attendance_sessions SET paused_minutes = paused_minutes + $2, minutes = GREATEST(0, minutes - $2) WHERE id = $1`, [s.id, mins]);
  }

  // Goals (agreed) for the employee persona and two engineers.
  const goals: [string, string, string, number, number][] = [
    [tanvi, meera, "Redesign the onboarding flow", 40, 70],
    [tanvi, meera, "Run 6 user interviews a month", 30, 50],
    [tanvi, meera, "Build the design system", 30, 35],
    [arjun, aditi, "Cut API response time by 30%", 50, 60],
    [arjun, aditi, "Mentor two junior developers", 50, 40],
    [rohan, aditi, "Ship the reporting module", 60, 80],
    [rohan, aditi, "Write tests for the billing service", 40, 25],
  ];
  for (const [owner, by, title, weight, progress] of goals) {
    await pool.query(
      `INSERT INTO goals (owner_id, title, weight, progress, status, agreed_by, agreed_at, created_by) VALUES ($1, $2, $3, $4, 'agreed', $5, now(), $5)`,
      [owner, title, weight, progress, by],
    );
  }

  // An open review cycle: Tanvi's self-review is due, Rohan's is waiting for Aditi to rate.
  const cycle = await pool.query(
    `INSERT INTO appraisal_cycles (name, period_start, period_end, joined_before, self_due, manager_due, close_due, status, created_by, opened_at)
     VALUES ('H2 2026', '2026-07-01', '2026-12-31', '2026-12-01', $1, $2, $3, 'open', $4, now()) RETURNING id`,
    [addDays(today, 6), addDays(today, 13), addDays(today, 20), sneha],
  );
  const c = cycle.rows[0].id;
  await pool.query(`INSERT INTO appraisals (cycle_id, employee_id, manager_id) VALUES ($1, $2, $3), ($1, $4, $5)`, [c, tanvi, meera, arjun, aditi]);
  await pool.query(`INSERT INTO appraisals (cycle_id, employee_id, manager_id, status, self_at, win) VALUES ($1, $2, $3, 'manager', now(), 'Shipped the reporting module two weeks early.')`, [c, rohan, aditi]);

  // Recognition badges.
  const badge = async (name: string) => (await pool.query("SELECT id FROM badges ORDER BY (name = $1) DESC LIMIT 1", [name])).rows[0].id;
  const awards: [string, string, string, number][] = [
    [tanvi, meera, "Her onboarding redesign cut drop-off in half.", 3],
    [rohan, aditi, "Fixed the billing bug at midnight before the launch.", 6],
    [sameer, meera, "Turned a vague brief into a clear roadmap in a day.", 9],
    [arjun, nikhil, "Mentored the new joiners through their first release.", 12],
  ];
  for (const [user, by, citation, daysAgo] of awards) {
    await pool.query(
      `INSERT INTO badge_awards (badge_id, user_id, citation, status, given_by, awarded_at, created_at) VALUES ($1, $2, $3, 'awarded', $4, $5, $5)`,
      [await badge("Team Player"), user, citation, by, istDateTime(addDays(today, -daysAgo), "11:00")],
    );
  }
}
