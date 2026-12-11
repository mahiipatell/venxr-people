// Leave: one shared casual/sick balance, monthly credit, notice and document rules.
import { Router } from "express";
import multer from "multer";
import { addDays, leaveCreateSchema, leaveQuoteSchema, shortDate } from "@venxr/shared";
import { one, pool, query, tx, lockUser } from "../db/pool";
import { badRequest, conflict, notFound } from "../lib/errors";
import { now, todayIST } from "../lib/clock";
import { parse } from "../lib/validate";
import { notify, notifyHR } from "../lib/notify";
import { signFileLink } from "../lib/tokens";
import { me } from "../middleware/auth";
import { balanceFor, checkLeaveRequest, eligibleFor, leaveSettings, leaveTypes, quotaLeft, resolveApprover } from "../services/leave";
import { saveUpload } from "./files";

export const leaveRouter = Router();

/** A sick-leave certificate can be added up to 2 days after applying (PRD §4, default). */
export const SICK_DOC_GRACE_DAYS = 2;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

/** Everything the leave form needs in one call: types, balance, holidays, today. */
leaveRouter.get("/overview", async (req, res) => {
  const user = me(req);
  const today = todayIST();
  const [allTypes, balance, holidays, settings] = await Promise.all([
    leaveTypes(),
    balanceFor(user),
    query("SELECT date, name FROM holidays WHERE date >= $1 ORDER BY date LIMIT 40", [addDays(today, -30)]),
    leaveSettings(),
  ]);
  // Only the types this person can take; types with their own allowance say what's left.
  const types = await Promise.all(
    allTypes.filter((t) => eligibleFor(user, t, today)).map(async (t) => {
      if (t.quotaDays === null) return { ...t, own: null };
      const q = await quotaLeft(user, t, today);
      return { ...t, own: { left: q.left, used: q.used, of: t.quotaDays, word: q.word, periodEnd: q.end } };
    }),
  );
  res.json({ today, types, balance, holidays, settings });
});

// PRD §9 contract: balance and types on their own (the app uses /overview for both at once).
leaveRouter.get("/balance", async (req, res) => {
  res.json(await balanceFor(me(req)));
});

leaveRouter.get("/types", async (req, res) => {
  const user = me(req);
  res.json({ types: (await leaveTypes()).filter((t) => eligibleFor(user, t)) });
});

leaveRouter.post("/quote", async (req, res) => {
  const user = me(req);
  const input = parse(leaveQuoteSchema, req.body);
  res.json(await checkLeaveRequest(user, input));
});

leaveRouter.post("/", async (req, res) => {
  const user = me(req);
  const input = parse(leaveCreateSchema, req.body);
  const created = await tx(async (client) => {
    // Two quick taps on Submit are handled one after the other, never both at once.
    await lockUser(client, user.id);
    const quote = await checkLeaveRequest(user, input, client);
    const approverId = await resolveApprover(user.id, client);
    const row = await one<{ id: string }>(
      `INSERT INTO leave_requests (user_id, leave_type_id, leave_year, start_date, end_date, half, days, reason, approver_id, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
      // created_at comes from the app clock, so the certificate deadline uses the same "today" as everything else.
      [user.id, input.leaveTypeId, quote.leaveYear, input.startDate, input.endDate, input.half, quote.days, input.reason, approverId, now()],
      client,
    );
    // A manager going on leave picks who covers their team: their own manager, or HR (M05).
    const reports = await one<{ n: number }>("SELECT count(*)::int AS n FROM users WHERE manager_id = $1 AND status = 'active'", [user.id], client);
    if ((reports?.n ?? 0) > 0) {
      const mgr = await one<{ managerId: string | null }>('SELECT manager_id AS "managerId" FROM users WHERE id = $1', [user.id], client);
      const coverId = input.cover === "hr" || !mgr?.managerId ? null : mgr.managerId;
      await client.query(
        "INSERT INTO covers (manager_id, cover_id, from_date, to_date, leave_request_id) VALUES ($1, $2, $3, $4, $5)",
        [user.id, coverId, input.startDate, input.endDate, row!.id],
      );
    }
    const when = input.startDate === input.endDate ? shortDate(input.startDate) : `${shortDate(input.startDate)} to ${shortDate(input.endDate)}`;
    const title = `${user.name} asked for leave`;
    const body = `${when} · ${quote.days} ${quote.days === 1 ? "day" : "days"}`;
    if (approverId) await notify(approverId, title, body, "/approvals", client);
    else await notifyHR(title, body, "/approvals", client);
    return { id: row!.id, ...quote };
  });
  res.status(201).json(created);
});

/**
 * Who your requests go to right now, and why (E13): your manager, their cover while they're
 * away, the next manager up, or HR. For managers, what going on leave means for their team (M05).
 */
leaveRouter.get("/routing", async (req, res) => {
  const user = me(req);
  const today = todayIST();
  const approverId = await resolveApprover(user.id);
  const [approver, manager, reports, waiting] = await Promise.all([
    approverId ? one<{ name: string }>("SELECT name FROM users WHERE id = $1", [approverId]) : null,
    one<{ id: string | null; name: string | null; awayUntil: string | null }>(
      `SELECT m.id, m.name, (SELECT max(l.end_date) FROM leave_requests l WHERE l.user_id = m.id AND l.status = 'approved' AND l.half = 'none'
               AND $2 BETWEEN l.start_date AND l.end_date) AS "awayUntil"
       FROM users u LEFT JOIN users m ON m.id = u.manager_id WHERE u.id = $1`,
      [user.id, today],
    ),
    one<{ n: number }>("SELECT count(*)::int AS n FROM users WHERE manager_id = $1 AND status = 'active'", [user.id]),
    one<{ n: number }>(
      `SELECT ((SELECT count(*) FROM leave_requests WHERE approver_id = $1 AND status = 'pending')
             + (SELECT count(DISTINCT group_id) FROM day_requests WHERE approver_id = $1 AND status = 'pending')
             + (SELECT count(*) FROM expense_claims WHERE approver_id = $1 AND status = 'submitted'))::int AS n`,
      [user.id],
    ),
  ]);
  res.json({
    approverId,
    approverName: approver?.name ?? null,
    toHR: approverId === null,
    managerName: manager?.name ?? null,
    managerAwayUntil: manager?.awayUntil ?? null,
    isManager: (reports?.n ?? 0) > 0,
    waitingForMe: waiting?.n ?? 0,
    myManagerName: manager?.name ?? null,
  });
});

leaveRouter.get("/mine", async (req, res) => {
  const user = me(req);
  const rows = await query(
    `SELECT l.id, t.name AS "typeName", t.code AS "typeCode", l.start_date AS "startDate", l.end_date AS "endDate",
            l.half, l.days, l.reason, l.status, l.comment, l.created_at AS "createdAt", l.decided_at AS "decidedAt", l.document_id AS "documentId",
            t.document_after_days AS "documentAfterDays", d.name AS "decidedByName", a.name AS "approverName",
            (l.created_at AT TIME ZONE 'Asia/Kolkata')::date + ${SICK_DOC_GRACE_DAYS} AS "documentDueDate"
     FROM leave_requests l JOIN leave_types t ON t.id = l.leave_type_id
     LEFT JOIN users d ON d.id = l.decided_by LEFT JOIN users a ON a.id = l.approver_id
     WHERE l.user_id = $1 ORDER BY l.start_date DESC LIMIT 100`,
    [user.id],
  );
  res.json(
    rows.map(({ documentId, documentAfterDays, documentDueDate, ...r }) => {
      const documentNeeded =
        !documentId && documentAfterDays !== null && r.days > documentAfterDays && ["pending", "approved"].includes(r.status);
      return {
        ...r,
        documentUrl: documentId ? signFileLink(documentId) : null,
        documentNeeded,
        documentDueDate: documentNeeded ? documentDueDate : null,
        documentOverdue: documentNeeded && documentDueDate < todayIST(),
      };
    }),
  );
});

leaveRouter.post("/:id/cancel", async (req, res) => {
  const user = me(req);
  const today = todayIST();
  const row = await one<{ status: string; startDate: string; approverId: string | null; endDate: string }>(
    `UPDATE leave_requests SET status = 'cancelled'
     WHERE id = $1 AND user_id = $2 AND (status = 'pending' OR (status = 'approved' AND start_date > $3))
     RETURNING status, start_date AS "startDate", end_date AS "endDate", approver_id AS "approverId"`,
    [req.params.id, user.id, today],
  );
  if (!row) {
    const exists = await one("SELECT status FROM leave_requests WHERE id = $1 AND user_id = $2", [req.params.id, user.id]);
    if (!exists) throw notFound();
    throw conflict("CANT_CANCEL", "This leave has already started or been decided. Contact your manager or HR.");
  }
  if (row.approverId) {
    await notify(row.approverId, `${user.name} cancelled leave`, shortDate(row.startDate), "/team/calendar");
  }
  res.json({ ok: true });
});

/** Sick leave over 3 days needs a document, which can be added after applying. */
leaveRouter.post("/:id/document", upload.single("file"), async (req, res) => {
  const user = me(req);
  const request = await one(
    "SELECT id FROM leave_requests WHERE id = $1 AND user_id = $2 AND status IN ('pending', 'approved')",
    [req.params.id, user.id],
  );
  if (!request) throw notFound();
  if (!req.file) throw badRequest("NO_FILE", "Choose a photo or PDF to upload.");
  const fileId = await saveUpload(user.id, "document", req.file, ["image/jpeg", "image/png", "image/webp", "application/pdf"]);
  await pool.query("UPDATE leave_requests SET document_id = $2 WHERE id = $1", [req.params.id, fileId]);
  res.json({ ok: true, documentUrl: signFileLink(fileId) });
});
