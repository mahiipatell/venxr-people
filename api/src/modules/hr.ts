// HR admin tools: employees, CSV import, login codes, balances, leave rules,
// missed check-out corrections, company-wide export and the audit log.
// Every change here is written to the audit log.
import { Router } from "express";
import multer from "multer";
import {
  WFH_PER_MONTH,
  WH_WFH_PER_MONTH,
  autoOpeningBalance,
  balanceAdjustSchema,
  correctionDecisionSchema,
  employeeCreateSchema,
  employeeUpdateSchema,
  eachDate,
  firstOfMonth,
  istDateTime,
  leaveSettingsSchema,
  leaveTypeCreateSchema,
  leaveTypeUpdateSchema,
  leaveYearOf,
  shortDate,
} from "@venxr/shared";
import { one, pool, query, tx } from "../db/pool";
import { badRequest, conflict, forbidden, notFound } from "../lib/errors";
import { todayIST } from "../lib/clock";
import { parse } from "../lib/validate";
import { audit } from "../lib/audit";
import { notify } from "../lib/notify";
import { wouldCreateLoop } from "../lib/hierarchy";
import { allowedDomainsText, isAllowedEmail } from "../lib/domains";
import { signFileLink } from "../lib/tokens";
import { me } from "../middleware/auth";
import { balanceFor, leaveSettings, leaveTypes } from "../services/leave";
import { CSV_TEMPLATE, importEmployees, setOpeningBalance } from "../services/importEmployees";
import { sendInvite } from "../lib/mailer";
import { createLoginCode } from "./auth";
import { csvExport } from "./team";
import { loadProfile } from "./people";

export const hrRouter = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

hrRouter.get("/employees", async (req, res) => {
  const str = (v: unknown, max = 100) => (typeof v === "string" ? v.trim().slice(0, max) : "");
  const q = str(req.query.q);
  const tab = req.query.status === "offboarded" ? "offboarded" : req.query.status === "offboarding" ? "offboarding" : "active";
  const department = str(req.query.department);
  const role = str(req.query.role); // employee | manager | hr | superadmin
  const onboarding = str(req.query.onboarding);
  const managerId = str(req.query.managerId, 40);
  const noManager = req.query.noManager === "1";
  const cursor = str(req.query.cursor, 200);
  const [cursorName, cursorId] = cursor ? cursor.split("|") : ["", ""];
  const rows = await query(
    `SELECT u.id, u.name, u.email, u.employee_code AS "employeeCode", u.designation, u.department, u.role,
            u.joining_date AS "joiningDate", u.onboarding_status AS "onboardingStatus", u.photo_file_id AS "photoId",
            m.name AS "managerName", u.manager_id IS NULL AS "noManager", u.last_working_day AS "lastWorkingDay",
            (u.is_manager OR EXISTS (SELECT 1 FROM users r WHERE r.manager_id = u.id AND r.status = 'active')) AS "isManager",
            o.last_working_day AS "offboardingOn"
     FROM users u LEFT JOIN users m ON m.id = u.manager_id
     LEFT JOIN offboardings o ON o.user_id = u.id AND o.status = 'in_progress'
     WHERE ($1 = 'offboarded' AND u.status = 'offboarded'
            OR $1 = 'active' AND u.status = 'active'
            OR $1 = 'offboarding' AND u.status = 'active' AND o.user_id IS NOT NULL)
       AND ($2 = '' OR u.name ILIKE '%' || $2 || '%' OR u.email ILIKE '%' || $2 || '%'
            OR u.department ILIKE '%' || $2 || '%' OR u.employee_code ILIKE '%' || $2 || '%')
       AND ($3 = '' OR (lower(u.name), u.id::text) > (lower($3), $4))
       AND ($5 = '' OR u.department = $5)
       AND ($6 = '' OR ($6 = 'manager' AND (u.is_manager OR EXISTS (SELECT 1 FROM users r WHERE r.manager_id = u.id AND r.status = 'active')))
            OR u.role = $6)
       AND ($7 = '' OR u.onboarding_status = $7)
       AND (NOT $8 OR (u.manager_id IS NULL AND u.role = 'employee'))
       AND ($9 = '' OR u.manager_id::text = $9)
     ORDER BY lower(u.name), u.id::text LIMIT 51`,
    [tab, q, cursorName, cursorId, department, role, onboarding, noManager, managerId],
  );
  const counts = await one(
    `SELECT count(*) FILTER (WHERE onboarding_status = 'invited')::int AS invited,
            count(*) FILTER (WHERE onboarding_status = 'in_progress')::int AS "inProgress",
            count(*) FILTER (WHERE onboarding_status = 'complete')::int AS complete,
            count(*)::int AS total
     FROM users WHERE status = 'active'`,
  );
  const departments = await query<{ department: string }>(
    "SELECT DISTINCT department FROM users WHERE status = 'active' AND department <> '' ORDER BY department",
  );
  const page = rows.slice(0, 50).map(({ photoId, ...r }) => ({ ...r, photoUrl: photoId ? signFileLink(photoId) : null }));
  const last = page[page.length - 1];
  res.json({
    employees: page,
    counts,
    departments: departments.map((d) => d.department),
    nextCursor: rows.length > 50 && last ? `${last.name}|${last.id}` : null,
  });
});

/** People HR can pick as a manager in the Add employee form. */
hrRouter.get("/managers", async (_req, res) => {
  res.json({
    people: await query(
      `SELECT id, name, email, designation, department FROM users WHERE status = 'active' ORDER BY name LIMIT 2000`,
    ),
  });
});

hrRouter.get("/employees/template.csv", (_req, res) => {
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", 'attachment; filename="venxr-employees-template.csv"');
  res.send(CSV_TEMPLATE);
});

hrRouter.get("/employees/:id", async (req, res) => {
  const profile = await loadProfile(req.params.id);
  if (!profile) throw notFound();
  const balance = await balanceFor({ id: profile.id, joiningDate: profile.joiningDate, probationEndDate: profile.probationEndDate });
  const adjustments = await query(
    `SELECT a.delta, a.reason, a.created_at AS "createdAt", u.name AS "byName" FROM leave_adjustments a
     JOIN users u ON u.id = a.created_by WHERE a.user_id = $1 ORDER BY a.created_at DESC LIMIT 20`,
    [profile.id],
  );
  res.json({ ...profile, balance, adjustments });
});

/** What a new person gets: leave worked out from the joining date, WFH days by gender. */
hrRouter.get("/leave-preview", async (req, res) => {
  const joiningDate = String(req.query.joiningDate ?? "");
  const probation = String(req.query.probationEndDate ?? "");
  const gender = String(req.query.gender ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(joiningDate)) throw badRequest("JOINING_DATE", "Pick a joining date.");
  const settings = await leaveSettings();
  const auto = autoOpeningBalance({
    intern: req.query.employmentType === "intern",
    joiningDate,
    probationEndDate: /^\d{4}-\d{2}-\d{2}$/.test(probation) ? probation : null,
    today: todayIST(),
    settings,
  });
  res.json({
    leave: auto.balance,
    credited: auto.credited,
    carriedOver: auto.carriedOver,
    months: auto.months,
    perYear: req.query.employmentType === "intern" ? settings.probationCredit * 12 : settings.monthlyCredit * 12,
    wfhPerMonth: WFH_PER_MONTH,
    womensHealthPerMonth: gender === "female" ? WH_WFH_PER_MONTH : 0,
  });
});

hrRouter.post("/employees", async (req, res) => {
  const actor = me(req);
  const input = parse(employeeCreateSchema, req.body);
  if (input.role !== "employee" && actor.role !== "superadmin") throw forbidden("Only a super-admin can add HR admins.");
  if (!isAllowedEmail(input.email)) throw badRequest("EMAIL_DOMAIN", `Use an email ending ${allowedDomainsText()}.`);
  if (input.leaveBalanceToday !== undefined) {
    const auto = autoOpeningBalance({ joiningDate: input.joiningDate, probationEndDate: input.probationEndDate || null, today: todayIST(), intern: input.employmentType === "intern", settings: await leaveSettings() }).balance;
    if (input.leaveBalanceToday > auto) {
      throw badRequest("BALANCE_TOO_HIGH", `The app works out ${auto} days from the joining date. A manual balance can't be more than that.`, {
        fields: { leaveBalanceToday: `Can't be more than ${auto} days.` },
      });
    }
  }
  const created = await tx(async (client) => {
    const exists = await one("SELECT 1 FROM users WHERE email = $1", [input.email], client);
    if (exists) throw conflict("EMAIL_TAKEN", "Someone with this email already exists.");
    if (input.employeeCode) {
      const codeTaken = await one("SELECT 1 FROM users WHERE lower(employee_code) = lower($1)", [input.employeeCode], client);
      if (codeTaken) throw conflict("EMPLOYEE_CODE_TAKEN", `Employee ID ${input.employeeCode} is already used.`, { fields: { employeeCode: `${input.employeeCode} is already used by someone else.` } });
    }
    let managerId: string | null = null;
    if (input.managerEmail) {
      const m = await one<{ id: string }>("SELECT id FROM users WHERE email = $1 AND status = 'active'", [input.managerEmail], client);
      if (!m) throw badRequest("NO_MANAGER", `No one with the email ${input.managerEmail} is in the app.`);
      managerId = m.id;
    }
    const row = await one<{ id: string }>(
      `INSERT INTO users (name, email, designation, department, manager_id, joining_date, employment_type, role,
                          probation_end_date, gender, is_finance, is_manager, employee_code)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12,
               coalesce(nullif($13, ''), 'VNX-' || lpad(nextval('employee_code_seq')::text, 4, '0'))) RETURNING id`,
      [input.name, input.email, input.designation, input.department, managerId, input.joiningDate, input.employmentType,
        input.role, input.probationEndDate || null, input.gender || null, input.isFinance, input.isManager, input.employeeCode ?? ""],
      client,
    );
    await audit(actor.id, "create", "user", row!.id, null, input, client);
    return row!;
  });
  if (input.leaveBalanceToday !== undefined) await setOpeningBalance(created.id, input.leaveBalanceToday, actor.id);
  let invited = false;
  try {
    await sendInvite(input.email, input.name, "invite");
    await pool.query("UPDATE users SET invited_at = now() WHERE id = $1", [created.id]);
    invited = true;
  } catch (err) {
    console.error("Invite email failed:", (err as Error).message);
  }
  res.status(201).json({ ...(await loadProfile(created.id)), invited });
});

hrRouter.patch("/employees/:id", async (req, res) => {
  const actor = me(req);
  const input = parse(employeeUpdateSchema, req.body);
  const before = await loadProfile(req.params.id);
  if (!before) throw notFound();
  if (input.role && input.role !== before.role && actor.role !== "superadmin") throw forbidden("Only a super-admin can change roles.");
  if (before.role === "superadmin" && actor.role !== "superadmin") throw forbidden("Only a super-admin can edit a super-admin.");
  if (input.email && input.email !== before.email) {
    if (!isAllowedEmail(input.email)) throw badRequest("EMAIL_DOMAIN", `Use an email ending ${allowedDomainsText()}.`);
    // Changing an admin's email would let the editor take over that admin's login.
    if (before.role !== "employee" && actor.role !== "superadmin") throw forbidden("Only a super-admin can change an admin's email.");
  }

  await tx(async (client) => {
    let managerId: string | null | undefined = undefined;
    if (input.managerEmail !== undefined) {
      if (input.managerEmail === "") managerId = null;
      else {
        const m = await one<{ id: string }>("SELECT id FROM users WHERE email = $1 AND status = 'active'", [input.managerEmail], client);
        if (!m) throw badRequest("NO_MANAGER", `No one with the email ${input.managerEmail} is in the app.`);
        if (await wouldCreateLoop(before.id, m.id, client)) {
          throw badRequest("LOOP", "That would create a reporting loop: this person already manages their new manager.");
        }
        managerId = m.id;
      }
    }
    if (input.email && input.email !== before.email) {
      const taken = await one("SELECT 1 FROM users WHERE email = $1", [input.email], client);
      if (taken) throw conflict("EMAIL_TAKEN", "Someone with this email already exists.");
    }
    if (input.employeeCode && input.employeeCode.toLowerCase() !== String(before.employeeCode).toLowerCase()) {
      const codeTaken = await one("SELECT 1 FROM users WHERE lower(employee_code) = lower($1) AND id <> $2", [input.employeeCode, before.id], client);
      if (codeTaken) throw conflict("EMPLOYEE_CODE_TAKEN", `Employee ID ${input.employeeCode} is already used.`, { fields: { employeeCode: `${input.employeeCode} is already used by someone else.` } });
    }
    await client.query(
      `UPDATE users SET
         name = coalesce($2, name), email = coalesce($3, email), designation = coalesce($4, designation),
         department = coalesce($5, department), manager_id = CASE WHEN $6 THEN $7::uuid ELSE manager_id END,
         joining_date = coalesce($8, joining_date), employment_type = coalesce($9, employment_type),
         role = coalesce($10, role),
         probation_end_date = CASE WHEN $11::text IS NULL THEN probation_end_date ELSE nullif($11, '')::date END,
         gender = CASE WHEN $12::text IS NULL THEN gender ELSE nullif($12, '') END,
         is_finance = coalesce($13, is_finance), status = coalesce($14, status),
         last_working_day = CASE WHEN $14 = 'offboarded' THEN coalesce(last_working_day, $15::date) WHEN $14 = 'active' THEN NULL ELSE last_working_day END,
         is_manager = coalesce($16, is_manager), employee_code = coalesce(nullif($17, ''), employee_code),
         updated_at = now()
       WHERE id = $1`,
      [before.id, input.name ?? null, input.email ?? null, input.designation ?? null, input.department ?? null,
        managerId !== undefined, managerId ?? null, input.joiningDate ?? null, input.employmentType ?? null,
        input.role ?? null, input.probationEndDate ?? null, input.gender ?? null, input.isFinance ?? null,
        input.status ?? null, todayIST(), input.isManager ?? null, input.employeeCode ?? null],
    );
    if (input.status === "offboarded") {
      // Sign them out everywhere and cancel what's still pending.
      await client.query("UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL", [before.id]);
      await client.query("UPDATE leave_requests SET status = 'cancelled' WHERE user_id = $1 AND status = 'pending'", [before.id]);
      await client.query("UPDATE day_requests SET status = 'cancelled' WHERE user_id = $1 AND status = 'pending'", [before.id]);
    }
    await audit(actor.id, "update", "user", before.id, before, input, client);
  });
  res.json(await loadProfile(before.id));
});

hrRouter.post("/employees/import", upload.single("file"), async (req, res) => {
  const actor = me(req);
  const csv = req.file?.buffer ?? (typeof req.body?.csv === "string" ? req.body.csv : null);
  if (!csv || csv.length === 0) throw badRequest("NO_FILE", "Choose a CSV file to import.");
  const dryRun = req.query.dryRun === "1" || req.body?.dryRun === "true" || req.body?.dryRun === true;
  res.json(await importEmployees(csv, actor, { dryRun }));
});

/** For when the code email lands in Junk: HR reads a code out to the person. */
hrRouter.post("/employees/:id/login-code", async (req, res) => {
  const actor = me(req);
  const user = await one<{ email: string; status: string; role: string }>("SELECT email, status, role FROM users WHERE id = $1", [req.params.id]);
  if (!user) throw notFound();
  if (user.status !== "active") throw badRequest("INACTIVE", "This person is offboarded.");
  // A login code is a way into that account. HR admins can produce one for employees only;
  // codes for HR admins and super-admins come from a super-admin.
  if (user.role !== "employee" && actor.role !== "superadmin") {
    throw forbidden("Only a super-admin can show a login code for an HR admin or super-admin.");
  }
  if (req.params.id === actor.id) throw forbidden("Ask another admin for a login code.");
  const code = await createLoginCode(user.email);
  await audit(actor.id, "login_code", "user", req.params.id, null, null);
  res.json({ code, expiresInMinutes: 10 });
});

hrRouter.post("/employees/:id/balance-adjust", async (req, res) => {
  const actor = me(req);
  const input = parse(balanceAdjustSchema, req.body);
  const user = await one<{ id: string; joiningDate: string; probationEndDate: string | null }>(
    `SELECT id, joining_date AS "joiningDate", probation_end_date AS "probationEndDate" FROM users WHERE id = $1`,
    [req.params.id],
  );
  if (!user) throw notFound();
  const settings = await leaveSettings();
  const year = leaveYearOf(todayIST(), settings.yearStartMonth);
  await tx(async (client) => {
    await client.query(
      "INSERT INTO leave_adjustments (user_id, leave_year, delta, reason, created_by) VALUES ($1, $2, $3, $4, $5)",
      [user.id, year, input.delta, input.reason, actor.id],
    );
    await audit(actor.id, "balance_adjust", "user", user.id, null, input, client);
    await notify(user.id, "HR updated your leave balance", `${input.delta > 0 ? "+" : ""}${input.delta} days: ${input.reason}`, "/requests", client);
  });
  res.json(await balanceFor(user));
});

hrRouter.get("/leave-types", async (_req, res) => {
  res.json({ types: await leaveTypes(pool, false), settings: await leaveSettings() });
});

hrRouter.post("/leave-types", async (req, res) => {
  const actor = me(req);
  const input = parse(leaveTypeCreateSchema, req.body);
  const base = input.name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 30) || "leave";
  const created = await tx(async (client) => {
    const clash = await one("SELECT 1 FROM leave_types WHERE lower(name) = lower($1) AND deleted_at IS NULL", [input.name], client);
    if (clash) throw conflict("NAME_TAKEN", `There's already a leave type called ${input.name}.`, { fields: { name: "This name is already used." } });
    let code = base;
    for (let n = 2; await one("SELECT 1 FROM leave_types WHERE code = $1", [code], client); n++) code = `${base}_${n}`;
    const row = await one<{ id: string }>(
      `INSERT INTO leave_types (code, name, notice_days, max_days, half_day_allowed, document_after_days, backdate_days, sort_order,
                                quota_days, frequency, employment_types, genders, after_probation, active)
       VALUES ($1, $2, $3, $4, $5, $6, 0, (SELECT coalesce(max(sort_order), 0) + 1 FROM leave_types), $7, $8, $9, $10, $11, true)
       RETURNING id`,
      [code, input.name, input.noticeDays, input.maxDays, input.halfDayAllowed, input.documentAfterDays,
        input.quotaDays, input.frequency, input.employmentTypes, input.genders && input.genders.length ? input.genders : null, input.afterProbation],
      client,
    );
    await audit(actor.id, "create", "leave_type", row!.id, null, input, client);
    return row!.id;
  });
  res.status(201).json((await leaveTypes(pool, false)).find((t) => t.id === created));
});

hrRouter.patch("/leave-types/:id", async (req, res) => {
  const actor = me(req);
  const input = parse(leaveTypeUpdateSchema, req.body);
  const before = (await leaveTypes(pool, false)).find((t) => t.id === req.params.id);
  if (!before) throw notFound();
  const quotaDays = input.quotaDays !== undefined ? input.quotaDays : before.quotaDays;
  const frequency = input.frequency !== undefined ? input.frequency : before.frequency;
  if ((quotaDays === null) !== (frequency === null)) throw badRequest("FREQUENCY", "Give both the number of days and how often.");
  if (input.active === false) await assertNotLastType(before.id);
  await pool.query(
    `UPDATE leave_types SET notice_days = coalesce($2, notice_days),
       max_days = CASE WHEN $3 THEN $4::int ELSE max_days END, half_day_allowed = coalesce($5, half_day_allowed),
       document_after_days = CASE WHEN $6 THEN $7::int ELSE document_after_days END,
       backdate_days = coalesce($8, backdate_days), active = coalesce($9, active),
       name = coalesce($10, name), quota_days = $11, frequency = $12,
       employment_types = coalesce($13, employment_types),
       genders = CASE WHEN $14 THEN $15::text[] ELSE genders END,
       after_probation = coalesce($16, after_probation)
     WHERE id = $1`,
    [before.id, input.noticeDays ?? null, input.maxDays !== undefined, input.maxDays ?? null, input.halfDayAllowed ?? null,
      input.documentAfterDays !== undefined, input.documentAfterDays ?? null, input.backdateDays ?? null, input.active ?? null,
      input.name ?? null, quotaDays, frequency, input.employmentTypes ?? null,
      input.genders !== undefined, input.genders && input.genders.length ? input.genders : null, input.afterProbation ?? null],
  );
  await audit(actor.id, "update", "leave_type", before.id, before, input);
  res.json((await leaveTypes(pool, false)).find((t) => t.id === before.id));
});

/** People always need at least one leave type to apply for. */
async function assertNotLastType(id: string) {
  const others = await one<{ n: number }>("SELECT count(*)::int AS n FROM leave_types WHERE active AND deleted_at IS NULL AND id <> $1", [id]);
  if (!others?.n) throw badRequest("LAST_TYPE", "Keep at least one leave type, or add another one first.");
}

/** Delete a leave type. One with past requests is hidden (history keeps its name); an unused one is removed. */
hrRouter.delete("/leave-types/:id", async (req, res) => {
  const actor = me(req);
  const before = (await leaveTypes(pool, false)).find((t) => t.id === req.params.id);
  if (!before) throw notFound("That leave type doesn't exist.");
  await assertNotLastType(before.id);
  const used = await one("SELECT 1 FROM leave_requests WHERE leave_type_id = $1 LIMIT 1", [before.id]);
  const pending = await one<{ n: number }>("SELECT count(*)::int AS n FROM leave_requests WHERE leave_type_id = $1 AND status = 'pending'", [before.id]);
  if (pending?.n) throw conflict("HAS_PENDING", `${pending.n} ${before.name} ${pending.n === 1 ? "request is" : "requests are"} still waiting for approval. Decide ${pending.n === 1 ? "it" : "them"} first.`);
  if (used) await pool.query("UPDATE leave_types SET active = false, deleted_at = now() WHERE id = $1", [before.id]);
  else await pool.query("DELETE FROM leave_types WHERE id = $1", [before.id]);
  await audit(actor.id, "delete", "leave_type", before.id, before, { kept: Boolean(used) });
  res.json({ ok: true, removed: !used });
});

hrRouter.patch("/leave-settings", async (req, res) => {
  const actor = me(req);
  const input = parse(leaveSettingsSchema, req.body);
  const before = await leaveSettings();
  await pool.query(
    `UPDATE leave_settings SET monthly_credit = coalesce($1, monthly_credit), probation_credit = coalesce($2, probation_credit),
       carry_over_max = coalesce($3, carry_over_max), updated_at = now() WHERE id = 1`,
    [input.monthlyCredit ?? null, input.probationCredit ?? null, input.carryOverMax ?? null],
  );
  await audit(actor.id, "update", "leave_settings", "1", before, input);
  res.json(await leaveSettings());
});

hrRouter.get("/corrections", async (req, res) => {
  const status = req.query.status === "done" ? "done" : "pending";
  const rows = await query(
    `SELECT c.id, c.status, c.reason, c.requested_out_at AS "requestedOutAt", c.final_out_at AS "finalOutAt",
            c.comment, c.created_at AS "createdAt", s.work_date AS "workDate", s.in_at AS "inAt", s.mode,
            u.id AS "userId", u.name AS "userName", d.name AS "decidedByName"
     FROM checkout_corrections c JOIN attendance_sessions s ON s.id = c.session_id JOIN users u ON u.id = c.user_id
     LEFT JOIN users d ON d.id = c.decided_by
     WHERE ($1 = 'pending' AND c.status = 'pending') OR ($1 = 'done' AND c.status <> 'pending')
     ORDER BY c.created_at ${status === "pending" ? "ASC" : "DESC"} LIMIT 200`,
    [status],
  );
  res.json({ corrections: rows });
});

hrRouter.post("/corrections/:id/decide", async (req, res) => {
  const actor = me(req);
  const input = parse(correctionDecisionSchema, req.body);
  await tx(async (client) => {
    const c = await one<{ id: string; sessionId: string; userId: string; requestedOutAt: Date; workDate: string; inAt: Date; status: string }>(
      `SELECT c.id, c.session_id AS "sessionId", c.user_id AS "userId", c.requested_out_at AS "requestedOutAt",
              s.work_date AS "workDate", s.in_at AS "inAt", c.status
       FROM checkout_corrections c JOIN attendance_sessions s ON s.id = c.session_id WHERE c.id = $1 FOR UPDATE OF c`,
      [req.params.id],
      client,
    );
    if (!c) throw notFound();
    if (c.status !== "pending") throw conflict("ALREADY_DECIDED", "This correction was already decided.");
    if (c.userId === actor.id && actor.role !== "superadmin") throw forbidden("Another HR admin needs to review your own correction.");
    if (input.approve) {
      let out = input.outTime ? istDateTime(c.workDate, input.outTime) : c.requestedOutAt;
      if (out <= c.inAt) out = new Date(out.getTime() + 86_400_000);
      await client.query(
        `UPDATE attendance_pauses SET ended_at = $2, minutes = GREATEST(0, floor(extract(epoch FROM ($2 - started_at)) / 60))::int
           WHERE session_id = $1 AND ended_at IS NULL AND started_at < $2`,
        [c.sessionId, out],
      );
      await client.query(
        `UPDATE attendance_sessions SET out_at = $2, status = 'corrected', paused_at = NULL,
           paused_minutes = (SELECT COALESCE(sum(minutes), 0) FROM attendance_pauses WHERE session_id = $1),
           minutes = GREATEST(0, floor(extract(epoch FROM ($2 - in_at)) / 60)::int
             - (SELECT COALESCE(sum(minutes), 0) FROM attendance_pauses WHERE session_id = $1)) WHERE id = $1`,
        [c.sessionId, out],
      );
      await client.query(
        "UPDATE checkout_corrections SET status = 'approved', final_out_at = $2, decided_by = $3, decided_at = now(), comment = $4 WHERE id = $1",
        [c.id, out, actor.id, input.comment],
      );
    } else {
      await client.query(
        "UPDATE checkout_corrections SET status = 'rejected', decided_by = $2, decided_at = now(), comment = $3 WHERE id = $1",
        [c.id, actor.id, input.comment],
      );
    }
    await audit(actor.id, input.approve ? "approve" : "reject", "checkout_correction", c.id, null, input, client);
    await notify(
      c.userId,
      input.approve ? "HR corrected your check-out" : "HR couldn't accept your check-out time",
      `${shortDate(c.workDate)}${input.comment ? `: "${input.comment}"` : ""}`,
      "/",
      client,
    );
  });
  res.json({ ok: true });
});

/** Company-wide attendance CSV for payroll. */
hrRouter.get("/attendance.csv", async (req, res) => {
  const isDate = (s: unknown): s is string => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s);
  const from = isDate(req.query.from) ? req.query.from : firstOfMonth(todayIST());
  const to = isDate(req.query.to) ? req.query.to : todayIST();
  if (to < from) throw badRequest("BAD_RANGE", "The end date can't be before the start date.");
  if (eachDate(from, to).length > 93) throw badRequest("RANGE_TOO_LONG", "Export up to 3 months at a time.");
  await csvExport(res, from, to, null);
});

hrRouter.get("/holidays", async (_req, res) => {
  res.json({ holidays: await query("SELECT date, name FROM holidays ORDER BY date") });
});

hrRouter.post("/holidays", async (req, res) => {
  const actor = me(req);
  const date = String(req.body?.date ?? "");
  const name = String(req.body?.name ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || name.length < 2) throw badRequest("INVALID_INPUT", "Add a date and a name.");
  await pool.query("INSERT INTO holidays (date, name) VALUES ($1, $2) ON CONFLICT (date) DO UPDATE SET name = EXCLUDED.name", [date, name]);
  await audit(actor.id, "upsert", "holiday", date, null, { date, name });
  res.status(201).json({ ok: true });
});

hrRouter.delete("/holidays/:date", async (req, res) => {
  const actor = me(req);
  await pool.query("DELETE FROM holidays WHERE date = $1", [req.params.date]);
  await audit(actor.id, "delete", "holiday", req.params.date, null, null);
  res.json({ ok: true });
});

hrRouter.get("/audit", async (req, res) => {
  const before = Number(req.query.before) || null;
  const rows = await query(
    `SELECT a.id, a.action, a.entity, a.entity_id AS "entityId", a.after, a.created_at AS "createdAt", u.name AS "actorName"
     FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id
     WHERE $1::bigint IS NULL OR a.id < $1 ORDER BY a.id DESC LIMIT 50`,
    [before],
  );
  res.json({ entries: rows, next: rows.length === 50 ? rows[rows.length - 1].id : null });
});
