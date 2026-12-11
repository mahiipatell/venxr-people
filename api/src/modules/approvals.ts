// The approval inbox. Approve is one tap; reject needs a comment.
// A request can be decided by its approver or by any HR admin, and only once:
// if two people act at the same moment, the first decision wins.
import { leaveName } from "@venxr/shared";
import { Router } from "express";
import { decideSchema, rejectSchema, shortDate } from "@venxr/shared";
import type pg from "pg";
import { one, pool, query, tx, lockUser } from "../db/pool";
import { badRequest, conflict, forbidden, notFound } from "../lib/errors";
import { parse } from "../lib/validate";
import { todayIST } from "../lib/clock";
import { notify } from "../lib/notify";
import { signFileLink } from "../lib/tokens";
import { isHR, me, topOfOrg, type AuthUser } from "../middleware/auth";
import { balanceFor, leaveTypes, quotaLeft } from "../services/leave";
import { DAY_LABEL, whView } from "./days";

export const approvalsRouter = Router();

approvalsRouter.get("/", async (req, res) => {
  const user = me(req);
  const hr = isHR(user);
  const [leave, days] = await Promise.all([
    query(
      `SELECT l.id, 'leave' AS kind, l.user_id AS "userId", u.name AS "userName", u.designation, u.photo_file_id AS "photoId",
              u.joining_date AS "joiningDate", u.probation_end_date AS "probationEndDate",
              t.name AS "typeName", l.leave_type_id AS "leaveTypeId", l.start_date AS "startDate", l.end_date AS "endDate", l.half, l.days, l.reason,
              l.document_id AS "documentId", t.document_after_days AS "documentAfterDays", l.created_at AS "createdAt",
              l.approver_id IS NULL AS "hrQueue",
              (l.created_at AT TIME ZONE 'Asia/Kolkata')::date + 2 AS "documentDueDate"
       FROM leave_requests l JOIN users u ON u.id = l.user_id JOIN leave_types t ON t.id = l.leave_type_id
       WHERE l.status = 'pending' AND (l.user_id <> $1 OR $3) AND (l.approver_id = $1 OR ($2 AND l.approver_id IS NULL))
       ORDER BY l.created_at`,
      [user.id, hr, topOfOrg(user)],
    ),
    query(
      `SELECT r.group_id AS id, r.kind, r.user_id AS "userId", u.name AS "userName", u.designation, u.photo_file_id AS "photoId",
              array_agg(r.date ORDER BY r.date) AS dates, r.reason, min(r.created_at) AS "createdAt",
              bool_and(r.approver_id IS NULL) AS "hrQueue"
       FROM day_requests r JOIN users u ON u.id = r.user_id
       WHERE r.status = 'pending' AND (r.user_id <> $1 OR $3) AND (r.approver_id = $1 OR ($2 AND r.approver_id IS NULL))
       GROUP BY r.group_id, r.kind, r.user_id, u.name, u.designation, u.photo_file_id, r.reason
       ORDER BY min(r.created_at)`,
      [user.id, hr, topOfOrg(user)],
    ),
  ]);
  const leaveItems = await Promise.all(
    leave.map(async ({ photoId, documentId, documentAfterDays, joiningDate, probationEndDate, ...l }) => ({
      ...l,
      photoUrl: photoId ? signFileLink(photoId) : null,
      documentUrl: documentId ? signFileLink(documentId) : null,
      documentNeeded: !documentId && documentAfterDays !== null && l.days > documentAfterDays,
      documentOverdue: !documentId && documentAfterDays !== null && l.days > documentAfterDays && l.documentDueDate < todayIST(),
      // Their balance before this request, so the approver sees what's left after it.
      // A type with its own allowance shows that allowance instead of the shared balance.
      ...(await approverBalance(l, joiningDate, probationEndDate)),
    })),
  );
  const dayItems = days.map(({ photoId, ...d }) => ({
    ...d,
    kind: d.kind === "on_duty" ? "on_duty" : "wfh",
    womensHealth: d.kind === "wh_wfh",
    label: DAY_LABEL[d.kind as keyof typeof DAY_LABEL],
    reasonHidden: false,
    ...(d.kind === "wh_wfh" && d.userId !== user.id ? whView(user.gender, d.reason) : {}),
    photoUrl: photoId ? signFileLink(photoId) : null,
  }));
  const items = [...leaveItems, ...dayItems].sort((a, b) => +new Date(a.createdAt) - +new Date(b.createdAt));
  res.json({ items });
});

async function approverBalance(l: any, joiningDate: string, probationEndDate: string | null) {
  const type = (await leaveTypes(pool, false)).find((t) => t.id === l.leaveTypeId);
  if (type?.unpaid) return { balance: 0, balanceWord: "Unpaid leave (no balance)" };
  if (type && type.quotaDays !== null) {
    const q = await quotaLeft({ id: l.userId, joiningDate, probationEndDate }, type, l.startDate, pool, l.id);
    return { balance: q.left, balanceWord: `${type.name} ${q.word}` };
  }
  return { balance: (await balanceFor({ id: l.userId, joiningDate, probationEndDate })).balance, balanceWord: null };
}

approvalsRouter.post("/:kind/:id/approve", async (req, res) => {
  const user = me(req);
  const { comment } = parse(decideSchema, req.body);
  await decide(user, req.params.kind, req.params.id, "approved", comment);
  res.json({ ok: true });
});

approvalsRouter.post("/:kind/:id/reject", async (req, res) => {
  const user = me(req);
  const { comment } = parse(rejectSchema, req.body);
  await decide(user, req.params.kind, req.params.id, "rejected", comment);
  res.json({ ok: true });
});

async function decide(user: AuthUser, kind: string, id: string, status: "approved" | "rejected", comment: string) {
  if (kind === "leave") return decideLeave(user, id, status, comment);
  if (kind === "day") return decideDay(user, id, status, comment);
  throw notFound();
}

async function assertMayDecide(user: AuthUser, requesterId: string, approverId: string | null) {
  if (requesterId === user.id && !topOfOrg(user)) throw forbidden("You can't approve your own request.");
  if (approverId !== user.id && !isHR(user)) throw forbidden("This request isn't assigned to you.");
}

/**
 * The request was decided before this call. A retry of the same decision by the same
 * person is answered as a success (safe to retry, PRD §9); anything else is a conflict
 * naming who decided first. Returns null when the call should count as a success.
 */
async function alreadyDecided(sql: string, id: string, client: pg.PoolClient, user: AuthUser, wanted: string) {
  const row = await one<{ status: string; decidedBy: string | null; decidedById: string | null }>(sql, [id], client);
  if (!row) throw notFound();
  if (row.decidedById === user.id && row.status === wanted) return null;
  const verb = row.status === "approved" ? "approved" : row.status === "rejected" ? "rejected" : "cancelled";
  return conflict("ALREADY_DECIDED", row.decidedBy ? `Already ${verb} by ${row.decidedBy}.` : `This request was already ${verb}.`);
}

async function decideLeave(user: AuthUser, id: string, status: "approved" | "rejected", comment: string) {
  await tx(async (client) => {
    const req = await one<{
      userId: string; approverId: string | null; status: string; leaveTypeId: string; startDate: string;
      endDate: string; half: "none" | "first" | "second"; joiningDate: string; probationEndDate: string | null; typeName: string;
    }>(
      `SELECT l.user_id AS "userId", l.approver_id AS "approverId", l.status, l.leave_type_id AS "leaveTypeId",
              l.start_date AS "startDate", l.end_date AS "endDate", l.half, u.joining_date AS "joiningDate",
              u.probation_end_date AS "probationEndDate", t.name AS "typeName"
       FROM leave_requests l JOIN users u ON u.id = l.user_id JOIN leave_types t ON t.id = l.leave_type_id
       WHERE l.id = $1`,
      [id],
      client,
    );
    if (!req) throw notFound();
    await assertMayDecide(user, req.userId, req.approverId);
    await lockUser(client, req.userId);
    if (status === "approved") {
      // Re-check the balance at approval time, ignoring this request's own hold.
      await checkLeaveRequestForApproval(req, id, client);
    }
    const updated = await one(
      `UPDATE leave_requests SET status = $2, decided_by = $3, decided_at = now(), comment = $4
       WHERE id = $1 AND status = 'pending' RETURNING id`,
      [id, status, user.id, comment],
      client,
    );
    if (!updated) {
      const err = await alreadyDecided(
        `SELECT l.status, u.name AS "decidedBy", l.decided_by AS "decidedById"
         FROM leave_requests l LEFT JOIN users u ON u.id = l.decided_by WHERE l.id = $1`,
        id,
        client,
        user,
        status,
      );
      if (err) throw err;
      return;
    }
    const when = req.startDate === req.endDate ? shortDate(req.startDate) : `${shortDate(req.startDate)} to ${shortDate(req.endDate)}`;
    await notify(
      req.userId,
      `Your ${leaveName(req.typeName)} was ${status}`,
      status === "rejected" && comment ? `${when}: "${comment}"` : when,
      "/requests",
      client,
    );
  });
}

async function checkLeaveRequestForApproval(
  req: { userId: string; joiningDate: string; probationEndDate: string | null; leaveTypeId: string; startDate: string; endDate: string; half: "none" | "first" | "second" },
  id: string,
  client: pg.PoolClient,
) {
  // Every other rule was checked when the request was made. At approval time only the
  // balance can have changed (another request approved since), so check that again.
  const person = { id: req.userId, joiningDate: req.joiningDate, probationEndDate: req.probationEndDate };
  const own = await one<{ days: number; leaveYear: number }>(`SELECT days, leave_year AS "leaveYear" FROM leave_requests WHERE id = $1`, [id], client);
  if (!own) throw notFound();
  const type = (await leaveTypes(client, false)).find((t) => t.id === req.leaveTypeId);
  if (type?.unpaid) return;
  if (type && type.quotaDays !== null) {
    const q = await quotaLeft(person, type, req.startDate, client, id);
    if (q.left < own.days - 1e-9) throw conflict("NO_BALANCE", `They have ${q.left} ${type.name} days left ${q.word}, and this needs ${own.days}.`);
    return;
  }
  const balance = await balanceFor(person, own.leaveYear, client);
  if (balance.balance < own.days - 1e-9) {
    throw conflict("NO_BALANCE", `They have ${balance.balance} days left, and this needs ${own.days}.`);
  }
}

async function decideDay(user: AuthUser, groupId: string, status: "approved" | "rejected", comment: string) {
  await tx(async (client) => {
    const rows = await query<{ userId: string; approverId: string | null; kind: string; date: string }>(
      `SELECT user_id AS "userId", approver_id AS "approverId", kind, date FROM day_requests
       WHERE group_id = $1 AND status = 'pending' ORDER BY date FOR UPDATE`,
      [groupId],
      client,
    );
    if (rows.length === 0) {
      const err = await alreadyDecided(
        `SELECT r.status, u.name AS "decidedBy", r.decided_by AS "decidedById"
         FROM day_requests r LEFT JOIN users u ON u.id = r.decided_by
         WHERE r.group_id = $1 ORDER BY r.decided_at DESC NULLS LAST LIMIT 1`,
        groupId,
        client,
        user,
        status,
      );
      if (err) throw err;
      return;
    }
    const first = rows[0];
    await assertMayDecide(user, first.userId, first.approverId);
    await client.query(
      `UPDATE day_requests SET status = $2, decided_by = $3, decided_at = now(), comment = $4
       WHERE group_id = $1 AND status = 'pending'`,
      [groupId, status, user.id, comment],
    );
    const label = DAY_LABEL[first.kind as keyof typeof DAY_LABEL];
    const when = rows.map((r) => shortDate(r.date)).join(", ");
    await notify(
      first.userId,
      `Your ${label} request was ${status}`,
      status === "rejected" && comment ? `${when}: "${comment}"` : when,
      "/requests",
      client,
    );
    if (status === "approved" && (first.kind === "wfh" || first.kind === "wh_wfh")) {
      // Same neutral note a manager gets for every WFH day (see women's health days).
      const manager = await one<{ managerId: string | null }>(`SELECT manager_id AS "managerId" FROM users WHERE id = $1`, [first.userId], client);
      if (manager?.managerId && manager.managerId !== user.id) {
        const name = await one<{ name: string }>("SELECT name FROM users WHERE id = $1", [first.userId], client);
        await notify(manager.managerId, `${name?.name} is working from home`, when, "/team", client);
      }
    }
  });
}
