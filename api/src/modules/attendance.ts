// GPS attendance. Location is read only at check-in and check-out, after consent.
// The server, not the phone, decides whether a check-in is inside the geofence.
import { Router } from "express";
import { shiftHours } from "../lib/shift";
import { remoteReason } from "../lib/wfhPolicy";
import {
  CORRECTION_WINDOW_DAYS,
  MAX_GPS_ACCURACY_M,
  MISSED_CHECKOUT_HOURS,
  addDays,
  checkInSchema,
  checkOutSchema,
  correctionSchema,
  distanceMeters, metresOutside,
  istDateTime,
  shortDate,
  toISTTime,
} from "@venxr/shared";
import { one, pool, query, tx } from "../db/pool";
import { AppError, badRequest, conflict, forbidden, notFound } from "../lib/errors";
import { now, todayIST } from "../lib/clock";
import { parse } from "../lib/validate";
import { notifyHR } from "../lib/notify";
import { isHR, me } from "../middleware/auth";
import { isDemo } from "../db/pool";
import { weekOf } from "../lib/wfhPolicy";

export const attendanceRouter = Router();

export const LOCATION_CONSENT_VERSION = 1;

/**
 * Automatic check-out: a check-in still paused (outside the office) after the shift ends is
 * closed at the moment the person left; the time away isn't counted.
 */
export async function autoCheckOut(sessionId?: string): Promise<number> {
  const { end } = await shiftHours();
  const r = await pool.query(
    `WITH s AS (
       SELECT id FROM attendance_sessions
       WHERE status = 'open' AND paused_at IS NOT NULL AND ($1::uuid IS NULL OR id = $1)
         AND $3::timestamptz AT TIME ZONE 'Asia/Kolkata' >= (work_date + $2::time)
     )
     UPDATE attendance_sessions a SET status = 'closed', out_at = a.paused_at, auto_out = true, paused_at = NULL,
            paused_minutes = (SELECT COALESCE(sum(p.minutes), 0) FROM attendance_pauses p WHERE p.session_id = a.id AND p.ended_at IS NOT NULL),
            minutes = GREATEST(0, floor(extract(epoch FROM (a.paused_at - a.in_at)) / 60)::int
              - (SELECT COALESCE(sum(p.minutes), 0) FROM attendance_pauses p WHERE p.session_id = a.id AND p.ended_at IS NOT NULL))
     FROM s WHERE a.id = s.id`,
    [sessionId ?? null, end, now()],
  );
  if (r.rowCount) await pool.query(`DELETE FROM attendance_pauses p USING attendance_sessions a WHERE p.session_id = a.id AND a.status = 'closed' AND p.ended_at IS NULL`);
  return r.rowCount ?? 0;
}

/** Sessions left open 16 hours after check-in become "Incomplete" and count 0 minutes. */
export async function closeStaleSessions(userId?: string): Promise<number> {
  const res = await pool.query(
    `UPDATE attendance_sessions SET status = 'incomplete', minutes = 0
     WHERE status = 'open' AND in_at < $1 ${userId ? "AND user_id = $2" : ""}`,
    userId
      ? [new Date(now().getTime() - MISSED_CHECKOUT_HOURS * 3_600_000), userId]
      : [new Date(now().getTime() - MISSED_CHECKOUT_HOURS * 3_600_000)],
  );
  return res.rowCount ?? 0;
}

const SESSION_COLUMNS = `s.id, s.work_date AS "workDate", s.mode, s.location_id AS "locationId",
  l.name AS "locationName", s.in_at AS "inAt", s.out_at AS "outAt", s.status, s.minutes,
  s.paused_at AS "pausedAt", s.paused_minutes AS "pausedMinutes",
  (SELECT count(*)::int FROM attendance_pauses p WHERE p.session_id = s.id) AS "pauses"`;

/** Today's state for the Home screen, in one request. */
attendanceRouter.get("/today", async (req, res) => {
  const user = me(req);
  await closeStaleSessions(user.id);
  const today = todayIST();
  const [sessions, locations, consent, dayReq, leave, missed, holiday] = await Promise.all([
    query(
      `SELECT ${SESSION_COLUMNS} FROM attendance_sessions s LEFT JOIN locations l ON l.id = s.location_id
       WHERE s.user_id = $1 AND (s.work_date = $2 OR s.status = 'open') ORDER BY s.in_at`,
      [user.id, today],
    ),
    query(
      `SELECT id, name, type, lat, lng, radius_m AS "radiusM", corners FROM locations WHERE active ORDER BY type, name`,
    ),
    one("SELECT version FROM consents WHERE user_id = $1 AND kind = 'location'", [user.id]),
    one<{ kind: string }>(
      "SELECT kind FROM day_requests WHERE user_id = $1 AND date = $2 AND status = 'approved'",
      [user.id, today],
    ),
    one<{ half: string; typeName: string }>(
      `SELECT l.half, t.name AS "typeName" FROM leave_requests l JOIN leave_types t ON t.id = l.leave_type_id
       WHERE l.user_id = $1 AND l.status = 'approved' AND $2 BETWEEN l.start_date AND l.end_date LIMIT 1`,
      [user.id, today],
    ),
    // Incomplete days the person can still report, newest first.
    query(
      `SELECT s.id, s.work_date AS "workDate", s.in_at AS "inAt", c.status AS "correctionStatus"
       FROM attendance_sessions s LEFT JOIN checkout_corrections c ON c.session_id = s.id
       WHERE s.user_id = $1 AND s.status = 'incomplete' AND s.work_date >= $2
       ORDER BY s.work_date DESC`,
      [user.id, addDays(today, -CORRECTION_WINDOW_DAYS)],
    ),
    one<{ name: string }>("SELECT name FROM holidays WHERE date = $1", [today]),
  ]);
  const wfhWhy = await remoteReason(user.id, today);
  const open = sessions.find((s) => s.status === "open") ?? null;
  const closedMinutes = sessions
    .filter((s) => s.workDate === today && s.status !== "open")
    .reduce((sum, s) => sum + s.minutes, 0);
  res.json({
    today,
    serverTime: now().toISOString(),
    sessions,
    open,
    closedMinutes,
    locations,
    consentGiven: Boolean(consent && consent.version >= LOCATION_CONSENT_VERSION),
    approvedDay: dayReq?.kind === "on_duty" ? "on_duty" : wfhWhy ? "wfh" : null,
    wfhWhy,
    leaveToday: leave ? { half: leave.half, typeName: leave.typeName } : null,
    missedCheckouts: missed,
    holiday: holiday?.name ?? null,
    shift: await shiftHours(),
  });
});

/**
 * Optional Idempotency-Key header: the app sends one per tap, so a retry after a
 * timeout returns the first result instead of acting twice (PRD §9).
 */
function requestKey(req: import("express").Request): string | null {
  const raw = req.headers["idempotency-key"];
  const key = typeof raw === "string" ? raw.trim() : "";
  if (!key) return null;
  if (key.length > 100 || !/^[A-Za-z0-9_\-:.]+$/.test(key)) throw badRequest("BAD_KEY", "Invalid Idempotency-Key header.");
  return key;
}

const RETURNED_SESSION = `id, work_date AS "workDate", mode, location_id AS "locationId", in_at AS "inAt",
  out_at AS "outAt", status, minutes, paused_at AS "pausedAt", paused_minutes AS "pausedMinutes"`;

async function sessionByKey(userId: string, column: "in_request_key" | "out_request_key", key: string | null) {
  if (!key) return undefined;
  return one(`SELECT ${RETURNED_SESSION} FROM attendance_sessions WHERE user_id = $1 AND ${column} = $2`, [userId, key]);
}

attendanceRouter.post("/check-in", async (req, res) => {
  const user = me(req);
  const input = parse(checkInSchema, req.body);
  const today = todayIST();
  const key = requestKey(req);

  // A retry of a check-in that already went through: answer with the same session.
  const repeat = await sessionByKey(user.id, "in_request_key", key);
  if (repeat) {
    res.status(200).json(repeat);
    return;
  }

  const consent = await one("SELECT version FROM consents WHERE user_id = $1 AND kind = 'location'", [user.id]);
  if (!consent) throw forbidden("Allow location use first.");
  await closeStaleSessions(user.id);

  const openSession = await one<{ inAt: Date }>(
    `SELECT in_at AS "inAt" FROM attendance_sessions WHERE user_id = $1 AND status = 'open'`,
    [user.id],
  );
  if (openSession) {
    throw conflict("ALREADY_IN", `You're already checked in since ${formatTime(openSession.inAt)}.`);
  }

  const fullDayLeave = await one(
    `SELECT 1 FROM leave_requests WHERE user_id = $1 AND status = 'approved' AND half = 'none'
     AND $2 BETWEEN start_date AND end_date`,
    [user.id, today],
  );
  if (fullDayLeave) throw conflict("ON_LEAVE", "You're on leave today. Cancel the leave first if you're working.");

  let mode: "office" | "client" | "wfh" | "on_duty";
  let locationId: string | null = null;

  if (input.mode === "office") {
    if (input.accuracy > MAX_GPS_ACCURACY_M) {
      throw badRequest("WEAK_GPS", "Weak GPS signal. Step near a window and try again.", { accuracy: input.accuracy });
    }
    const locations = await query<{ id: string; name: string; type: "office" | "client"; lat: number; lng: number; radiusM: number; corners: [number, number][] | null }>(
      `SELECT id, name, type, lat, lng, radius_m AS "radiusM", corners FROM locations WHERE active`,
    );
    if (locations.length === 0) throw badRequest("NO_LOCATIONS", "No office location is set up yet. Ask HR.");
    const withDistance = locations
      .map((l) => ({ ...l, distance: metresOutside(input.lat, input.lng, l) }))
      .sort((a, b) => a.distance - b.distance);
    const chosen = input.locationId ? withDistance.find((l) => l.id === input.locationId) : withDistance[0];
    if (!chosen) throw badRequest("BAD_LOCATION", "That location isn't available. Pick another one.");
    // The public demo: visitors aren't at the fictional office, so treat them as inside it.
    if (chosen.distance > 0 && !isDemo()) {
      const approved = await remoteReason(user.id, today);
      throw new AppError(
        400,
        "OUTSIDE",
        `You're ${Math.round(chosen.distance)} m outside ${chosen.name}. Move closer${approved ? " or check in as WFH" : " or request WFH"}.`,
        { distance: Math.round(chosen.distance), locationName: chosen.name },
      );
    }
    mode = chosen.type === "client" ? "client" : "office";
    locationId = chosen.id;
  } else {
    const approved =
      input.mode === "wfh"
        ? await remoteReason(user.id, today)
        : await one("SELECT 1 FROM day_requests WHERE user_id = $1 AND date = $2 AND status = 'approved' AND kind = 'on_duty'", [user.id, today]);
    if (!approved) {
      throw forbidden(
        input.mode === "wfh"
          ? "Today isn't a WFH day for you (Wednesday, or approved WFH). Check in at the office."
          : "You don't have an approved On duty day today.",
      );
    }
    mode = input.mode;
  }

  try {
    const session = await one(
      `INSERT INTO attendance_sessions (user_id, work_date, mode, location_id, in_at, in_lat, in_lng, in_accuracy, in_request_key)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING ${RETURNED_SESSION}`,
      [user.id, today, mode, locationId, now(), input.lat, input.lng, input.accuracy, key],
    );
    res.status(201).json(session);
  } catch (err) {
    // Two taps at the same moment: the database lets only one through.
    if ((err as { code?: string }).code === "23505") {
      const same = await sessionByKey(user.id, "in_request_key", key);
      if (same) {
        res.status(200).json(same);
        return;
      }
      const existing = await one<{ inAt: Date }>(
        `SELECT in_at AS "inAt" FROM attendance_sessions WHERE user_id = $1 AND status = 'open'`,
        [user.id],
      );
      throw conflict("ALREADY_IN", `You're already checked in since ${existing ? formatTime(existing.inAt) : "earlier"}.`);
    }
    throw err;
  }
});

/**
 * Live tracking (8 AM to 8 PM IST, while the app is open; the app pings every 2 minutes).
 * Left the office area with an office check-in open → checked out automatically.
 * Back inside after an automatic check-out today → checked in again automatically.
 * Weak GPS readings are ignored, and a margin for GPS error avoids flapping at the edge.
 */
attendanceRouter.post("/ping", async (req, res) => {
  const user = me(req);
  const lat = Number(req.body?.lat), lng = Number(req.body?.lng), accuracy = Number(req.body?.accuracy ?? 9999);
  let info: Record<string, unknown> = {};
  if (isDemo()) return res.json({ action: "none", why: "demo" });
  const none = (why: string) => {
    console.log(`ping ${user.id.slice(0, 8)} none:${why}`, JSON.stringify(info));
    return res.json({ action: "none", why, ...info });
  };
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return none("bad_position");
  if (!(accuracy <= 150)) return none("weak_gps");
  const hour = Number(new Date(+now() + 330 * 60_000).toISOString().slice(11, 13));
  if (hour < 8 || hour >= 20) return none("outside_hours");
  const today = todayIST();
  const locations = await query<{ id: string; name: string; type: string; lat: number; lng: number; radiusM: number; corners: [number, number][] | null }>(
    `SELECT id, name, type, lat, lng, radius_m AS "radiusM", corners FROM locations WHERE active`,
  );
  if (!locations.length) return none("no_locations");
  const near = locations.map((l) => ({ ...l, out: metresOutside(lat, lng, l) })).sort((a, b) => a.out - b.out)[0]!;
  const margin = Math.min(accuracy, 20);
  info = { outsideM: Math.round(near.out), accuracy: Math.round(accuracy), locationName: near.name };
  const open = await one<{ id: string; mode: string; pausedAt: Date | null }>(
    `SELECT id, mode, paused_at AS "pausedAt" FROM attendance_sessions WHERE user_id = $1 AND status = 'open'`,
    [user.id],
  );
  const t = now();
  if (!open) {
    // Arrived inside the boundary and not checked in yet today: check in automatically.
    if (near.out > 0) return none("outside");
    const already = await one("SELECT 1 FROM attendance_sessions WHERE user_id = $1 AND work_date = $2", [user.id, today]);
    if (already) return none("done_today");
    const leave = await one(
      "SELECT 1 FROM leave_requests WHERE user_id = $1 AND status = 'approved' AND half = 'none' AND $2 BETWEEN start_date AND end_date",
      [user.id, today],
    );
    if (leave) return none("on_leave");
    const consent = await one("SELECT 1 FROM consents WHERE user_id = $1 AND kind = 'location'", [user.id]);
    if (!consent) return none("no_consent");
    try {
      await query(
        `INSERT INTO attendance_sessions (user_id, work_date, mode, location_id, in_at, in_lat, in_lng, in_accuracy)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [user.id, today, near.type === "client" ? "client" : "office", near.id, t, lat, lng, accuracy],
      );
    } catch (err) {
      if ((err as { code?: string }).code === "23505") return none("already_in");
      throw err;
    }
    console.log(`ping ${user.id.slice(0, 8)} checked_in`, JSON.stringify(info));
    return res.json({ action: "checked_in", ...info });
  }
  if (open.mode !== "office" && open.mode !== "client") return none("not_in_office");
  if (!open.pausedAt && near.out > margin) {
    // Left the boundary: pause the work time (the check-in stays open).
    const r = await pool.query(`UPDATE attendance_sessions SET paused_at = $2 WHERE id = $1 AND paused_at IS NULL`, [open.id, t]);
    if (r.rowCount) await query(`INSERT INTO attendance_pauses (session_id, started_at, lat, lng) VALUES ($1, $2, $3, $4)`, [open.id, t, lat, lng]);
    // Left after the shift ended: that's the end of the day.
    if (await autoCheckOut(open.id)) return res.json({ action: "checked_out", ...info });
    console.log(`ping ${user.id.slice(0, 8)} paused`, JSON.stringify(info));
    return res.json({ action: "paused", ...info });
  }
  if (open.pausedAt && near.out === 0) {
    // Back inside: resume, and add this pause to the total.
    await query(
      `UPDATE attendance_pauses SET ended_at = $2, minutes = GREATEST(0, floor(extract(epoch FROM ($2 - started_at)) / 60))::int
       WHERE session_id = $1 AND ended_at IS NULL`,
      [open.id, t],
    );
    await query(
      `UPDATE attendance_sessions SET paused_at = NULL, paused_minutes = (SELECT COALESCE(sum(minutes), 0) FROM attendance_pauses WHERE session_id = $1) WHERE id = $1`,
      [open.id],
    );
    console.log(`ping ${user.id.slice(0, 8)} resumed`, JSON.stringify(info));
    return res.json({ action: "resumed", ...info });
  }
  none(open.pausedAt ? "still_out" : "still_in");
});

/** This week (Mon to today): time on site, time paused, days attended. */
attendanceRouter.get("/week", async (req, res) => {
  const user = me(req);
  const today = todayIST();
  const { monday } = weekOf(today);
  const r = await one<{ onSite: number; paused: number; days: number; open: Date | null; openPausedAt: Date | null; openPaused: number }>(
    `SELECT COALESCE(sum(minutes) FILTER (WHERE status <> 'open'), 0)::int AS "onSite",
            COALESCE(sum(paused_minutes) FILTER (WHERE status <> 'open'), 0)::int AS paused,
            count(DISTINCT work_date)::int AS days,
            max(in_at) FILTER (WHERE status = 'open') AS open,
            max(paused_at) FILTER (WHERE status = 'open') AS "openPausedAt",
            COALESCE(max(paused_minutes) FILTER (WHERE status = 'open'), 0)::int AS "openPaused"
     FROM attendance_sessions WHERE user_id = $1 AND work_date BETWEEN $2 AND $3`,
    [user.id, monday, today],
  );
  // Add the session still running now.
  let onSite = r?.onSite ?? 0, paused = r?.paused ?? 0;
  if (r?.open) {
    const t = +now();
    const pausing = r.openPausedAt ? Math.floor((t - +r.openPausedAt) / 60_000) : 0;
    paused += r.openPaused + pausing;
    onSite += Math.max(0, Math.floor((t - +r.open) / 60_000) - r.openPaused - pausing);
  }
  res.json({ from: monday, to: today, onSiteMinutes: onSite, pausedMinutes: paused, days: r?.days ?? 0 });
});

/**
 * HR and super-admin: one person's month, day by day. Check-in, check-out, time in the
 * office, time paused (outside the boundary) and every pause with its times.
 */
attendanceRouter.get("/of/:userId", async (req, res) => {
  const user = me(req);
  if (!isHR(user)) throw forbidden("Only HR can see this.");
  const month = /^\d{4}-\d{2}$/.test(String(req.query.month)) ? String(req.query.month) : todayIST().slice(0, 7);
  const person = await one<{ id: string; name: string; designation: string; department: string; employeeCode: string }>(
    `SELECT id, name, designation, department, employee_code AS "employeeCode" FROM users WHERE id = $1`,
    [req.params.userId],
  );
  if (!person) throw forbidden("No such person.");
  const sessions = await query(
    `SELECT s.id, s.work_date AS "workDate", s.mode, l.name AS "locationName", s.in_at AS "inAt", s.out_at AS "outAt",
            s.status, s.minutes, s.paused_minutes AS "pausedMinutes", s.paused_at AS "pausedAt", s.auto_out AS "autoOut",
            COALESCE((SELECT json_agg(json_build_object('startedAt', p.started_at, 'endedAt', p.ended_at, 'minutes', p.minutes) ORDER BY p.started_at)
                      FROM attendance_pauses p WHERE p.session_id = s.id), '[]') AS pauses
     FROM attendance_sessions s LEFT JOIN locations l ON l.id = s.location_id
     WHERE s.user_id = $1 AND to_char(s.work_date, 'YYYY-MM') = $2
     ORDER BY s.work_date DESC, s.in_at`,
    [person.id, month],
  );
  res.json({ person, month, sessions });
});

/** Every pause of one session: when it started and ended, and for how long. */
attendanceRouter.get("/sessions/:id/pauses", async (req, res) => {
  const user = me(req);
  const own = await one("SELECT 1 FROM attendance_sessions WHERE id = $1 AND user_id = $2", [req.params.id, user.id]);
  if (!own && !isHR(user)) throw forbidden("Not yours.");
  const pauses = await query(
    `SELECT started_at AS "startedAt", ended_at AS "endedAt", minutes FROM attendance_pauses WHERE session_id = $1 ORDER BY started_at`,
    [req.params.id],
  );
  res.json({ pauses });
});

attendanceRouter.post("/check-out", async (req, res) => {
  const user = me(req);
  const input = parse(checkOutSchema, req.body);
  const key = requestKey(req);
  const repeat = await sessionByKey(user.id, "out_request_key", key);
  if (repeat) {
    res.json(repeat);
    return;
  }
  await closeStaleSessions(user.id);
  const t = now();
  // Still paused (outside the boundary) at check-out: the pause ends now.
  await query(
    `UPDATE attendance_pauses p SET ended_at = $2, minutes = GREATEST(0, floor(extract(epoch FROM ($2 - p.started_at)) / 60))::int
     FROM attendance_sessions s WHERE p.session_id = s.id AND s.user_id = $1 AND s.status = 'open' AND p.ended_at IS NULL`,
    [user.id, t],
  );
  await query(
    `UPDATE attendance_sessions s SET paused_minutes = (SELECT COALESCE(sum(p.minutes), 0) FROM attendance_pauses p WHERE p.session_id = s.id), paused_at = NULL
     WHERE s.user_id = $1 AND s.status = 'open'`,
    [user.id],
  );
  const session = await one(
    `UPDATE attendance_sessions
     SET out_at = $2, out_lat = $3, out_lng = $4, out_accuracy = $5, status = 'closed', out_request_key = $6,
         minutes = GREATEST(0, floor(extract(epoch FROM ($2 - in_at)) / 60)::int - paused_minutes)
     WHERE user_id = $1 AND status = 'open'
     RETURNING ${RETURNED_SESSION}`,
    [user.id, t, input.lat ?? null, input.lng ?? null, input.accuracy ?? null, key],
  );
  if (!session) {
    // Lost the race with a parallel retry of this same tap: return what it did.
    const same = await sessionByKey(user.id, "out_request_key", key);
    if (same) {
      res.json(same);
      return;
    }
    throw conflict("NOT_CHECKED_IN", "You're not checked in.");
  }
  res.json(session);
});

attendanceRouter.get("/history", async (req, res) => {
  const user = me(req);
  const month = typeof req.query.month === "string" && /^\d{4}-\d{2}$/.test(req.query.month) ? req.query.month : todayIST().slice(0, 7);
  const start = `${month}-01`;
  const [sessions, leave, days, holidays] = await Promise.all([
    query(
      `SELECT ${SESSION_COLUMNS}, c.status AS "correctionStatus", c.decided_at AS "correctedAt"
       FROM attendance_sessions s LEFT JOIN locations l ON l.id = s.location_id
       LEFT JOIN checkout_corrections c ON c.session_id = s.id
       WHERE s.user_id = $1 AND to_char(s.work_date, 'YYYY-MM') = $2 ORDER BY s.in_at DESC`,
      [user.id, month],
    ),
    // Approved leave in the month (for the calendar's "Leave" colour).
    query(
      `SELECT start_date AS "startDate", end_date AS "endDate", half FROM leave_requests
       WHERE user_id = $1 AND status = 'approved' AND start_date <= ($2::date + interval '1 month' - interval '1 day') AND end_date >= $2::date`,
      [user.id, start],
    ),
    query(
      `SELECT date, CASE WHEN kind = 'on_duty' THEN 'on_duty' ELSE 'wfh' END AS kind FROM day_requests
       WHERE user_id = $1 AND status = 'approved' AND to_char(date, 'YYYY-MM') = $2`,
      [user.id, month],
    ),
    query("SELECT date, name FROM holidays WHERE to_char(date, 'YYYY-MM') = $1", [month]),
  ]);
  res.json({ month, today: todayIST(), sessions, leave, days, holidays });
});

/** My missed check-out reports, for the Requests screen. */
attendanceRouter.get("/corrections", async (req, res) => {
  const user = me(req);
  const rows = await query(
    `SELECT c.id, c.status, c.reason, c.requested_out_at AS "requestedOutAt", c.final_out_at AS "finalOutAt", c.comment,
            c.created_at AS "createdAt", c.decided_at AS "decidedAt", s.work_date AS "workDate", d.name AS "decidedByName"
     FROM checkout_corrections c JOIN attendance_sessions s ON s.id = c.session_id LEFT JOIN users d ON d.id = c.decided_by
     WHERE c.user_id = $1 ORDER BY s.work_date DESC LIMIT 50`,
    [user.id],
  );
  res.json({ corrections: rows });
});

/** Withdraw a missed check-out report that HR hasn't decided yet. */
attendanceRouter.post("/corrections/:id/cancel", async (req, res) => {
  const user = me(req);
  const rows = await query("DELETE FROM checkout_corrections WHERE id = $1 AND user_id = $2 AND status = 'pending' RETURNING id", [
    req.params.id,
    user.id,
  ]);
  if (rows.length === 0) throw conflict("CANT_CANCEL", "HR has already decided this one.");
  res.json({ ok: true });
});

/** The employee reports the real check-out time of an Incomplete day. HR then decides. */
attendanceRouter.post("/:id/correction", async (req, res) => {
  const user = me(req);
  const input = parse(correctionSchema, req.body);
  const session = await one<{ id: string; workDate: string; inAt: Date; status: string }>(
    `SELECT id, work_date AS "workDate", in_at AS "inAt", status FROM attendance_sessions WHERE id = $1 AND user_id = $2`,
    [req.params.id, user.id],
  );
  if (!session) throw notFound();
  if (session.status !== "incomplete") throw badRequest("NOT_INCOMPLETE", "Only an incomplete day needs a correction.");
  if (session.workDate < addDays(todayIST(), -CORRECTION_WINDOW_DAYS)) {
    throw badRequest("TOO_LATE", `Missed check-outs must be reported within ${CORRECTION_WINDOW_DAYS} days. Contact HR.`);
  }
  let out = istDateTime(session.workDate, input.outTime);
  if (out <= session.inAt) out = new Date(out.getTime() + 86_400_000); // after midnight
  if (out.getTime() - session.inAt.getTime() > MISSED_CHECKOUT_HOURS * 3_600_000) {
    throw badRequest("TOO_LONG", "That check-out time is too long after check-in. Check the time.");
  }
  await tx(async (client) => {
    const existing = await one<{ status: string }>("SELECT status FROM checkout_corrections WHERE session_id = $1", [session.id], client);
    if (existing && existing.status !== "rejected") throw conflict("ALREADY_REPORTED", "You've already reported this day.");
    if (existing) await client.query("DELETE FROM checkout_corrections WHERE session_id = $1", [session.id]);
    await client.query(
      `INSERT INTO checkout_corrections (session_id, user_id, requested_out_at, reason) VALUES ($1, $2, $3, $4)`,
      [session.id, user.id, out, input.reason],
    );
    await notifyHR("Missed check-out to review", `${user.name}, ${shortDate(session.workDate)}`, "/admin/corrections", client);
  });
  res.status(201).json({ ok: true });
});

function formatTime(d: Date): string {
  const [h, m] = toISTTime(d).split(":").map(Number);
  const suffix = h >= 12 ? "PM" : "AM";
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${suffix}`;
}
