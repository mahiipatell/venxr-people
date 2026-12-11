// Team views for managers (their whole reporting line) and HR (everyone).
// Women's health days always appear as plain "WFH" here.
import { Router } from "express";
import { shiftHours } from "../lib/shift";
import { isWednesday, weekOf } from "../lib/wfhPolicy";
import QueryStream from "pg-query-stream";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { addDays, eachDate, firstOfMonth, isWeekend, lastOfMonth, toISTTime } from "@venxr/shared";
import { notify } from "../lib/notify";
import { one, pool, query } from "../db/pool";
import { badRequest, forbidden } from "../lib/errors";
import { todayIST } from "../lib/clock";
import { visibleUserIds } from "../lib/hierarchy";
import { signFileLink } from "../lib/tokens";
import { isHR, me, type AuthUser } from "../middleware/auth";
import { closeStaleSessions } from "./attendance";

export const teamRouter = Router();

function nextWorkingDay(date: string, holidays: Set<string>): string {
  let d = addDays(date, 1);
  for (let i = 0; i < 30 && (isWeekend(d) || holidays.has(d)); i++) d = addDays(d, 1);
  return d;
}

/** A friendly reminder to check in, from a manager (or HR) to someone in their line. Once a day per person. */
teamRouter.post("/nudge/:userId", async (req, res) => {
  const user = me(req);
  const ids = await visibleUserIds(user);
  if (ids !== null && !ids.includes(req.params.userId)) throw forbidden("This person isn't in your reporting line.");
  const already = await query(
    `SELECT 1 FROM notifications WHERE user_id = $1 AND title = 'Reminder: check in for today'
     AND created_at > now() - interval '12 hours' LIMIT 1`,
    [req.params.userId],
  );
  if (already.length === 0) {
    await notify(req.params.userId, "Reminder: check in for today", `From ${user.name}`, "/");
  }
  res.json({ ok: true, alreadySent: already.length > 0 });
});

const isDate = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);

/** Managers see their reporting line; HR sees everyone. Others get 403. */
async function scope(user: AuthUser): Promise<string[] | null> {
  const ids = await visibleUserIds(user);
  if (ids !== null && ids.length === 0) {
    // A manager HR has just added has no one reporting yet: show an empty team, not an error.
    const flagged = await one("SELECT 1 FROM users WHERE id = $1 AND is_manager", [user.id]);
    if (!flagged) throw forbidden("Team views are for managers and HR.");
  }
  return ids;
}

/** Today's team, grouped: In office, WFH, On duty, On leave, Not checked in yet. */
teamRouter.get("/today", async (req, res) => {
  const user = me(req);
  const ids = await scope(user);
  await closeStaleSessions();
  const today = todayIST();
  const rows = await query(
    `SELECT u.id, u.name, u.designation, u.department, u.photo_file_id AS "photoId",
            u.manager_id AS "managerId", mg.name AS "managerName",
            s.first_in AS "firstIn", s.open_now AS "openNow", s.modes, s.location_name AS "locationName",
            dr.kind AS "dayKind",
            lv.half AS "leaveHalf", lv.end_date AS "leaveEnd"
     FROM users u
     LEFT JOIN LATERAL (
       SELECT min(a.in_at) AS first_in, bool_or(a.status = 'open') AS open_now,
              array_agg(DISTINCT a.mode) AS modes, max(l.name) AS location_name
       FROM attendance_sessions a LEFT JOIN locations l ON l.id = a.location_id
       WHERE a.user_id = u.id AND a.work_date = $1
     ) s ON true
     LEFT JOIN LATERAL (
       SELECT kind FROM day_requests WHERE user_id = u.id AND date = $1 AND status = 'approved' LIMIT 1
     ) dr ON true
     LEFT JOIN LATERAL (
       SELECT half, end_date FROM leave_requests WHERE user_id = u.id AND status = 'approved'
         AND $1 BETWEEN start_date AND end_date LIMIT 1
     ) lv ON true
     LEFT JOIN users mg ON mg.id = u.manager_id
     WHERE u.status = 'active' AND u.id <> $2 AND ($3::uuid[] IS NULL OR u.id = ANY($3::uuid[]))
     ORDER BY u.name`,
    [today, user.id, ids],
  );
  const holidaySetCache = new Set(
    (await query<{ date: string }>("SELECT date FROM holidays WHERE date BETWEEN $1 AND ($1::date + 60)", [today])).map((h) => h.date),
  );
  // Fixed Wednesday WFH (WFH Policy 2.1): everyone is WFH on a working Wednesday unless they swapped it.
  const wednesdayWfh = isWednesday(today) && !holidaySetCache.has(today);
  const swapped = wednesdayWfh
    ? new Set((await query<{ userId: string }>(
        `SELECT DISTINCT user_id AS "userId" FROM day_requests WHERE kind = 'wed_swap' AND status = 'approved' AND date BETWEEN $1 AND $2`,
        [weekOf(today).monday, weekOf(today).friday],
      )).map((r) => r.userId))
    : new Set<string>();
  const people = rows.map((r) => {
    const modes: string[] = r.modes?.filter(Boolean) ?? [];
    let group: "in_office" | "wfh" | "on_duty" | "on_leave" | "not_in";
    if (modes.includes("office") || modes.includes("client")) group = "in_office";
    else if (modes.includes("on_duty") || r.dayKind === "on_duty") group = "on_duty";
    else if (r.leaveHalf === "none") group = "on_leave";
    else if (modes.includes("wfh") || (r.dayKind && r.dayKind !== "on_duty") || (wednesdayWfh && !swapped.has(r.id))) group = "wfh";
    else if (r.leaveHalf) group = "on_leave";
    else group = "not_in";
    return {
      id: r.id,
      name: r.name,
      designation: r.designation,
      department: r.department,
      managerId: r.managerId,
      managerName: r.managerName,
      photoUrl: r.photoId ? signFileLink(r.photoId) : null,
      group,
      checkedIn: Boolean(r.firstIn),
      checkedInAt: r.firstIn,
      workingNow: Boolean(r.openNow),
      locationName: r.locationName,
      halfDayLeave: r.leaveHalf && r.leaveHalf !== "none" ? r.leaveHalf : null,
      backOn: r.leaveEnd ? nextWorkingDay(r.leaveEnd, holidaySetCache) : null,
    };
  });
  res.json({ date: today, people, shift: await shiftHours() });
});

/** Attendance for any day: one row per person. */
teamRouter.get("/attendance", async (req, res) => {
  const user = me(req);
  const ids = await scope(user);
  const date = isDate(req.query.date) ? req.query.date : todayIST();
  const rows = await query(
    `SELECT u.id, u.name, u.designation, u.department, u.employee_code AS "employeeCode",
            min(a.in_at) AS "firstIn", max(a.out_at) AS "lastOut",
            coalesce(sum(a.minutes), 0)::int AS minutes,
            bool_or(a.status = 'open') AS "openNow", bool_or(a.status = 'incomplete') AS incomplete,
            bool_or(a.status = 'corrected') AS corrected,
            array_remove(array_agg(DISTINCT a.mode), NULL) AS modes,
            array_remove(array_agg(DISTINCT l.name), NULL) AS locations,
            max(dr.kind) AS "dayKind", max(lv.type_name) AS "leaveType", max(lv.half) AS "leaveHalf"
     FROM users u
     LEFT JOIN attendance_sessions a ON a.user_id = u.id AND a.work_date = $1
     LEFT JOIN locations l ON l.id = a.location_id
     LEFT JOIN LATERAL (
       SELECT kind FROM day_requests WHERE user_id = u.id AND date = $1 AND status = 'approved' LIMIT 1
     ) dr ON true
     LEFT JOIN LATERAL (
       SELECT t.name AS type_name, r.half FROM leave_requests r JOIN leave_types t ON t.id = r.leave_type_id
       WHERE r.user_id = u.id AND r.status = 'approved' AND $1 BETWEEN r.start_date AND r.end_date LIMIT 1
     ) lv ON true
     WHERE u.status = 'active' AND ($4 OR u.id <> $2) AND ($3::uuid[] IS NULL OR u.id = ANY($3::uuid[]))
     GROUP BY u.id ORDER BY u.name`,
    [date, user.id, ids, req.query.all === "1" && isHR(user)],
  );
  // Women's health days read as plain WFH here, like everywhere else in Team.
  res.json({
    date,
    rows: rows.map(({ dayKind, ...r }) => ({
      ...r,
      approvedDay: dayKind ? (dayKind === "on_duty" ? "on_duty" : "wfh") : null,
    })),
  });
});

/**
 * CSV export: one row per person per working day. Streamed straight from the
 * database, so 50,000 rows use no more memory than 50.
 */
teamRouter.get("/attendance.csv", async (req, res) => {
  const user = me(req);
  const ids = await scope(user);
  const from = isDate(req.query.from) ? req.query.from : firstOfMonth(todayIST());
  const to = isDate(req.query.to) ? req.query.to : todayIST();
  if (to < from) throw badRequest("BAD_RANGE", "The end date can't be before the start date.");
  if (eachDate(from, to).length > 93) throw badRequest("RANGE_TOO_LONG", "Export up to 3 months at a time.");
  await csvExport(res, from, to, ids);
});

export async function csvExport(res: import("express").Response, from: string, to: string, ids: string[] | null) {
  const client = await pool.connect();
  try {
    const stream = client.query(
      new QueryStream(
        `WITH days AS (
           SELECT d::date AS date FROM generate_series($1::date, $2::date, interval '1 day') d
           WHERE extract(isodow FROM d) < 6 AND d::date NOT IN (SELECT date FROM holidays)
         ),
         s AS (
           SELECT user_id, work_date, min(in_at) AS first_in, max(out_at) AS last_out,
                  sum(minutes)::int AS minutes, bool_or(status = 'incomplete') AS incomplete,
                  bool_or(status = 'corrected') AS corrected, string_agg(DISTINCT mode, '+') AS modes
           FROM attendance_sessions WHERE work_date BETWEEN $1 AND $2 GROUP BY user_id, work_date
         )
         SELECT u.name, u.email, u.department, d.date, s.first_in, s.last_out, s.minutes, s.incomplete,
                s.corrected, s.modes, lv.half AS leave_half, dr.kind AS day_kind
         FROM users u CROSS JOIN days d
         LEFT JOIN s ON s.user_id = u.id AND s.work_date = d.date
         LEFT JOIN LATERAL (SELECT half FROM leave_requests WHERE user_id = u.id AND status = 'approved'
                            AND d.date BETWEEN start_date AND end_date LIMIT 1) lv ON true
         LEFT JOIN LATERAL (SELECT kind FROM day_requests WHERE user_id = u.id AND status = 'approved'
                            AND date = d.date LIMIT 1) dr ON true
         WHERE u.status = 'active' AND d.date >= u.joining_date
           AND ($3::uuid[] IS NULL OR u.id = ANY($3::uuid[]))
         ORDER BY u.name, u.email, d.date`,
        [from, to, ids],
        { batchSize: 500 },
      ),
    );
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="venxr-attendance-${from}-to-${to}.csv"`);
    res.write("﻿Name,Email,Department,Date,Status,Check-in,Check-out,Minutes,Hours\n");
    const toCsv = new Transform({
      objectMode: true,
      transform(r, _enc, done) {
        const status = r.incomplete
          ? "Incomplete"
          : r.modes
            ? r.modes.includes("office") || r.modes.includes("client")
              ? "Present"
              : r.modes.includes("on_duty")
                ? "On duty"
                : "WFH"
            : r.leave_half
              ? r.leave_half === "none" ? "Leave" : "Half-day leave"
              : r.day_kind
                ? r.day_kind === "on_duty" ? "On duty (no check-in)" : "WFH (no check-in)"
                : "Absent";
        const minutes = r.minutes ?? 0;
        const line = [
          r.name,
          r.email,
          r.department,
          r.date,
          r.corrected ? `${status} (corrected by HR)` : status,
          r.first_in ? toISTTime(r.first_in) : "",
          r.last_out ? toISTTime(r.last_out) : "",
          String(minutes),
          `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`,
        ]
          .map(csvCell)
          .join(",");
        done(null, line + "\n");
      },
    });
    await pipeline(stream, toCsv, res);
  } finally {
    client.release();
  }
}

function csvCell(v: string): string {
  // Quote when needed, and stop spreadsheet formula injection (=, +, -, @ at the start).
  let s = v ?? "";
  if (/^[=+\-@]/.test(s)) s = `'${s}`;
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Month calendar of approved (green) and pending (amber) leave. */
teamRouter.get("/calendar", async (req, res) => {
  const user = me(req);
  const ids = await scope(user);
  const month = typeof req.query.month === "string" && /^\d{4}-\d{2}$/.test(req.query.month) ? req.query.month : todayIST().slice(0, 7);
  const start = `${month}-01`;
  const end = lastOfMonth(start);
  const [leave, holidays] = await Promise.all([
    query(
      `SELECT l.id, l.user_id AS "userId", u.name, t.name AS "typeName", l.start_date AS "startDate",
              l.end_date AS "endDate", l.half, l.days, l.status
       FROM leave_requests l JOIN users u ON u.id = l.user_id JOIN leave_types t ON t.id = l.leave_type_id
       WHERE l.status IN ('pending', 'approved') AND l.start_date <= $2 AND l.end_date >= $1
         AND u.id <> $3 AND ($4::uuid[] IS NULL OR u.id = ANY($4::uuid[]))
       ORDER BY l.start_date, u.name`,
      [start, end, user.id, ids],
    ),
    query("SELECT date, name FROM holidays WHERE date BETWEEN $1 AND $2 ORDER BY date", [start, end]),
  ]);
  res.json({ month, start, end, leave, holidays, isHR: isHR(user) });
});

