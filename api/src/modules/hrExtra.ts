// HR features from the PM's design: sidebar counts, the onboarding tracker, invites and
// reminders, and offboarding with three clearances (HR, manager, finance).
import { Router } from "express";
import { addDays, clearanceSchema, offboardStartSchema, shortDate } from "@venxr/shared";
import { one, query, tx } from "../db/pool";
import { badRequest, conflict, forbidden, notFound } from "../lib/errors";
import { todayIST } from "../lib/clock";
import { parse } from "../lib/validate";
import { audit } from "../lib/audit";
import { notify, notifyHR } from "../lib/notify";
import { sendInvite, sendPendingInvites } from "../lib/mailer";
import { signFileLink } from "../lib/tokens";
import { isHR, me, type AuthUser } from "../middleware/auth";

/** Mounted under /hr (HR admins and super-admins only). */
export const hrExtraRouter = Router();
/** Mounted under /offboarding for every signed-in person: managers and finance tick their clearance here. */
export const offboardingRouter = Router();

/** Counts for the HR sidebar and banners, in one call. */
hrExtraRouter.get("/summary", async (_req, res) => {
  const row = await one(
    `SELECT
       (SELECT count(*)::int FROM checkout_corrections WHERE status = 'pending') AS "pendingCorrections",
       (SELECT count(*)::int FROM users WHERE status = 'active' AND manager_id IS NULL AND role = 'employee') AS "noManager",
       (SELECT count(*)::int FROM users WHERE status = 'active') AS active,
       (SELECT count(*)::int FROM offboardings WHERE status = 'in_progress') AS offboarding,
       (SELECT count(*)::int FROM users WHERE status = 'offboarded') AS offboarded,
       (SELECT count(*)::int FROM users WHERE status = 'active' AND onboarding_status <> 'complete') AS "onboardingOpen",
       (SELECT max(created_at) FROM users) AS "lastAdded"`,
  );
  res.json(row);
});

/** Steps done out of 3: job details seen, about you (photo + phone + gender), emergency contact. */
const STEPS_SQL = `(CASE WHEN u.onboarding_status = 'invited' THEN 0 ELSE 1 END
   + CASE WHEN u.photo_file_id IS NOT NULL AND u.phone IS NOT NULL AND u.gender IS NOT NULL THEN 1 ELSE 0 END
   + CASE WHEN u.emergency_name IS NOT NULL AND u.emergency_phone IS NOT NULL THEN 1 ELSE 0 END)`;

hrExtraRouter.get("/onboarding", async (req, res) => {
  const filter = typeof req.query.status === "string" ? req.query.status : "";
  const rows = await query(
    `SELECT u.id, u.name, u.designation, u.joining_date AS "joiningDate", u.onboarding_status AS "status",
            u.photo_file_id AS "photoId", u.invited_at AS "invitedAt", u.reminded_at AS "remindedAt",
            u.updated_at AS "updatedAt", u.created_at AS "createdAt",
            CASE WHEN u.onboarding_status = 'complete' THEN 3 ELSE LEAST(2, ${STEPS_SQL}) END AS steps
     FROM users u
     WHERE u.status = 'active' AND ($1 = '' OR u.onboarding_status = $1)
     ORDER BY CASE u.onboarding_status WHEN 'invited' THEN 0 WHEN 'in_progress' THEN 1 ELSE 2 END, u.joining_date DESC, u.name
     LIMIT 500`,
    [filter],
  );
  const counts = await one(
    `SELECT count(*) FILTER (WHERE onboarding_status = 'invited')::int AS invited,
            count(*) FILTER (WHERE onboarding_status = 'in_progress')::int AS "inProgress",
            count(*) FILTER (WHERE onboarding_status = 'complete')::int AS complete
     FROM users WHERE status = 'active'`,
  );
  res.json({
    counts,
    people: rows.map(({ photoId, ...r }) => ({ ...r, photoUrl: photoId ? signFileLink(photoId) : null })),
  });
});

/** People added (e.g. by CSV) who were never emailed an invite. */
hrExtraRouter.get("/invites/pending", async (_req, res) => {
  const r = await one<{ n: number }>(
    "SELECT count(*)::int AS n FROM users WHERE status = 'active' AND onboarding_status = 'invited' AND invited_at IS NULL",
  );
  res.json({ count: r?.n ?? 0 });
});

/** Email the invite to all of them. */
hrExtraRouter.post("/invites/pending", async (req, res) => {
  const actor = me(req);
  const count = await sendPendingInvites();
  await audit(actor.id, "invite_pending", "users", null, null, { count });
  res.json({ count });
});

/** Resend the invite email, or send a "finish your profile" reminder (email + in-app). */
hrExtraRouter.post("/employees/:id/invite", async (req, res) => {
  const actor = me(req);
  const u = await one<{ id: string; email: string; name: string; status: string; onboardingStatus: string }>(
    `SELECT id, email, name, status, onboarding_status AS "onboardingStatus" FROM users WHERE id = $1`,
    [req.params.id],
  );
  if (!u) throw notFound();
  if (u.status !== "active") throw badRequest("INACTIVE", "This person is offboarded.");
  const kind = u.onboardingStatus === "invited" ? "invite" : "reminder";
  let emailed = true;
  try {
    await sendInvite(u.email, u.name, kind);
  } catch (err) {
    emailed = false;
    console.error("Invite email failed:", (err as Error).message);
  }
  await query(`UPDATE users SET ${kind === "invite" ? "invited_at" : "reminded_at"} = now() WHERE id = $1`, [u.id]);
  if (kind === "reminder") {
    await notify(u.id, "Finish setting up your profile", "It takes about 2 minutes.", "/onboarding");
  }
  await audit(actor.id, kind === "invite" ? "invite" : "remind", "user", u.id, null, { emailed });
  res.json({ ok: true, kind, emailed });
});

// Offboarding ------------------------------------------------------------------

const OFFBOARDING_COLUMNS = `o.user_id AS "userId", o.last_working_day AS "lastWorkingDay", o.status, o.started_at AS "startedAt",
  o.hr_cleared_at AS "hrClearedAt", hr.name AS "hrClearedBy",
  o.manager_cleared_at AS "managerClearedAt", mg.name AS "managerClearedBy",
  o.finance_cleared_at AS "financeClearedAt", fi.name AS "financeClearedBy",
  u.name, u.designation, u.department, u.employee_code AS "employeeCode", u.photo_file_id AS "photoId",
  u.manager_id AS "managerId", m.name AS "managerName"`;

const OFFBOARDING_FROM = `offboardings o JOIN users u ON u.id = o.user_id LEFT JOIN users m ON m.id = u.manager_id
  LEFT JOIN users hr ON hr.id = o.hr_cleared_by LEFT JOIN users mg ON mg.id = o.manager_cleared_by
  LEFT JOIN users fi ON fi.id = o.finance_cleared_by`;

async function loadOffboarding(userId: string) {
  const row = await one(`SELECT ${OFFBOARDING_COLUMNS} FROM ${OFFBOARDING_FROM} WHERE o.user_id = $1`, [userId]);
  if (!row) return null;
  const finance = await query<{ name: string }>(
    "SELECT name FROM users WHERE is_finance AND status = 'active' AND id <> $1 ORDER BY name",
    [userId],
  );
  const reports = await one<{ n: number }>("SELECT count(*)::int AS n FROM users WHERE manager_id = $1 AND status = 'active'", [userId]);
  const { photoId, ...rest } = row;
  return { ...rest, photoUrl: photoId ? signFileLink(photoId) : null, financeUsers: finance.map((f) => f.name), directReports: reports?.n ?? 0 };
}

hrExtraRouter.get("/offboarding", async (_req, res) => {
  const rows = await query(
    `SELECT ${OFFBOARDING_COLUMNS} FROM ${OFFBOARDING_FROM} WHERE o.status = 'in_progress' ORDER BY o.last_working_day`,
  );
  res.json({ people: rows.map(({ photoId, ...r }) => ({ ...r, photoUrl: photoId ? signFileLink(photoId) : null })) });
});

hrExtraRouter.get("/offboarding/:userId", async (req, res) => {
  const row = await loadOffboarding(req.params.userId);
  if (!row) throw notFound("This person isn't being offboarded.");
  res.json(row);
});

hrExtraRouter.post("/offboarding/:userId", async (req, res) => {
  const actor = me(req);
  const { lastWorkingDay } = parse(offboardStartSchema, req.body);
  const u = await one<{ id: string; status: string; role: string; managerId: string | null; name: string }>(
    `SELECT id, status, role, manager_id AS "managerId", name FROM users WHERE id = $1`,
    [req.params.userId],
  );
  if (!u) throw notFound();
  if (u.status !== "active") throw badRequest("INACTIVE", "This person is already offboarded.");
  if (u.id === actor.id) throw forbidden("Another admin needs to offboard you.");
  if (u.role !== "employee" && actor.role !== "superadmin") throw forbidden("Only a super-admin can offboard an admin.");
  if (lastWorkingDay < addDays(todayIST(), -30)) throw badRequest("TOO_EARLY", "The last working day can't be more than 30 days ago.");
  await tx(async (c) => {
    await c.query(
      `INSERT INTO offboardings (user_id, last_working_day, started_by) VALUES ($1, $2, $3)
       ON CONFLICT (user_id) DO UPDATE SET last_working_day = EXCLUDED.last_working_day,
         status = 'in_progress', started_by = EXCLUDED.started_by, started_at = now(), completed_at = NULL,
         hr_cleared_by = NULL, hr_cleared_at = NULL, manager_cleared_by = NULL, manager_cleared_at = NULL,
         finance_cleared_by = NULL, finance_cleared_at = NULL`,
      [u.id, lastWorkingDay, actor.id],
    );
    if (u.managerId) {
      await notify(u.managerId, `Clearance needed: ${u.name}`, `Last working day ${shortDate(lastWorkingDay)}`, "/approvals", c);
    }
    const finance = await query<{ id: string }>("SELECT id FROM users WHERE is_finance AND status = 'active' AND id <> $1", [u.id], c);
    for (const f of finance) await notify(f.id, `Finance clearance needed: ${u.name}`, `Last working day ${shortDate(lastWorkingDay)}`, "/approvals", c);
    await audit(actor.id, "offboarding_start", "user", u.id, null, { lastWorkingDay }, c);
  });
  res.status(201).json(await loadOffboarding(u.id));
});

hrExtraRouter.patch("/offboarding/:userId", async (req, res) => {
  const actor = me(req);
  const { lastWorkingDay } = parse(offboardStartSchema, req.body);
  const r = await query("UPDATE offboardings SET last_working_day = $2 WHERE user_id = $1 AND status = 'in_progress' RETURNING user_id", [
    req.params.userId,
    lastWorkingDay,
  ]);
  if (r.length === 0) throw notFound("This person isn't being offboarded.");
  await audit(actor.id, "offboarding_update", "user", req.params.userId, null, { lastWorkingDay });
  res.json(await loadOffboarding(req.params.userId));
});

hrExtraRouter.post("/offboarding/:userId/cancel", async (req, res) => {
  const actor = me(req);
  const r = await query("UPDATE offboardings SET status = 'cancelled' WHERE user_id = $1 AND status = 'in_progress' RETURNING user_id", [
    req.params.userId,
  ]);
  if (r.length === 0) throw notFound("This person isn't being offboarded.");
  await audit(actor.id, "offboarding_cancel", "user", req.params.userId, null, null);
  res.json({ ok: true });
});

hrExtraRouter.post("/offboarding/:userId/remind", async (req, res) => {
  const o = await loadOffboarding(req.params.userId);
  if (!o || o.status !== "in_progress") throw notFound("This person isn't being offboarded.");
  if (!o.managerClearedAt && o.managerId) await notify(o.managerId, `Reminder: clearance for ${o.name}`, "Tick manager clearance in Approvals.", "/approvals");
  if (!o.financeClearedAt) {
    const finance = await query<{ id: string }>("SELECT id FROM users WHERE is_finance AND status = 'active' AND id <> $1", [o.userId]);
    for (const f of finance) await notify(f.id, `Reminder: finance clearance for ${o.name}`, "Tick finance clearance in Approvals.", "/approvals");
  }
  res.json({ ok: true });
});

/**
 * Offboard for real: needs all three clearances. Signs them out, cancels pending
 * requests and moves their direct reports to their own manager.
 */
hrExtraRouter.post("/offboarding/:userId/complete", async (req, res) => {
  const actor = me(req);
  await tx(async (c) => {
    const o = await one<{ userId: string; lastWorkingDay: string; hr: Date | null; mg: Date | null; fi: Date | null; managerId: string | null; name: string }>(
      `SELECT o.user_id AS "userId", o.last_working_day AS "lastWorkingDay", o.hr_cleared_at AS hr, o.manager_cleared_at AS mg,
              o.finance_cleared_at AS fi, u.manager_id AS "managerId", u.name
       FROM offboardings o JOIN users u ON u.id = o.user_id WHERE o.user_id = $1 AND o.status = 'in_progress' FOR UPDATE OF o`,
      [req.params.userId],
      c,
    );
    if (!o) throw notFound("This person isn't being offboarded.");
    const missing = [!o.hr && "HR", !o.mg && "Manager", !o.fi && "Finance"].filter(Boolean);
    if (missing.length) throw conflict("CLEARANCES", `Waiting for: ${missing.join(", ")} clearance.`);
    await c.query("UPDATE users SET manager_id = $2 WHERE manager_id = $1", [o.userId, o.managerId]);
    await c.query(
      `UPDATE users SET status = 'offboarded', last_working_day = $2, updated_at = now() WHERE id = $1`,
      [o.userId, o.lastWorkingDay],
    );
    await c.query("UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL", [o.userId]);
    await c.query("UPDATE leave_requests SET status = 'cancelled' WHERE user_id = $1 AND status = 'pending'", [o.userId]);
    await c.query("UPDATE day_requests SET status = 'cancelled' WHERE user_id = $1 AND status = 'pending'", [o.userId]);
    await c.query("UPDATE offboardings SET status = 'completed', completed_at = now() WHERE user_id = $1", [o.userId]);
    await audit(actor.id, "offboard", "user", o.userId, null, { lastWorkingDay: o.lastWorkingDay }, c);
  });
  res.json({ ok: true });
});

/** Tick a clearance. HR ticks HR; the manager (or HR) ticks Manager; a finance user (or a super-admin) ticks Finance. */
async function tickClearance(actor: AuthUser, userId: string, kind: "hr" | "manager" | "finance") {
  const o = await one<{ managerId: string | null; status: string; name: string }>(
    `SELECT u.manager_id AS "managerId", o.status, u.name FROM offboardings o JOIN users u ON u.id = o.user_id WHERE o.user_id = $1`,
    [userId],
  );
  if (!o || o.status !== "in_progress") throw notFound("This person isn't being offboarded.");
  if (userId === actor.id) throw forbidden("You can't clear your own offboarding.");
  const actorRow = await one<{ isFinance: boolean }>(`SELECT is_finance AS "isFinance" FROM users WHERE id = $1`, [actor.id]);
  const allowed =
    kind === "hr" ? isHR(actor) : kind === "manager" ? o.managerId === actor.id || isHR(actor) : Boolean(actorRow?.isFinance) || actor.role === "superadmin";
  if (!allowed) throw forbidden("You can't tick this clearance.");
  const updated = await query(
    `UPDATE offboardings SET ${kind}_cleared_by = $2, ${kind}_cleared_at = now() WHERE user_id = $1 AND ${kind}_cleared_at IS NULL RETURNING user_id`,
    [userId, actor.id],
  );
  if (updated.length) {
    await audit(actor.id, `clearance_${kind}`, "user", userId, null, null);
    await notifyHR(`${kind === "hr" ? "HR" : kind === "manager" ? "Manager" : "Finance"} clearance done: ${o.name}`, `by ${actor.name}`, `/admin/offboarding/${userId}`);
  }
}

hrExtraRouter.post("/offboarding/:userId/clear", async (req, res) => {
  const { kind } = parse(clearanceSchema, req.body);
  await tickClearance(me(req), req.params.userId, kind);
  res.json(await loadOffboarding(req.params.userId));
});

/** Clearances waiting for this person: manager clearance for their reports, finance clearance if they're finance. */
offboardingRouter.get("/tasks", async (req, res) => {
  const user = me(req);
  const row = await one<{ isFinance: boolean }>(`SELECT is_finance AS "isFinance" FROM users WHERE id = $1`, [user.id]);
  const rows = await query(
    `SELECT o.user_id AS "userId", u.name, u.designation, o.last_working_day AS "lastWorkingDay",
            CASE WHEN u.manager_id = $1 AND o.manager_cleared_at IS NULL THEN 'manager' ELSE 'finance' END AS kind
     FROM offboardings o JOIN users u ON u.id = o.user_id
     WHERE o.status = 'in_progress' AND u.id <> $1
       AND ((u.manager_id = $1 AND o.manager_cleared_at IS NULL) OR ($2 AND o.finance_cleared_at IS NULL))
     ORDER BY o.last_working_day`,
    [user.id, Boolean(row?.isFinance)],
  );
  res.json({ tasks: rows });
});

offboardingRouter.post("/:userId/clear", async (req, res) => {
  const { kind } = parse(clearanceSchema, req.body);
  if (kind === "hr") throw forbidden();
  await tickClearance(me(req), req.params.userId, kind);
  res.json({ ok: true });
});
