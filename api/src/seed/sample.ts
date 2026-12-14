// A small, realistic Venxr company with a month of activity, for building, demos and UAT
// rehearsals. Everything is generated relative to today, so the app always looks "live".
//
//   npm run seed:sample          load data/sample/employees.csv and generate activity
//   npm run seed:sample:clear    remove every sample person and everything they touched
//
// People, phone numbers and the office pin are fictional. The PRD (§11) says demo data is
// for building and testing only and is replaced by real data before go-live, so this
// refuses to run with NODE_ENV=production unless --force is given.
import { readFile } from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import {
  addDays,
  countLeaveDays,
  eachDate,
  isWeekend,
  istDateTime,
  leaveYearOf,
  toISTTime,
  type HalfDay,
} from "@venxr/shared";
import { config } from "../config";
import { migrate } from "../db/migrate";
import { pool, tx } from "../db/pool";
import { now, todayIST } from "../lib/clock";
import { importEmployees } from "../services/importEmployees";
import { seedBase } from "./base";

export const SAMPLE_DIR = process.env.SAMPLE_DATA_DIR ?? path.resolve(process.cwd(), "../data/sample");

/** Fictional pins. Replace with the real ones on site (Settings → Office locations). */
export const SAMPLE_PUNE = { lat: 18.5590, lng: 73.7868 };
export const SAMPLE_MUMBAI = { lat: 19.0596, lng: 72.8295 };

// Deterministic randomness, so every run produces the same shape of data.
function rng(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The CSV to load: the sample file, or (for the public demo) a fictional company's version of it. */
let csvOverride: string | null = null;
async function sampleCsv(): Promise<string> {
  return csvOverride ?? (await readFile(path.join(SAMPLE_DIR, "employees.csv"), "utf8"));
}

async function sampleEmails(): Promise<string[]> {
  const csv = await sampleCsv();
  return csv
    .trim()
    .split("\n")
    .slice(1)
    .map((l) => l.split(",")[1].trim().toLowerCase());
}

export async function clearSample(log = console.log): Promise<void> {
  const emails = await sampleEmails();
  await tx(async (c) => {
    const { rows } = await c.query("SELECT id FROM users WHERE email = ANY($1)", [emails]);
    const ids = rows.map((r) => r.id);
    if (ids.length === 0) return;
    // Rows that point at sample people without ON DELETE CASCADE go first.
    await c.query("DELETE FROM checkout_corrections WHERE user_id = ANY($1) OR decided_by = ANY($1)", [ids]);
    await c.query("DELETE FROM leave_requests WHERE user_id = ANY($1) OR approver_id = ANY($1) OR decided_by = ANY($1)", [ids]);
    await c.query("DELETE FROM day_requests WHERE user_id = ANY($1) OR approver_id = ANY($1) OR decided_by = ANY($1)", [ids]);
    await c.query("DELETE FROM leave_adjustments WHERE user_id = ANY($1) OR created_by = ANY($1)", [ids]);
    await c.query("DELETE FROM offboardings WHERE user_id = ANY($1)", [ids]);
    await c.query("UPDATE users SET manager_id = NULL WHERE manager_id = ANY($1)", [ids]);
    await c.query("DELETE FROM users WHERE id = ANY($1)", [ids]);
    log(`Removed ${ids.length} sample people and their records.`);
  });
}

export async function seedSample(log = console.log, csvText?: string): Promise<void> {
  csvOverride = csvText ?? null;
  await clearSample(() => {});
  const csv = Buffer.from(await sampleCsv());
  const result = await importEmployees(csv, { id: null, role: "superadmin" }, { anyDomain: true });
  if (result.failed > 0) throw new Error(`Sample CSV has bad rows: ${JSON.stringify(result.errors)}`);
  log(`Imported ${result.created + result.updated} sample people.`);

  const rand = rng(20261211);
  const today = todayIST();
  const nowTime = toISTTime(now()); // "HH:MM" in IST
  const holidays = new Set((await pool.query("SELECT date FROM holidays")).rows.map((r) => r.date as string));
  const isWorking = (d: string) => !isWeekend(d) && !holidays.has(d);
  /** The n-th working day after (n > 0) or before (n < 0) `from`, not counting `from`. */
  const workingDay = (from: string, n: number) => {
    let d = from;
    let left = Math.abs(n);
    while (left > 0) {
      d = addDays(d, Math.sign(n));
      if (isWorking(d)) left--;
    }
    return d;
  };
  const todayWorking = isWorking(today);
  /** Today if it's a working day, otherwise the next one: where "today" scenes go. */
  const stageDay = todayWorking ? today : workingDay(today, 1);

  await tx(async (c) => {
    const users = (
      await c.query(
        `SELECT id, email, name, gender, manager_id AS "managerId", joining_date AS "joiningDate", department
         FROM users WHERE email = ANY($1)`,
        [await sampleEmails()],
      )
    ).rows as { id: string; email: string; name: string; gender: string | null; managerId: string | null; joiningDate: string; department: string }[];
    const by = (first: string) => {
      // In the public demo the developer's own row is a fictional person.
      const key = csvOverride && first === "mahi" ? "tara" : first;
      const u = users.find((x) => x.email.startsWith(`${key}.`));
      if (!u) throw new Error(`No sample person ${first}`);
      return u;
    };

    // Locations -----------------------------------------------------------------
    const pune = await c.query(
      `UPDATE locations SET lat = $1, lng = $2, address = 'Baner, Pune (sample pin, set the real one on site)', active = true
       WHERE name = 'Venxr Pune office' AND lat IS NULL RETURNING id`,
      [SAMPLE_PUNE.lat, SAMPLE_PUNE.lng],
    );
    if (pune.rowCount) log("Set a sample pin on the Pune office and switched it on.");
    await c.query(
      `UPDATE locations SET lat = $1, lng = $2, address = 'Bandra Kurla Complex, Mumbai (sample pin)', active = true
       WHERE name = 'Client site, Mumbai' AND lat IS NULL`,
      [SAMPLE_MUMBAI.lat, SAMPLE_MUMBAI.lng],
    );
    const loc = (await c.query("SELECT id, name, lat, lng FROM locations WHERE active")).rows as { id: string; name: string; lat: number; lng: number }[];
    const puneLoc = loc.find((l) => l.name === "Venxr Pune office")!;
    const mumbaiLoc = loc.find((l) => l.name === "Client site, Mumbai");

    // Onboarding ----------------------------------------------------------------
    const notOnboarded: Record<string, "invited" | "in_progress"> = {
      "lakshmi.krishnan": "invited",
      "zoya.khan": "in_progress",
      "ishita.sen": "invited",
    };
    const relations = ["Mother", "Father", "Spouse", "Brother", "Sister"];
    for (const [i, u] of users.entries()) {
      const key = u.email.split("@")[0];
      const status: string = notOnboarded[key] ?? "complete";
      const phone = `+91 98${String(220_00000 + i * 7919).slice(0, 8)}`;
      if (status === "invited") continue;
      await c.query(
        `UPDATE users SET phone = $2, onboarding_status = $3,
           emergency_name = CASE WHEN $3 = 'complete' THEN $4 ELSE NULL END,
           emergency_relation = CASE WHEN $3 = 'complete' THEN $5 ELSE NULL END,
           emergency_phone = CASE WHEN $3 = 'complete' THEN $6 ELSE NULL END
         WHERE id = $1`,
        [u.id, phone, status, `${u.name.split(" ")[1]} (family)`, relations[i % relations.length], `+91 97${String(330_00000 + i * 6131).slice(0, 8)}`],
      );
      if (status === "complete") {
        await c.query("INSERT INTO consents (user_id, kind, version) VALUES ($1, 'location', 1) ON CONFLICT DO NOTHING", [u.id]);
      }
    }
    const active = users.filter((u) => !notOnboarded[u.email.split("@")[0]] || notOnboarded[u.email.split("@")[0]] === "in_progress");

    // Leave -----------------------------------------------------------------------
    const types = Object.fromEntries((await c.query("SELECT code, id FROM leave_types")).rows.map((r) => [r.code, r.id]));
    const busy = new Map<string, Set<string>>(); // userId -> dates with leave or a day request
    const mark = (userId: string, dates: string[]) => {
      const s = busy.get(userId) ?? new Set<string>();
      dates.forEach((d) => s.add(d));
      busy.set(userId, s);
    };
    const isBusy = (userId: string, d: string) => busy.get(userId)?.has(d) ?? false;
    const ago = (days: number) => new Date(now().getTime() - days * 86_400_000);

    async function leave(o: {
      who: string; type: "casual" | "sick"; start: string; end?: string; half?: HalfDay; reason: string;
      status: "pending" | "approved" | "rejected" | "cancelled"; approver?: string | null; decidedBy?: string;
      comment?: string; createdDaysAgo: number;
    }) {
      const u = by(o.who);
      const end = o.end ?? o.start;
      const half = o.half ?? "none";
      const days = countLeaveDays(o.start, end, half, holidays);
      const approverId = o.approver === undefined ? u.managerId : o.approver === null ? null : by(o.approver).id;
      const decided = o.status === "approved" || o.status === "rejected";
      await c.query(
        `INSERT INTO leave_requests (user_id, leave_type_id, leave_year, start_date, end_date, half, days, reason, status,
                                     approver_id, decided_by, decided_at, comment, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
        [u.id, types[o.type], leaveYearOf(o.start), o.start, end, half, days, o.reason, o.status, approverId,
          decided ? (o.decidedBy ? by(o.decidedBy).id : approverId) : null, decided ? ago(Math.max(0, o.createdDaysAgo - 1)) : null,
          o.comment ?? "", ago(o.createdDaysAgo)],
      );
      if (o.status === "pending" || o.status === "approved") mark(u.id, eachDate(o.start, end).filter(isWorking));
    }

    await leave({ who: "arjun", type: "casual", start: workingDay(today, -13), end: workingDay(today, -12), reason: "Cousin's wedding in Kochi", status: "approved", createdDaysAgo: 30 });
    await leave({ who: "neha", type: "sick", start: workingDay(today, -6), reason: "Migraine", status: "approved", createdDaysAgo: 6 });
    await leave({ who: "tanvi", type: "casual", start: stageDay, end: workingDay(stageDay, 1), reason: "Family trip to Goa", status: "approved", createdDaysAgo: 12 });
    // Aditi (a manager) is on leave today, so her team's new requests go to Nikhil.
    await leave({ who: "aditi", type: "casual", start: stageDay, reason: "Moving house", status: "approved", createdDaysAgo: 10 });
    await leave({ who: "siddharth", type: "casual", start: workingDay(today, 8), end: workingDay(today, 9), reason: "Attending a conference in Bangalore", status: "pending", createdDaysAgo: 1 });
    await leave({ who: "yash", type: "casual", start: workingDay(today, 10), reason: "Sister's graduation", status: "pending", createdDaysAgo: 0 });
    await leave({ who: "priya", type: "casual", start: workingDay(today, 6), reason: "Personal work", status: "rejected", comment: "Client pitch that day. Can you move it a week?", createdDaysAgo: 3 });
    await leave({ who: "aman", type: "sick", start: workingDay(today, -5), end: workingDay(today, -2), reason: "Dengue, doctor advised rest", status: "pending", createdDaysAgo: 4 });
    await leave({ who: "divya", type: "casual", start: workingDay(today, 9), half: "second", reason: "Bank appointment", status: "approved", createdDaysAgo: 2 });
    await leave({ who: "kabir", type: "casual", start: workingDay(today, 7), reason: "Travel plans changed", status: "cancelled", createdDaysAgo: 5 });
    // Omkar has no manager set: his request lands in the shared HR queue.
    await leave({ who: "omkar", type: "casual", start: workingDay(today, 11), reason: "Native place visit", status: "pending", approver: null, createdDaysAgo: 0 });

    // WFH, women's health WFH and On duty ---------------------------------------------
    async function day(o: {
      who: string; kind: "wfh" | "wh_wfh" | "on_duty"; dates: string[]; reason?: string;
      status: "pending" | "approved" | "rejected"; approver?: string | null; comment?: string; createdDaysAgo: number;
    }) {
      const u = by(o.who);
      const auto = o.kind === "wh_wfh";
      const approverId = auto ? null : o.approver === undefined ? u.managerId : o.approver === null ? null : by(o.approver).id;
      const decided = o.status !== "pending";
      await c.query(
        `INSERT INTO day_requests (group_id, user_id, kind, date, reason, status, approver_id, decided_by, decided_at, comment, created_at)
         SELECT $1, $2, $3, d, $4, $5, $6, $7, $8, $9, $10 FROM unnest($11::date[]) d`,
        [crypto.randomUUID(), u.id, o.kind, o.reason ?? "", o.status, approverId, decided && !auto ? approverId : null,
          decided ? ago(Math.max(0, o.createdDaysAgo - 1)) : null, o.comment ?? "", ago(o.createdDaysAgo), o.dates],
      );
      if (o.status !== "rejected") mark(u.id, o.dates);
    }

    await day({ who: "sameer", kind: "wfh", dates: [stageDay], reason: "Internet technician visiting", status: "approved", createdDaysAgo: 2 });
    await day({ who: "neha", kind: "wh_wfh", dates: [stageDay], status: "approved", createdDaysAgo: 0 });
    await day({ who: "meera", kind: "wh_wfh", dates: [workingDay(today, -4)], status: "approved", createdDaysAgo: 4 });
    await day({ who: "pooja", kind: "wfh", dates: [workingDay(today, -3)], reason: "Production release late night", status: "approved", createdDaysAgo: 5 });
    await day({ who: "varun", kind: "on_duty", dates: [stageDay], reason: "Quarterly review at client office, BKC", status: "approved", createdDaysAgo: 3 });
    await day({ who: "karan", kind: "on_duty", dates: [workingDay(today, 3), workingDay(today, 4)], reason: "Client pitches in Delhi NCR", status: "pending", createdDaysAgo: 1 });
    await day({ who: "mahi", kind: "wfh", dates: [workingDay(today, 2)], reason: "Release night support from home", status: "pending", approver: "nikhil", createdDaysAgo: 0 });
    await day({ who: "rohan", kind: "wfh", dates: [workingDay(today, 1)], reason: "Prefer to work from home", status: "rejected", comment: "Sprint demo is in the office that day.", createdDaysAgo: 2 });
    await day({ who: "dev", kind: "wfh", dates: [workingDay(today, 5), workingDay(today, 6)], reason: "Parents visiting from Indore", status: "pending", createdDaysAgo: 0 });

    // Attendance: the last ~4 weeks, plus today so far ------------------------------------
    const salesClient = new Set(["karan", "priya", "yash"]);
    const jitter = (base: { lat: number; lng: number }, m = 35) => ({
      lat: base.lat + ((rand() - 0.5) * m) / 111_000,
      lng: base.lng + ((rand() - 0.5) * m) / 105_000,
    });
    const hhmm = (mins: number) => `${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;
    const nowMins = Number(nowTime.slice(0, 2)) * 60 + Number(nowTime.slice(3, 5));

    const approvedDays = (
      await c.query("SELECT user_id AS \"userId\", date, kind FROM day_requests WHERE status = 'approved' AND user_id = ANY($1)", [users.map((u) => u.id)])
    ).rows as { userId: string; date: string; kind: string }[];
    const approvedKind = (userId: string, d: string) => approvedDays.find((r) => r.userId === userId && r.date === d)?.kind;
    const approvedLeave = (
      await c.query("SELECT user_id AS \"userId\", start_date AS s, end_date AS e FROM leave_requests WHERE status = 'approved' AND half = 'none' AND user_id = ANY($1)", [users.map((u) => u.id)])
    ).rows as { userId: string; s: string; e: string }[];
    const onLeave = (userId: string, d: string) => approvedLeave.some((l) => l.userId === userId && d >= l.s && d <= l.e);

    const special = new Set(["rohan", "varun"]); // incomplete-day stories below
    let sessions = 0;
    for (const u of active) {
      const key = u.email.split(".")[0];
      const from = u.joiningDate > addDays(today, -28) ? u.joiningDate : addDays(today, -28);
      for (const d of eachDate(from, today)) {
        if (!isWorking(d) || onLeave(u.id, d)) continue;
        const kind = approvedKind(u.id, d);
        if (!kind && isBusy(u.id, d)) continue; // pending request that day: leave it empty
        if (!kind && rand() < 0.07) continue; // the odd absent day
        if (special.has(key) && (d === workingDay(today, -2) || d === workingDay(today, -5))) continue;

        const inMins = 9 * 60 + 5 + Math.floor(rand() * 90);
        const outMins = inMins + 450 + Math.floor(rand() * 135);
        if (d === today && inMins > nowMins) continue; // hasn't arrived yet
        const open = d === today && outMins > nowMins;

        let mode = "office";
        let locationId: string | null = puneLoc.id;
        let base = SAMPLE_PUNE;
        if (kind === "on_duty") { mode = "on_duty"; locationId = null; base = SAMPLE_MUMBAI; }
        else if (kind) { mode = "wfh"; locationId = null; base = { lat: 18.52 + rand() * 0.06, lng: 73.80 + rand() * 0.08 }; }
        else if (mumbaiLoc && salesClient.has(key) && rand() < 0.3) { mode = "client"; locationId = mumbaiLoc.id; base = SAMPLE_MUMBAI; }

        const pIn = jitter(base);
        const pOut = jitter(base);
        const inAt = istDateTime(d, hhmm(inMins));
        const outAt = istDateTime(d, hhmm(outMins));
        await c.query(
          `INSERT INTO attendance_sessions (user_id, work_date, mode, location_id, in_at, in_lat, in_lng, in_accuracy,
                                            out_at, out_lat, out_lng, out_accuracy, status, minutes)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
          [u.id, d, mode, locationId, inAt, pIn.lat, pIn.lng, 8 + Math.floor(rand() * 35),
            open ? null : outAt, open ? null : pOut.lat, open ? null : pOut.lng, open ? null : 10 + Math.floor(rand() * 40),
            open ? "open" : "closed", open ? 0 : outMins - inMins],
        );
        sessions++;
      }
    }

    // Rohan forgot to check out two working days ago and has reported the real time: HR to review.
    const rohan = by("rohan");
    const d2 = workingDay(today, -2);
    const s1 = await c.query(
      `INSERT INTO attendance_sessions (user_id, work_date, mode, location_id, in_at, in_lat, in_lng, in_accuracy, status, minutes)
       VALUES ($1, $2, 'office', $3, $4, $5, $6, 18, 'incomplete', 0) RETURNING id`,
      [rohan.id, d2, puneLoc.id, istDateTime(d2, "09:48"), SAMPLE_PUNE.lat, SAMPLE_PUNE.lng],
    );
    await c.query(
      `INSERT INTO checkout_corrections (session_id, user_id, requested_out_at, reason, created_at)
       VALUES ($1, $2, $3, 'Phone died before I left; I left at 7:10 PM after the deploy.', $4)`,
      [s1.rows[0].id, rohan.id, istDateTime(d2, "19:10"), ago(1)],
    );
    // Varun's missed check-out was already corrected by HR.
    const varun = by("varun");
    const sneha = by("sneha");
    const d5 = workingDay(today, -5);
    const s2 = await c.query(
      `INSERT INTO attendance_sessions (user_id, work_date, mode, location_id, in_at, in_lat, in_lng, in_accuracy, out_at, status, minutes)
       VALUES ($1, $2, 'office', $3, $4, $5, $6, 22, $7, 'corrected', 510) RETURNING id`,
      [varun.id, d5, puneLoc.id, istDateTime(d5, "09:20"), SAMPLE_PUNE.lat, SAMPLE_PUNE.lng, istDateTime(d5, "17:50")],
    );
    await c.query(
      `INSERT INTO checkout_corrections (session_id, user_id, requested_out_at, reason, status, final_out_at, decided_by, decided_at, comment, created_at)
       VALUES ($1, $2, $3, 'Rushed out for a client call', 'approved', $3, $4, $5, 'Confirmed with Kavya', $6)`,
      [s2.rows[0].id, varun.id, istDateTime(d5, "17:50"), sneha.id, ago(3), ago(4)],
    );
    log(`Generated ${sessions + 2} attendance sessions.`);

    // Offboarding in progress (contract ends): HR has cleared, manager and finance still to do.
    const riya = by("riya");
    await c.query("UPDATE users SET is_finance = true WHERE id = $1", [by("farhan").id]);
    await c.query(
      `INSERT INTO offboardings (user_id, last_working_day, started_by, hr_cleared_by, hr_cleared_at)
       VALUES ($1, $2, $3, $3, $4)`,
      [riya.id, addDays(today, 21), sneha.id, ago(1)],
    );
    await c.query("UPDATE users SET invited_at = $2 WHERE email = ANY($1)", [
      ["lakshmi.krishnan@venanalytics.io", "ishita.sen@venanalytics.io"],
      ago(2),
    ]);

    // HR adjustment, audit trail and notifications ------------------------------------------
    const anjali = by("anjali");
    const arjun = by("arjun");
    await c.query(
      "INSERT INTO leave_adjustments (user_id, leave_year, delta, reason, created_by, created_at) VALUES ($1, $2, 1.5, $3, $4, $5)",
      [arjun.id, leaveYearOf(today), "Comp-off for the weekend production release", anjali.id, ago(8)],
    );
    await c.query(
      `INSERT INTO audit_log (actor_id, action, entity, entity_id, after, created_at) VALUES
         ($1, 'balance_adjust', 'user', $2, '{"delta":1.5,"reason":"Comp-off for the weekend production release"}', $3),
         ($4, 'approve', 'checkout_correction', $5, '{"approve":true,"comment":"Confirmed with Kavya"}', $6),
         ($1, 'update', 'location', $7, '{"active":true}', $8)`,
      [anjali.id, arjun.id, ago(8), sneha.id, s2.rows[0].id, ago(3), puneLoc.id, ago(20)],
    );

    const note = (who: string, title: string, body: string, link: string, daysAgo: number, read = false) =>
      c.query("INSERT INTO notifications (user_id, title, body, link, created_at, read_at) VALUES ($1, $2, $3, $4, $5, $6)", [
        by(who).id, title, body, link, ago(daysAgo), read ? ago(daysAgo) : null,
      ]);
    await note("nikhil", "Siddharth Menon asked for leave", "2 days", "/approvals", 1);
    await note("nikhil", "Mahi Patel asked for WFH", "Routed to you while Aditi is on leave", "/approvals", 0);
    await note("karan", "Yash Kapoor asked for leave", "1 day", "/approvals", 0);
    await note("vikram", "Karan Singh asked for On duty", "2 days", "/approvals", 1);
    await note("kavya", "Dev Saxena asked for WFH", "2 days", "/approvals", 0);
    await note("kavya", "Neha Agarwal is working from home", "Today", "/team", 0);
    await note("neha", "Aman Thakur asked for leave", "4 days, sick", "/approvals", 4);
    await note("priya", "Your casual leave was rejected", '"Client pitch that day. Can you move it a week?"', "/requests", 2);
    await note("rohan", "Your WFH request was rejected", '"Sprint demo is in the office that day."', "/requests", 1);
    await note("arjun", "HR updated your leave balance", "+1.5 days: Comp-off for the weekend production release", "/requests", 8, true);
    await note("varun", "HR corrected your check-out", "Confirmed with Kavya", "/", 3, true);
    for (const hr of ["anjali", "sneha", "rahul"]) {
      await note(hr, "Missed check-out to review", "Rohan Gupta", "/admin/corrections", 1);
      await note(hr, "Omkar Jadhav asked for leave", "No manager set: in the HR queue", "/approvals", 0);
    }
  });
  log(`Sample company ready. Log in as ${config.SUPERADMIN_EMAIL} (first super-admin) or any sample person, with DEV_SHOW_OTP=true.`);
}

async function main() {
  if (config.isProd && !process.argv.includes("--force")) {
    console.error("Refusing to load sample data with NODE_ENV=production. Add --force if you really mean it.");
    process.exit(1);
  }
  await migrate();
  await seedBase();
  if (process.argv.includes("--clear")) await clearSample();
  else await seedSample();
  await pool.end();
}

if (process.argv[1]?.endsWith("sample.ts") || process.argv[1]?.endsWith("sample.js")) {
  main().catch(async (err) => {
    console.error(err);
    await pool.end().catch(() => {});
    process.exit(1);
  });
}

