// HR admin › Approvals (design: H09): every open request with who it's with and how long
// it has waited. HR can act on behalf of the approver once a request is Stuck (3 working
// days) or has no approver; the decision goes through the normal approve / reject routes.
import { Router } from "express";
import { leaveName } from "@venxr/shared";
import { query } from "../db/pool";
import { todayIST } from "../lib/clock";
import { HR_AFTER_DAYS, routeWaiting, workingDaysSince } from "../lib/routing";

export const hrApprovalsRouter = Router();

type Row = {
  kind: "leave" | "day" | "expense"; id: string; userId: string; userName: string; department: string;
  what: string; startDate: string | null; endDate: string | null; days: number | null; amountPaise: number | null;
  approverId: string | null; approverName: string | null; approverTitle: string | null; routedFromName: string | null;
  createdAt: string; status: string; decidedAt: string | null; decidedByName: string | null; onBehalfOfName: string | null; comment: string;
};

hrApprovalsRouter.get("/", async (req, res) => {
  await routeWaiting().catch(() => undefined);
  const tab = String(req.query.tab ?? "open");
  const month = todayIST().slice(0, 7);
  const done = tab === "done";
  const rows = await query<Row>(
    `SELECT 'leave' AS kind, l.id::text AS id, l.user_id AS "userId", u.name AS "userName", u.department,
            t.name AS what, l.start_date AS "startDate", l.end_date AS "endDate", l.days::float AS days, NULL::bigint AS "amountPaise",
            l.approver_id AS "approverId", a.name AS "approverName", a.designation AS "approverTitle", rf.name AS "routedFromName",
            l.created_at AS "createdAt", l.status, l.decided_at AS "decidedAt", d.name AS "decidedByName", ob.name AS "onBehalfOfName", l.comment
       FROM leave_requests l JOIN users u ON u.id = l.user_id JOIN leave_types t ON t.id = l.leave_type_id
       LEFT JOIN users a ON a.id = l.approver_id LEFT JOIN users rf ON rf.id = l.routed_from
       LEFT JOIN users d ON d.id = l.decided_by LEFT JOIN users ob ON ob.id = l.on_behalf_of
      WHERE ${done ? "l.status IN ('approved','rejected') AND to_char(l.decided_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') = $1" : "l.status = 'pending' AND $1 = $1"}
     UNION ALL
     SELECT 'day', r.group_id::text, min(r.user_id::text)::uuid, min(u.name), min(u.department),
            CASE WHEN min(r.kind) = 'on_duty' THEN 'On duty' WHEN min(r.kind) = 'wed_swap' THEN 'Wednesday swap' ELSE 'WFH' END,
            min(r.date), max(r.date), count(*)::float, NULL,
            min(r.approver_id::text)::uuid, min(a.name), min(a.designation), min(rf.name),
            min(r.created_at), min(r.status), max(r.decided_at), min(d.name), min(ob.name), min(r.comment)
       FROM day_requests r JOIN users u ON u.id = r.user_id LEFT JOIN users a ON a.id = r.approver_id
       LEFT JOIN users rf ON rf.id = r.routed_from LEFT JOIN users d ON d.id = r.decided_by LEFT JOIN users ob ON ob.id = r.on_behalf_of
      WHERE r.kind <> 'wh_wfh' AND ${done ? "r.status IN ('approved','rejected') AND to_char(r.decided_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') = $1" : "r.status = 'pending'"}
      GROUP BY r.group_id
     UNION ALL
     SELECT 'expense', e.id::text, e.user_id, u.name, u.department, e.category, e.spent_on, e.spent_on, NULL, e.amount_paise,
            e.approver_id, a.name, a.designation, NULL, e.created_at,
            CASE WHEN e.status = 'submitted' THEN 'pending' ELSE e.status END, coalesce(e.approved_at, e.rejected_at),
            coalesce(ap.name, rj.name), ob.name, coalesce(e.reject_reason, '')
       FROM expense_claims e JOIN users u ON u.id = e.user_id LEFT JOIN users a ON a.id = e.approver_id
       LEFT JOIN users ap ON ap.id = e.approved_by LEFT JOIN users rj ON rj.id = e.rejected_by LEFT JOIN users ob ON ob.id = e.on_behalf_of
      WHERE ${done ? "e.status IN ('approved','paid','rejected') AND to_char(coalesce(e.approved_at, e.rejected_at) AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM') = $1" : "e.status = 'submitted'"}
     ORDER BY "createdAt"`,
    [month],
  );
  const items = await Promise.all(
    rows.map(async (r) => {
      const waitingDays = done ? 0 : await workingDaysSince(r.createdAt);
      const state = done
        ? r.status
        : r.approverId === null
          ? "to_hr"
          : waitingDays >= HR_AFTER_DAYS
            ? "stuck"
            : r.routedFromName
              ? "rerouted"
              : "waiting";
      return {
        ...r,
        what: r.kind === "leave" ? leaveName(r.what, true) : r.kind === "expense" ? `Expense · ${r.what}` : r.what,
        waitingDays,
        state,
        canAct: !done && (r.approverId === null || waitingDays >= HR_AFTER_DAYS),
      };
    }),
  );
  const open = done ? [] : items;
  const counts = done
    ? { done: items.length }
    : { needs: open.filter((i) => i.canAct).length, stuck: open.filter((i) => i.state === "stuck").length, open: open.length };
  const shown = tab === "needs" ? items.filter((i) => i.canAct) : tab === "stuck" ? items.filter((i) => i.state === "stuck") : items;
  res.json({ tab, counts, items: shown });
});
