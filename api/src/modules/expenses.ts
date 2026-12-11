import { now } from "../lib/clock";
// Expense claims (brief M5). Submitted -> Approved by the manager -> Paid by Finance or HR,
// or Rejected with a reason at either step. Every step notifies the person who claimed.
// Finance and HR see every claim, filter by month and status, and export CSV.
import { Router } from "express";
import multer from "multer";
import { expensePaySchema, expenseSchema, rejectSchema } from "@venxr/shared";
import { one, query, tx } from "../db/pool";
import { badRequest, conflict, forbidden, notFound } from "../lib/errors";
import { parse } from "../lib/validate";
import { audit } from "../lib/audit";
import { notify } from "../lib/notify";
import { signFileLink } from "../lib/tokens";
import { isHR, me, topOfOrg, type AuthUser } from "../middleware/auth";
import { logEvent, mayDecide, tellApprover } from "../lib/routing";
import { saveUpload } from "./files";

export const expensesRouter = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });
const RECEIPT_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "application/pdf"];

const rupees = (paise: number | string) => `₹${(Number(paise) / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

async function isFinance(user: AuthUser) {
  if (isHR(user)) return true;
  return Boolean(await one("SELECT 1 FROM users WHERE id = $1 AND is_finance", [user.id]));
}

const COLUMNS = `e.id, e.user_id AS "userId", u.name AS "userName", u.designation, u.department, u.employee_code AS "employeeCode",
  e.category, e.amount_paise AS "amountPaise", e.spent_on AS "spentOn", e.description, e.receipt_id AS "receiptId", e.status,
  e.created_at AS "createdAt", e.approver_id IS NULL AS "hrQueue", ap.name AS "approverName",
  e.approved_at AS "approvedAt", ab.name AS "approvedByName", e.paid_at AS "paidAt", pb.name AS "paidByName", e.payment_ref AS "paymentRef",
  e.rejected_at AS "rejectedAt", rb.name AS "rejectedByName", e.reject_reason AS "rejectReason"`;
const JOINS = `FROM expense_claims e JOIN users u ON u.id = e.user_id
  LEFT JOIN users ap ON ap.id = e.approver_id LEFT JOIN users ab ON ab.id = e.approved_by
  LEFT JOIN users pb ON pb.id = e.paid_by LEFT JOIN users rb ON rb.id = e.rejected_by`;

const shape = ({ receiptId, amountPaise, ...r }: any) => ({
  ...r,
  amount: Number(amountPaise) / 100,
  receiptUrl: receiptId ? signFileLink(receiptId) : null,
});

expensesRouter.post("/", upload.single("receipt"), async (req, res) => {
  const user = me(req);
  const input = parse(expenseSchema, req.body);
  if (!req.file) throw badRequest("NO_RECEIPT", "Add a photo or PDF of the receipt.");
  const key = typeof req.headers["idempotency-key"] === "string" ? req.headers["idempotency-key"].slice(0, 80) : null;
  if (key) {
    const again = await one<any>(`SELECT ${COLUMNS} ${JOINS} WHERE e.user_id = $1 AND e.request_key = $2`, [user.id, key]);
    if (again) return void res.status(201).json(shape(again));
  }
  const receiptId = await saveUpload(user.id, "receipt", req.file, RECEIPT_TYPES);
  const approverId = user.managerId && user.managerId !== user.id ? user.managerId : null;
  const row = await one<{ id: string }>(
    `INSERT INTO expense_claims (user_id, category, amount_paise, spent_on, description, receipt_id, approver_id, request_key, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
    [user.id, input.category, Math.round(input.amount * 100), input.spentOn, input.description, receiptId, approverId, key, now()],
  );
  const title = `${user.name} claimed ${rupees(Math.round(input.amount * 100))}`;
  if (approverId) await notify(approverId, title, `${input.category} · ${input.description}`, "/approvals");
  else
    await query(
      `INSERT INTO notifications (user_id, title, body, link)
       SELECT id, $1, $2, '/approvals' FROM users WHERE role IN ('hr', 'superadmin') AND status = 'active' AND id <> $3`,
      [title, `${input.category} · ${input.description}`, user.id],
    );
  const created = await one<any>(`SELECT ${COLUMNS} ${JOINS} WHERE e.id = $1`, [row!.id]);
  res.status(201).json(shape(created));
});

expensesRouter.get("/mine", async (req, res) => {
  const user = me(req);
  const rows = await query(`SELECT ${COLUMNS} ${JOINS} WHERE e.user_id = $1 ORDER BY e.created_at DESC LIMIT 200`, [user.id]);
  res.json({ claims: rows.map(shape) });
});

/** What's waiting for me: claims to approve (my reports, or the HR queue) and, for Finance/HR, claims to pay. */
expensesRouter.get("/inbox", async (req, res) => {
  const user = me(req);
  const finance = await isFinance(user);
  const rows = await query(
    `SELECT ${COLUMNS} ${JOINS}
     WHERE (e.user_id <> $1 OR $4) AND (
       (e.status = 'submitted' AND (e.approver_id = $1 OR ($2 AND e.approver_id IS NULL)))
       OR (e.status = 'approved' AND $3)
     )
     ORDER BY e.created_at LIMIT 200`,
    [user.id, isHR(user), finance, topOfOrg(user)],
  );
  res.json({ claims: rows.map(shape) });
});

/** Finance / HR: every claim, by month (YYYY-MM) and status. */
expensesRouter.get("/all", async (req, res) => {
  const user = me(req);
  if (!(await isFinance(user))) throw forbidden("Only Finance and HR see all claims.");
  const { month, status } = filters(req.query);
  const rows = await query(
    `SELECT ${COLUMNS} ${JOINS}
     WHERE ($1 = '' OR to_char(e.spent_on, 'YYYY-MM') = $1) AND ($2 = '' OR e.status = $2)
     ORDER BY e.spent_on DESC, e.created_at DESC LIMIT 2000`,
    [month, status],
  );
  const totals = await one<any>(
    `SELECT count(*)::int AS count, coalesce(sum(amount_paise), 0)::bigint AS paise,
            coalesce(sum(amount_paise) FILTER (WHERE status = 'approved'), 0)::bigint AS "toPayPaise"
     FROM expense_claims e WHERE ($1 = '' OR to_char(e.spent_on, 'YYYY-MM') = $1) AND ($2 = '' OR e.status = $2)`,
    [month, status],
  );
  res.json({ claims: rows.map(shape), totals: { count: totals.count, amount: Number(totals.paise) / 100, toPay: Number(totals.toPayPaise) / 100 } });
});

expensesRouter.get("/all.csv", async (req, res) => {
  const user = me(req);
  if (!(await isFinance(user))) throw forbidden("Only Finance and HR export claims.");
  const { month, status } = filters(req.query);
  const rows = await query<any>(
    `SELECT ${COLUMNS} ${JOINS}
     WHERE ($1 = '' OR to_char(e.spent_on, 'YYYY-MM') = $1) AND ($2 = '' OR e.status = $2)
     ORDER BY e.spent_on, u.name`,
    [month, status],
  );
  const esc = (v: unknown) => {
    const s = String(v ?? "");
    const safe = /^[=+\-@]/.test(s) ? `'${s}` : s; // no formulas when opened in Excel
    return `"${safe.replace(/"/g, '""')}"`;
  };
  const day = (v: unknown) => (v ? new Date(String(v)).toISOString().slice(0, 10) : "");
  const lines = [
    "employee_id,name,department,category,amount_inr,spent_on,description,status,approved_by,approved_on,paid_by,paid_on,payment_ref,rejected_by,reject_reason,submitted_on",
    ...rows.map((r) =>
      [r.employeeCode, r.userName, r.department, r.category, (Number(r.amountPaise) / 100).toFixed(2), String(r.spentOn).slice(0, 10), r.description,
        r.status, r.approvedByName, day(r.approvedAt), r.paidByName, day(r.paidAt), r.paymentRef, r.rejectedByName, r.rejectReason, day(r.createdAt)]
        .map(esc).join(","),
    ),
  ];
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="venxr-expenses-${month || "all"}${status ? `-${status}` : ""}.csv"`);
  res.send("﻿" + lines.join("\n"));
});

function filters(q: Record<string, unknown>) {
  const month = typeof q.month === "string" && /^\d{4}-\d{2}$/.test(q.month) ? q.month : "";
  const status = typeof q.status === "string" && ["submitted", "approved", "paid", "rejected", "cancelled"].includes(q.status) ? q.status : "";
  return { month, status };
}

async function lockClaim(client: any, id: string) {
  const c = await one<any>(
    `SELECT id, user_id AS "userId", approver_id AS "approverId", status, amount_paise AS "amountPaise", category, created_at AS "createdAt" FROM expense_claims WHERE id = $1 FOR UPDATE`,
    [id],
    client,
  );
  if (!c) throw notFound("That claim doesn't exist.");
  return c;
}

expensesRouter.post("/:id/approve", async (req, res) => {
  const user = me(req);
  const comment = String(req.body?.comment ?? "").trim().slice(0, 500);
  await tx(async (client) => {
    const c = await lockClaim(client, String(req.params.id));
    if (c.status !== "submitted") {
      if (c.status === "approved" || c.status === "paid") return; // a repeated tap
      throw conflict("ALREADY_DECIDED", "This claim was already decided.");
    }
    // The manager approves; HR only for claims with no manager, or stuck 3 working days (with a reason).
    const standing = await mayDecide(user, { requesterId: c.userId, approverId: c.approverId, createdAt: c.createdAt }, comment, client);
    await client.query("UPDATE expense_claims SET status = 'approved', approved_by = $2, approved_at = now(), on_behalf_of = $3 WHERE id = $1", [c.id, user.id, standing.onBehalfOf]);
    await logEvent(client, "expense", c.id, user.id, "approved", standing.onBehalfOf, comment);
    if (standing.onBehalfOf) await tellApprover(client, standing.onBehalfOf, user, "an expense claim", "approved", comment);
    await notify(c.userId, `Your ${rupees(c.amountPaise)} claim is approved`, `${c.category} · Finance pays it next`, "/expenses", client);
    await client.query(
      `INSERT INTO notifications (user_id, title, body, link)
       SELECT id, $1, $2, '/approvals' FROM users WHERE status = 'active' AND is_finance AND id <> $3`,
      [`Expense to pay: ${rupees(c.amountPaise)}`, `${c.category}, approved by ${user.name}`, c.userId],
    );
    await audit(user.id, "approve", "expense", c.id, null, null, client);
  });
  res.json({ ok: true });
});

expensesRouter.post("/:id/pay", async (req, res) => {
  const user = me(req);
  const { reference } = parse(expensePaySchema, req.body ?? {});
  if (!(await isFinance(user))) throw forbidden("Only Finance or HR can mark a claim paid.");
  await tx(async (client) => {
    const c = await lockClaim(client, String(req.params.id));
    if (c.userId === user.id && !topOfOrg(user)) throw forbidden("You can't mark your own claim paid.");
    if (c.status === "paid") return;
    if (c.status !== "approved") throw conflict("NOT_APPROVED", "Only approved claims can be paid.");
    await client.query("UPDATE expense_claims SET status = 'paid', paid_by = $2, paid_at = now(), payment_ref = $3 WHERE id = $1", [c.id, user.id, reference]);
    await notify(c.userId, `Your ${rupees(c.amountPaise)} claim is paid`, reference ? `Reference: ${reference}` : c.category, "/expenses", client);
    await audit(user.id, "pay", "expense", c.id, null, { reference }, client);
  });
  res.json({ ok: true });
});

expensesRouter.post("/:id/reject", async (req, res) => {
  const user = me(req);
  const { comment } = parse(rejectSchema, req.body);
  const finance = await isFinance(user);
  await tx(async (client) => {
    const c = await lockClaim(client, String(req.params.id));
    if (c.userId === user.id && !topOfOrg(user)) throw forbidden("You can't reject your own claim. Cancel it instead.");
    if (c.status === "rejected") return;
    let onBehalf: string | null = null;
    if (c.status === "submitted") {
      onBehalf = (await mayDecide(user, { requesterId: c.userId, approverId: c.approverId, createdAt: c.createdAt }, comment, client)).onBehalfOf;
    } else if (!(c.status === "approved" && finance)) {
      throw c.status === "approved" ? forbidden("This claim isn't for you to decide.") : conflict("ALREADY_DECIDED", "This claim was already decided.");
    }
    await client.query(
      "UPDATE expense_claims SET status = 'rejected', rejected_by = $2, rejected_at = now(), reject_reason = $3 WHERE id = $1",
      [c.id, user.id, comment],
    );
    await notify(c.userId, `Your ${rupees(c.amountPaise)} claim was rejected`, comment, "/expenses", client);
    await logEvent(client, "expense", c.id, user.id, "rejected", onBehalf, comment);
    if (onBehalf) await tellApprover(client, onBehalf, user, "an expense claim", "rejected", comment);
    await audit(user.id, "reject", "expense", c.id, null, { comment }, client);
  });
  res.json({ ok: true });
});

expensesRouter.post("/:id/cancel", async (req, res) => {
  const user = me(req);
  const row = await one(
    "UPDATE expense_claims SET status = 'cancelled' WHERE id = $1 AND user_id = $2 AND status = 'submitted' RETURNING id",
    [req.params.id, user.id],
  );
  if (!row) throw conflict("CANT_CANCEL", "Only a claim that hasn't been approved yet can be cancelled.");
  res.json({ ok: true });
});
