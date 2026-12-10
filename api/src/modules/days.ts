// Single-day requests: regular WFH, women's health WFH and On duty.
//
// Women's health WFH is private by design: it's approved automatically (no manager
// step), and anyone other than the employee and HR only ever sees it as plain "WFH".
import crypto from "node:crypto";
import { Router } from "express";
import {
  WFH_PER_MONTH,
  WH_WFH_PER_MONTH,
  dayRequestSchema,
  isWeekend,
  monthName,
  shortDate,
  type DayKind,
} from "@venxr/shared";
import { one, query, tx, lockUser } from "../db/pool";
import { badRequest, conflict, forbidden } from "../lib/errors";
import { now, todayIST } from "../lib/clock";
import { parse } from "../lib/validate";
import { notify, notifyHR } from "../lib/notify";
import { me } from "../middleware/auth";
import { resolveApprover } from "../services/leave";

export const daysRouter = Router();

export const DAY_LABEL: Record<DayKind, string> = { wfh: "WFH", wh_wfh: "WFH", on_duty: "On duty" };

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
    throw forbidden("Women's health days are for employees whose gender is set to Female.");
  }
  if (input.kind !== "wh_wfh" && input.reason.length < 3) {
    throw badRequest("REASON", "Add a short reason.");
  }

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

    // Monthly limits, counted per calendar month (pending and approved both count).
    const limit = input.kind === "wfh" ? WFH_PER_MONTH : input.kind === "wh_wfh" ? WH_WFH_PER_MONTH : null;
    if (limit !== null) {
      const byMonth = new Map<string, number>();
      for (const d of dates) byMonth.set(d.slice(0, 7), (byMonth.get(d.slice(0, 7)) ?? 0) + 1);
      for (const [month, count] of byMonth) {
        const used = await one<{ n: number }>(
          `SELECT count(*)::int AS n FROM day_requests WHERE user_id = $1 AND kind = $2
           AND status IN ('pending', 'approved') AND to_char(date, 'YYYY-MM') = $3`,
          [user.id, input.kind, month],
          client,
        );
        if ((used?.n ?? 0) + count > limit) {
          const what = input.kind === "wfh" ? "WFH days" : "women's health days";
          const left = Math.max(0, limit - (used?.n ?? 0));
          throw badRequest(
            "MONTH_LIMIT",
            left === 0
              ? `You've used your ${limit} ${what} for ${monthName(`${month}-01`)}.`
              : `You have ${left} ${what} left in ${monthName(`${month}-01`)}.`,
          );
        }
      }
    }

    const groupId = crypto.randomUUID();
    const auto = input.kind === "wh_wfh";
    const approverId = auto ? null : await resolveApprover(user.id, client);
    await client.query(
      `INSERT INTO day_requests (group_id, user_id, kind, date, reason, status, approver_id, decided_at)
       SELECT $1, $2, $3, d, $4, $5, $6, $7 FROM unnest($8::date[]) d`,
      [groupId, user.id, input.kind, input.reason, auto ? "approved" : "pending", approverId, auto ? now() : null, dates],
    );

    const when = dates.map(shortDate).join(", ");
    if (auto) {
      // The manager gets the same neutral note as for any WFH day, with no reason.
      const manager = await one<{ managerId: string | null }>(`SELECT manager_id AS "managerId" FROM users WHERE id = $1`, [user.id], client);
      if (manager?.managerId) {
        await notify(manager.managerId, `${user.name} is working from home`, when, "/team", client);
      }
    } else {
      const title = `${user.name} asked for ${DAY_LABEL[input.kind]}`;
      if (approverId) await notify(approverId, title, when, "/approvals", client);
      else await notifyHR(title, when, "/approvals", client);
    }
    return { groupId, status: auto ? "approved" : "pending", dates };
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
    one<{ wfh: number; wh: number }>(
      `SELECT count(*) FILTER (WHERE kind = 'wfh')::int AS wfh, count(*) FILTER (WHERE kind = 'wh_wfh')::int AS wh
       FROM day_requests WHERE user_id = $1 AND status IN ('pending', 'approved') AND to_char(date, 'YYYY-MM') = $2`,
      [user.id, month],
    ),
  ]);
  res.json({
    requests: rows,
    month,
    usage: {
      wfh: { used: usage?.wfh ?? 0, limit: WFH_PER_MONTH },
      whWfh: user.gender === "female" ? { used: usage?.wh ?? 0, limit: WH_WFH_PER_MONTH } : null,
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
