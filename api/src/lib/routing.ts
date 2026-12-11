// Who may decide a request, and when others may step in (PRD routing rules 1-7):
// - the current approver always;
// - HR when the request has no approver (no manager above), or once it has waited
//   3 working days ("Stuck"), always with a reason;
// - anyone above the approver in the reporting line once it has waited 2 working days,
//   with a reason;
// - the super-admin for their own requests (no one is above them).
// Deciding on someone's behalf is recorded and both people are told.
import { addDays, isWeekend } from "@venxr/shared";
import type pg from "pg";
import { one, pool, query, type Db } from "../db/pool";
import { badRequest, forbidden } from "./errors";
import { now, todayIST } from "./clock";
import { notify, notifyHR } from "./notify";
import { isHR, topOfOrg, type AuthUser } from "../middleware/auth";

export const SENIOR_AFTER_DAYS = 2;
export const HR_AFTER_DAYS = 3;

/** Working days (no weekends or holidays) from the day after `from` up to and including `to`. */
export async function workingDaysSince(createdAt: Date | string, db: Db = pool): Promise<number> {
  const start = new Date(createdAt).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const today = todayIST();
  if (start >= today) return 0;
  const holidays = new Set((await query<{ date: string }>("SELECT date FROM holidays WHERE date > $1 AND date <= $2", [start, today], db)).map((h) => h.date));
  let n = 0;
  for (let d = addDays(start, 1); d <= today; d = addDays(d, 1)) if (!isWeekend(d) && !holidays.has(d)) n++;
  return n;
}

/** Is `userId` above `approverId` in the reporting line? */
export async function isAbove(userId: string, approverId: string, db: Db = pool): Promise<boolean> {
  let cur: string | null = approverId;
  const seen = new Set<string>();
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    const r: { m: string | null } | undefined = await one<{ m: string | null }>("SELECT manager_id AS m FROM users WHERE id = $1", [cur], db);
    if (!r?.m) return false;
    if (r.m === userId) return true;
    cur = r.m;
  }
  return false;
}

export type Standing = { onBehalfOf: string | null; as: "approver" | "hr_queue" | "senior" | "hr" | "self_top" };

/**
 * Throws unless `user` may decide now. Returns on whose behalf they decide (null when they
 * are the approver). `comment` must give a reason when stepping in for someone else.
 */
export async function mayDecide(
  user: AuthUser,
  r: { requesterId: string; approverId: string | null; createdAt: Date | string },
  comment: string,
  db: Db = pool,
): Promise<Standing> {
  if (r.requesterId === user.id) {
    if (topOfOrg(user)) return { onBehalfOf: null, as: "self_top" };
    throw forbidden("You can't approve your own request.");
  }
  if (r.approverId === user.id) return { onBehalfOf: null, as: "approver" };
  if (r.approverId === null) {
    if (isHR(user)) return { onBehalfOf: null, as: "hr_queue" };
    throw forbidden("This request is with HR.");
  }
  const waited = await workingDaysSince(r.createdAt, db);
  const needReason = () => {
    if (comment.trim().length < 5) throw badRequest("REASON", "Add a reason (at least 5 characters). Both the employee and the approver will see it.");
  };
  if (waited >= SENIOR_AFTER_DAYS && (await isAbove(user.id, r.approverId, db))) {
    needReason();
    return { onBehalfOf: r.approverId, as: "senior" };
  }
  if (waited >= HR_AFTER_DAYS && isHR(user)) {
    needReason();
    return { onBehalfOf: r.approverId, as: "hr" };
  }
  const approver = await one<{ name: string }>("SELECT name FROM users WHERE id = $1", [r.approverId], db);
  if (isHR(user)) throw forbidden(`Waiting for ${approver?.name ?? "the approver"}. HR can step in after ${HR_AFTER_DAYS} working days.`);
  if (await isAbove(user.id, r.approverId, db)) throw forbidden(`Waiting for ${approver?.name ?? "the approver"}. You can step in after ${SENIOR_AFTER_DAYS} working days, or send a reminder.`);
  throw forbidden("This request isn't assigned to you.");
}

export async function logEvent(
  db: Db,
  kind: "leave" | "day" | "expense",
  requestId: string,
  actorId: string | null,
  action: string,
  onBehalfOf: string | null = null,
  comment = "",
) {
  await db.query(
    "INSERT INTO request_events (kind, request_id, actor_id, action, on_behalf_of, comment, at) VALUES ($1, $2, $3, $4, $5, $6, $7)",
    [kind, requestId, actorId, action, onBehalfOf, comment, now()],
  );
}

/** Tell the approver someone decided for them. */
export async function tellApprover(db: Db, approverId: string, decider: AuthUser, what: string, status: string, comment: string) {
  await notify(approverId, `${decider.name} ${status} ${what} for you`, comment, "/approvals", db as pg.PoolClient);
}

/** The cover a manager picked for `date`: a user id, null for HR, or undefined if none. */
export async function coverFor(managerId: string, date: string, db: Db = pool): Promise<string | null | undefined> {
  const c = await one<{ coverId: string | null }>(
    `SELECT c.cover_id AS "coverId" FROM covers c
     LEFT JOIN leave_requests l ON l.id = c.leave_request_id
     WHERE c.manager_id = $1 AND $2 BETWEEN c.from_date AND c.to_date
       AND (c.leave_request_id IS NULL OR l.status IN ('pending', 'approved'))
     ORDER BY c.created_at DESC LIMIT 1`,
    [managerId, date],
    db,
  );
  return c ? c.coverId : undefined;
}

/**
 * Housekeeping, run every few minutes and before an inbox loads:
 * 1. Requests waiting for a manager who is on approved leave today move to their cover
 *    (or one level up, or HR), keeping who it was with.
 * 2. Requests waiting 2+ working days get one reminder to the approver.
 */
export async function routeWaiting(db: Db = pool): Promise<{ rerouted: number; nudged: number }> {
  const today = todayIST();
  let rerouted = 0;
  let nudged = 0;
  const away = await query<{ kind: "leave" | "day"; id: string; requesterId: string; approverId: string }>(
    `SELECT 'leave' AS kind, r.id::text AS id, r.user_id AS "requesterId", r.approver_id AS "approverId" FROM leave_requests r
     WHERE r.status = 'pending' AND r.approver_id IS NOT NULL AND EXISTS (
       SELECT 1 FROM leave_requests l WHERE l.user_id = r.approver_id AND l.status = 'approved' AND l.half = 'none' AND $1 BETWEEN l.start_date AND l.end_date)
     UNION ALL
     SELECT DISTINCT 'day', r.group_id::text, r.user_id, r.approver_id FROM day_requests r
     WHERE r.status = 'pending' AND r.approver_id IS NOT NULL AND EXISTS (
       SELECT 1 FROM leave_requests l WHERE l.user_id = r.approver_id AND l.status = 'approved' AND l.half = 'none' AND $1 BETWEEN l.start_date AND l.end_date)`,
    [today],
    db,
  );
  for (const r of away) {
    const cover = await coverFor(r.approverId, today, db);
    let next: string | null;
    let reason: string;
    if (cover !== undefined) {
      next = cover;
      reason = "cover";
    } else {
      // Their manager, skipping anyone else away; HR if there's no one.
      const { resolveApproverFrom } = await import("../services/leave");
      next = await resolveApproverFrom(r.approverId, db);
      reason = "away";
    }
    if (next === r.requesterId) next = null;
    if (r.kind === "leave") {
      await db.query(
        `UPDATE leave_requests SET approver_id = $2, routed_from = coalesce(routed_from, $3), route_reason = $4 WHERE id = $1 AND status = 'pending'`,
        [r.id, next, r.approverId, reason],
      );
    } else {
      await db.query(
        `UPDATE day_requests SET approver_id = $2, routed_from = coalesce(routed_from, $3), route_reason = $4 WHERE group_id = $1 AND status = 'pending'`,
        [r.id, next, r.approverId, reason],
      );
    }
    await logEvent(db, r.kind, r.id, null, "rerouted", r.approverId, reason);
    const who = await one<{ name: string }>("SELECT name FROM users WHERE id = $1", [r.approverId], db);
    const title = `Request moved to you: ${who?.name ?? "a manager"} is on leave`;
    if (next) await notify(next, title, "Open Approvals to decide.", "/approvals", db as pg.PoolClient);
    else await notifyHR(title, "Open Approvals to decide.", "/admin/approvals", db as pg.PoolClient);
    rerouted++;
  }

  // One reminder per request once it has waited 2 working days.
  const waiting = await query<{ kind: "leave" | "day" | "expense"; id: string; approverId: string; createdAt: string; requester: string }>(
    `SELECT 'leave' AS kind, r.id::text AS id, r.approver_id AS "approverId", r.created_at AS "createdAt", u.name AS requester
       FROM leave_requests r JOIN users u ON u.id = r.user_id WHERE r.status = 'pending' AND r.approver_id IS NOT NULL AND r.nudged_at IS NULL
     UNION ALL
     SELECT 'day', r.group_id::text, min(r.approver_id::text)::uuid, min(r.created_at), min(u.name)
       FROM day_requests r JOIN users u ON u.id = r.user_id WHERE r.status = 'pending' AND r.approver_id IS NOT NULL AND r.nudged_at IS NULL
       GROUP BY r.group_id
     UNION ALL
     SELECT 'expense', e.id::text, e.approver_id, e.created_at, u.name
       FROM expense_claims e JOIN users u ON u.id = e.user_id WHERE e.status = 'submitted' AND e.approver_id IS NOT NULL AND e.nudged_at IS NULL`,
    [],
    db,
  );
  for (const w of waiting) {
    if ((await workingDaysSince(w.createdAt, db)) < SENIOR_AFTER_DAYS) continue;
    await markNudged(db, w.kind, w.id);
    await notify(w.approverId, `Reminder: ${w.requester}'s request is waiting`, `Waiting ${SENIOR_AFTER_DAYS}+ working days. Their senior manager can now step in.`, "/approvals", db as pg.PoolClient);
    await logEvent(db, w.kind, w.id, null, "nudged");
    nudged++;
  }
  return { rerouted, nudged };
}

export async function markNudged(db: Db, kind: "leave" | "day" | "expense", id: string) {
  if (kind === "leave") await db.query("UPDATE leave_requests SET nudged_at = $2 WHERE id = $1", [id, now()]);
  else if (kind === "day") await db.query("UPDATE day_requests SET nudged_at = $2 WHERE group_id = $1", [id, now()]);
  else await db.query("UPDATE expense_claims SET nudged_at = $2 WHERE id = $1", [id, now()]);
}
