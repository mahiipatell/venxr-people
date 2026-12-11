// WFH and On duty requests, following the Venxr WFH Policy (see lib/wfhPolicy.ts):
// Extended WFH ('wfh': one stretch of working days, 1 week's notice, manager approves),
// Wednesday swaps ('wed_swap': manager approves), Women's health WFH ('wh_wfh': same day,
// no approval, HR is told; the manager hears only "working from home") and On duty.
import crypto from "node:crypto";
import { Router } from "express";
import { addDays, dayRequestSchema, isWeekend, monthName, shortDate, type DayKind } from "@venxr/shared";
import { one, query, tx, lockUser } from "../db/pool";
import { badRequest, conflict, forbidden } from "../lib/errors";
import { now, todayIST } from "../lib/clock";
import { parse } from "../lib/validate";
import { notify, notifyHR } from "../lib/notify";
import { me } from "../middleware/auth";
import { resolveApprover } from "../services/leave";
import {
  EXTENDED_NOTICE_DAYS,
  WELLNESS_PER_MONTH,
  extendedAllowance,
  financialYear,
  isWednesday,
  weekOf,
  workingDaysBetween,
} from "../lib/wfhPolicy";

export const daysRouter = Router();

export const DAY_LABEL: Record<DayKind, string> = {
  wfh: "Extended WFH",
  wh_wfh: "Women's health WFH",
  on_duty: "On duty",
  wed_swap: "Wednesday WFH swap",
};

/** Women's health days never show their kind or reason to anyone but the employee and HR. */
export function whView(_viewerGender: string | null | undefined, _reason: string) {
  return { label: "WFH", reason: "", reasonHidden: true };
}

/** What someone other than the employee or HR may see of a day request. */
export function publicKind(kind: DayKind): "wfh" | "on_duty" {
  return kind === "on_duty" ? "on_duty" : "wfh";
}

daysRouter.post("/", async (req, res) => {
  const user = me(req);
  const input = parse(dayRequestSchema, req.body);
  const dates = [...new Set(input.dates)].sort();
  const today = todayIST();

  if (input.kind === "wh_wfh" && user.gender !== "female") {
    throw forbidden("Women's health WFH is for women employees (gender set to Female).");
  }
  if (input.kind !== "wh_wfh" && input.reason.length < 3) throw badRequest("REASON", "Add a short reason.");

  const result = await tx(async (client) => {
    await lockUser(client, user.id);
    const holidays = new Set(
      (await query<{ date: string }>("SELECT date FROM holidays WHERE date = ANY($1::date[])", [dates], client)).map((r) => r.date),
    );
    for (const d of dates) {
      if (d < today) throw badRequest("PAST_DATE", `${shortDate(d)} has already passed.`);
      if (isWeekend(d) || holidays.has(d)) throw badRequest("NOT_WORKING_DAY", `${shortDate(d)} is a weekend or holiday.`);
    }

    // One request per day: no other day request and no leave on the same date.
    const clash = await one<{ date: string }>(
      `SELECT date FROM day_requests WHERE user_id = $1 AND status IN ('pending', 'approved') AND date = ANY($2::date[])
       ORDER BY date LIMIT 1`,
      [user.id, dates],
      client,
    );
    if (clash) throw conflict("DAY_CLASH", `You already have a request on ${shortDate(clash.date)}.`);
    const leave = await one<{ date: string }>(
      `SELECT d::date AS date FROM unnest($2::date[]) d
       WHERE EXISTS (SELECT 1 FROM leave_requests l WHERE l.user_id = $1 AND l.status IN ('pending', 'approved')
                     AND d BETWEEN l.start_date AND l.end_date)
       ORDER BY d LIMIT 1`,
      [user.id, dates],
      client,
    );
    if (leave) throw conflict("LEAVE_CLASH", `You have leave on ${shortDate(leave.date)}. Only one request per day.`);

    if (input.kind === "wh_wfh") {
      // Same day only, up to 2 a month, no approval.
      if (dates.length !== 1 || dates[0] !== today) {
        throw badRequest("SAME_DAY", "Women's health WFH is taken on the day itself: pick today.");
      }
      const used = await one<{ n: number }>(
        `SELECT count(*)::int AS n FROM day_requests WHERE user_id = $1 AND kind = 'wh_wfh'
         AND status IN ('pending', 'approved') AND to_char(date, 'YYYY-MM') = $2`,
        [user.id, today.slice(0, 7)],
        client,
      );
      if ((used?.n ?? 0) >= WELLNESS_PER_MONTH) {
        throw badRequest("MONTH_LIMIT", `You've used your ${WELLNESS_PER_MONTH} Women's health days for ${monthName(today)}.`);
      }
    }

    if (input.kind === "wed_swap") {
      // Move this week's Wednesday WFH to another day of the same week.
      if (dates.length !== 1) throw badRequest("ONE_DAY", "Pick the one day you'll work from home instead of Wednesday.");
      const d = dates[0];
      if (isWednesday(d)) throw badRequest("NOT_WEDNESDAY", "Pick a day other than Wednesday.");
      const { monday, friday, wednesday } = weekOf(d);
      if (wednesday < today) throw badRequest("WEDNESDAY_PASSED", "This week's Wednesday has passed, so there's nothing to swap.");
      const isHoliday = await one("SELECT 1 FROM holidays WHERE date = $1", [wednesday], client);
      if (isHoliday) throw badRequest("WEDNESDAY_HOLIDAY", "That week's Wednesday is a holiday, so there's no WFH day to swap.");
      const already = await one(
        "SELECT 1 FROM day_requests WHERE user_id = $1 AND kind = 'wed_swap' AND status IN ('pending', 'approved') AND date BETWEEN $2 AND $3",
        [user.id, monday, friday],
        client,
      );
      if (already) throw conflict("ALREADY_SWAPPED", "You've already swapped this week's Wednesday.");
    }

    if (input.kind === "wfh") {
      // Extended WFH: one stretch of consecutive working days, 1 week's notice.
      const first = dates[0];
      const last = dates[dates.length - 1];
      const earliest = addDays(today, EXTENDED_NOTICE_DAYS);
      if (first < earliest) {
        throw badRequest("NOTICE", `Extended WFH needs 1 week's notice. The earliest start is ${shortDate(earliest)}.`, { earliest });
      }
      const span = await workingDaysBetween(first, last, client);
      if (span.length !== dates.length) {
        throw badRequest("NOT_A_STRETCH", "Extended WFH is one continuous stretch. Pick every working day from the first to the last.");
      }
      const allowance = extendedAllowance(user, first);
      const calendarDays = Math.round((Date.parse(last) - Date.parse(first)) / 86_400_000) + 1;
      if (calendarDays > allowance.maxCalendarDays) {
        throw badRequest(
          "TOO_LONG",
          first <= "2027-03-31"
            ? "Until 31 March 2027 a stretch can be at most 2 weeks."
            : "A stretch over 2 weeks also needs Rhishikesh's approval. Email him and your manager, copying HR.",
        );
      }
      const fy = financialYear(first);
      const scopeStart = allowance.scope === "internship" ? "1900-01-01" : fy.start;
      const scopeEnd = allowance.scope === "internship" ? "2999-12-31" : fy.end;
      const used = await one<{ days: number; stretches: number }>(
        `SELECT count(*)::int AS days, count(DISTINCT group_id)::int AS stretches FROM day_requests
         WHERE user_id = $1 AND kind = 'wfh' AND status IN ('pending', 'approved') AND date BETWEEN $2 AND $3`,
        [user.id, scopeStart, scopeEnd],
        client,
      );
      const daysLeft = allowance.days - (used?.days ?? 0);
      const where = allowance.scope === "internship" ? "for your internship" : first <= "2027-03-31" ? "until 31 March 2027" : "this financial year";
      if ((used?.stretches ?? 0) >= allowance.stretches) {
        throw badRequest("NO_STRETCH_LEFT", `You've used your ${allowance.stretches === 1 ? "1 stretch" : `${allowance.stretches} stretches`} of extended WFH ${where}.`);
      }
      if (dates.length > daysLeft) {
        throw badRequest("NO_DAYS_LEFT", `You have ${Math.max(0, daysLeft)} working days of extended WFH left ${where}.`, { left: Math.max(0, daysLeft) });
      }
    }

    const groupId = crypto.randomUUID();
    const when = dates.map(shortDate).join(", ");

    if (input.kind === "wh_wfh") {
      // No approval: recorded as approved, HR is told; the manager hears only "working from home".
      await client.query(
        `INSERT INTO day_requests (group_id, user_id, kind, date, reason, status, approver_id, decided_at)
         SELECT $1, $2, 'wh_wfh', d, $3, 'approved', NULL, $5 FROM unnest($4::date[]) d`,
        [groupId, user.id, input.reason, dates, now()],
      );
      await notifyHR(`${user.name}: Women's health WFH`, when, "/admin/attendance", client);
      const mgr = await one<{ managerId: string | null }>('SELECT manager_id AS "managerId" FROM users WHERE id = $1', [user.id], client);
      if (mgr?.managerId) await notify(mgr.managerId, `${user.name} is working from home today`, when, "/team", client);
      return { groupId, status: "approved", dates };
    }

    const approverId = await resolveApprover(user.id, client);
    await client.query(
      `INSERT INTO day_requests (group_id, user_id, kind, date, reason, status, approver_id, created_at)
       SELECT $1, $2, $3, d, $4, 'pending', $5, $7 FROM unnest($6::date[]) d`,
      [groupId, user.id, input.kind, input.reason, approverId, dates, now()],
    );
    const title = `${user.name} asked for ${DAY_LABEL[input.kind]}`;
    if (approverId) await notify(approverId, title, when, "/approvals", client);
    else await notifyHR(title, when, "/approvals", client);
    return { groupId, status: "pending", dates };
  });
  res.status(201).json(result);
});

daysRouter.get("/mine", async (req, res) => {
  const user = me(req);
  const month = todayIST().slice(0, 7);
  const [rows, usage] = await Promise.all([
    query(
      `SELECT r.group_id AS "groupId", r.kind, r.reason, r.status, r.comment,
              array_agg(r.date ORDER BY r.date) AS dates, min(r.created_at) AS "createdAt", max(r.decided_at) AS "decidedAt",
              bool_or(r.decided_by IS NULL AND r.status = 'approved') AS "autoApproved",
              max(d.name) AS "decidedByName", max(a.name) AS "approverName"
       FROM day_requests r LEFT JOIN users d ON d.id = r.decided_by LEFT JOIN users a ON a.id = r.approver_id
       WHERE r.user_id = $1
       GROUP BY r.group_id, r.kind, r.reason, r.status, r.comment
       ORDER BY min(r.date) DESC LIMIT 100`,
      [user.id],
    ),
    one<{ wh: number }>(
      `SELECT count(*) FILTER (WHERE kind = 'wh_wfh')::int AS wh
       FROM day_requests WHERE user_id = $1 AND status IN ('pending', 'approved') AND to_char(date, 'YYYY-MM') = $2`,
      [user.id, month],
    ),
  ]);
  // Extended WFH allowance and what's used of it (this financial year, or the internship).
  const today = todayIST();
  const allowance = extendedAllowance(user, today);
  const fy = financialYear(today);
  const ext = await one<{ days: number; stretches: number }>(
    `SELECT count(*)::int AS days, count(DISTINCT group_id)::int AS stretches FROM day_requests
     WHERE user_id = $1 AND kind = 'wfh' AND status IN ('pending', 'approved') AND date BETWEEN $2 AND $3`,
    [user.id, allowance.scope === "internship" ? "1900-01-01" : fy.start, allowance.scope === "internship" ? "2999-12-31" : fy.end],
  );
  res.json({
    requests: rows,
    month,
    usage: {
      extended: {
        used: ext?.days ?? 0,
        limit: allowance.days,
        stretchesUsed: ext?.stretches ?? 0,
        stretches: allowance.stretches,
        until: allowance.scope === "internship" ? "the end of your internship" : today <= "2027-03-31" ? "31 March 2027" : `31 March ${fy.end.slice(0, 4)}`,
      },
      whWfh: user.gender === "female" ? { used: usage?.wh ?? 0, limit: WELLNESS_PER_MONTH } : null,
      wednesday: true,
    },
  });
});

/** Cancel the dates of a request that haven't happened yet. */
daysRouter.post("/:groupId/cancel", async (req, res) => {
  const user = me(req);
  const today = todayIST();
  const rows = await query<{ date: string; approverId: string | null; kind: DayKind }>(
    `UPDATE day_requests SET status = 'cancelled'
     WHERE group_id = $1 AND user_id = $2 AND status IN ('pending', 'approved')
       AND (date > $3 OR (date = $3 AND NOT EXISTS (
         SELECT 1 FROM attendance_sessions s WHERE s.user_id = $2 AND s.work_date = $3)))
     RETURNING date, approver_id AS "approverId", kind`,
    [req.params.groupId, user.id, today],
  );
  if (rows.length === 0) throw conflict("CANT_CANCEL", "Nothing left to cancel in this request.");
  res.json({ ok: true, cancelled: rows.map((r) => r.date) });
});
