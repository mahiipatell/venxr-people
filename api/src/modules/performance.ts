// M9 goals / KRAs and M8 appraisals (design: E12, M07, M09, H14; PRD FR-8.x, FR-9.x).
//
// Goals: the employee or their manager adds goals with a weight; the manager agrees them once
// the weights add to 100. Progress is updated with a note.
// Appraisal: HR creates a cycle (period, who's in, scale 1-5, due dates) and opens it. Each
// participant rates every agreed goal (Send stays disabled until all are rated), then their
// manager rates each goal next to the self-rating; overall = weighted average, one decimal.
// The manager's manager can agree or send the rating back with a note only the lead sees.
// HR closes the cycle only when everyone is rated. Each person sees only their own appraisal;
// managers see their reports'.
import { Router } from "express";
import { z } from "zod";
import { one, pool, query, tx } from "../db/pool";
import { badRequest, conflict, forbidden, notFound } from "../lib/errors";
import { now, todayIST } from "../lib/clock";
import { parse } from "../lib/validate";
import { notify } from "../lib/notify";
import { audit } from "../lib/audit";
import { isHR, me, type AuthUser } from "../middleware/auth";
import { isAbove } from "../lib/routing";

export const performanceRouter = Router();

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use the date format YYYY-MM-DD");
const goalSchema = z.object({
  ownerId: z.string().uuid().optional(),
  title: z.string().trim().min(3, "Add a goal of at least 3 characters").max(160),
  description: z.string().trim().max(1000).default(""),
  weight: z.number().int().min(1, "Weight is at least 1%").max(100),
});
const goalPatchSchema = z.object({
  title: z.string().trim().min(3).max(160).optional(),
  description: z.string().trim().max(1000).optional(),
  weight: z.number().int().min(1).max(100).optional(),
});
const progressSchema = z.object({ progress: z.number().int().min(0).max(100), note: z.string().trim().max(500).default("") });
const scoreList = z.array(z.object({ goalId: z.string().uuid(), score: z.number().int().min(1).max(5) })).min(1);
const selfSchema = z.object({ ratings: scoreList, win: z.string().trim().max(1000).default("") });
const rateSchema = z.object({ ratings: scoreList, note: z.string().trim().max(1000).default("") });
const skipSchema = z.object({ action: z.enum(["agree", "send_back"]), note: z.string().trim().max(1000).default("") });
const cycleSchema = z
  .object({
    name: z.string().trim().min(2).max(60),
    periodStart: isoDate,
    periodEnd: isoDate,
    joinedBefore: isoDate,
    selfDue: isoDate,
    managerDue: isoDate,
    closeDue: isoDate,
  })
  .refine((v) => v.periodEnd >= v.periodStart, { message: "The period ends before it starts", path: ["periodEnd"] })
  .refine((v) => v.managerDue >= v.selfDue && v.closeDue >= v.managerDue, { message: "Due dates go self-review, then manager rating, then close", path: ["closeDue"] });

/** Can `viewer` see and manage `ownerId`'s goals? The owner, anyone above them, or HR. */
async function canSeeGoalsOf(viewer: AuthUser, ownerId: string) {
  return viewer.id === ownerId || isHR(viewer) || (await isAbove(viewer.id, ownerId));
}
async function directManagerOf(userId: string) {
  return (await one<{ m: string | null }>("SELECT manager_id AS m FROM users WHERE id = $1", [userId]))?.m ?? null;
}

const GOAL_COLS = `g.id, g.owner_id AS "ownerId", g.title, g.description, g.weight, g.progress, g.status,
  g.agreed_at AS "agreedAt", g.updated_at AS "updatedAt", ab.name AS "agreedByName"`;

async function goalsOf(ownerId: string) {
  const goals = await query<any>(
    `SELECT ${GOAL_COLS}, (SELECT max(at) FROM goal_updates WHERE goal_id = g.id) AS "lastUpdate"
     FROM goals g LEFT JOIN users ab ON ab.id = g.agreed_by WHERE g.owner_id = $1 ORDER BY g.created_at, g.weight DESC, g.title`,
    [ownerId],
  );
  const total = goals.reduce((s, g) => s + g.weight, 0);
  return { goals, totalWeight: total, allAgreed: goals.length > 0 && goals.every((g) => g.status === "agreed") };
}

// ---- Goals -------------------------------------------------------------------------------

performanceRouter.get("/goals/mine", async (req, res) => {
  const user = me(req);
  const [g, appraisal, manager] = await Promise.all([
    goalsOf(user.id),
    one(
      `SELECT a.id, a.status, c.name AS "cycleName", c.self_due AS "selfDue", c.manager_due AS "managerDue", c.status AS "cycleStatus",
              c.period_start AS "periodStart", c.period_end AS "periodEnd"
       FROM appraisals a JOIN appraisal_cycles c ON c.id = a.cycle_id
       WHERE a.employee_id = $1 AND c.status IN ('open', 'closed') ORDER BY c.opened_at DESC LIMIT 1`,
      [user.id],
    ),
    one<{ name: string }>("SELECT m.name FROM users u JOIN users m ON m.id = u.manager_id WHERE u.id = $1", [user.id]),
  ]);
  res.json({ ...g, appraisal, managerName: manager?.name ?? null });
});

performanceRouter.get("/goals/of/:userId", async (req, res) => {
  const user = me(req);
  const ownerId = String(req.params.userId);
  if (!(await canSeeGoalsOf(user, ownerId))) throw forbidden("You can see goals for yourself and the people below you.");
  const person = await one<{ name: string; designation: string }>("SELECT name, designation FROM users WHERE id = $1", [ownerId]);
  if (!person) throw notFound();
  res.json({ person, ...(await goalsOf(ownerId)), isDirectManager: (await directManagerOf(ownerId)) === user.id });
});

performanceRouter.post("/goals", async (req, res) => {
  const user = me(req);
  const input = parse(goalSchema, req.body);
  const ownerId = input.ownerId ?? user.id;
  if (ownerId !== user.id && (await directManagerOf(ownerId)) !== user.id && !isHR(user)) {
    throw forbidden("Only the person or their manager can add goals.");
  }
  const { totalWeight } = await goalsOf(ownerId);
  if (totalWeight + input.weight > 100) {
    throw badRequest("WEIGHT_OVER", `Weights add up to ${totalWeight + input.weight}%. Keep the total at 100%; ${100 - totalWeight}% is left.`, {
      fields: { weight: `${Math.max(0, 100 - totalWeight)}% left` },
    });
  }
  const row = await one<{ id: string }>(
    `INSERT INTO goals (owner_id, title, description, weight, created_by) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [ownerId, input.title, input.description, input.weight, user.id],
  );
  if (ownerId !== user.id) await notify(ownerId, `${user.name} added a goal for you`, input.title, "/goals");
  res.status(201).json({ id: row!.id });
});

async function loadGoalFor(user: AuthUser, id: string) {
  const g = await one<{ id: string; ownerId: string; status: string; title: string; weight: number }>(
    'SELECT id, owner_id AS "ownerId", status, title, weight FROM goals WHERE id = $1',
    [id],
  );
  if (!g) throw notFound("That goal doesn't exist.");
  const isOwner = g.ownerId === user.id;
  const isManager = (await directManagerOf(g.ownerId)) === user.id;
  if (!isOwner && !isManager && !isHR(user)) throw forbidden("Only the person or their manager can change this goal.");
  return { g, isOwner, isManager };
}

async function lockedByAppraisal(goalId: string) {
  return one(
    `SELECT 1 FROM ratings r JOIN appraisals a ON a.id = r.appraisal_id JOIN appraisal_cycles c ON c.id = a.cycle_id
     WHERE r.goal_id = $1 AND c.status = 'open' LIMIT 1`,
    [goalId],
  );
}

performanceRouter.patch("/goals/:id", async (req, res) => {
  const user = me(req);
  const input = parse(goalPatchSchema, req.body);
  const { g, isManager } = await loadGoalFor(user, String(req.params.id));
  if (await lockedByAppraisal(g.id)) throw conflict("IN_REVIEW", "This goal is being rated in the open review, so it can't change now.");
  if (input.weight !== undefined) {
    const { totalWeight } = await goalsOf(g.ownerId);
    if (totalWeight - g.weight + input.weight > 100) throw badRequest("WEIGHT_OVER", `Weights would add up to ${totalWeight - g.weight + input.weight}%. Keep the total at 100%.`);
  }
  // A change by the employee needs agreeing again; the manager's own edit keeps it agreed.
  await pool.query(
    `UPDATE goals SET title = coalesce($2, title), description = coalesce($3, description), weight = coalesce($4, weight),
            status = CASE WHEN $5 THEN status ELSE 'draft' END, updated_at = now() WHERE id = $1`,
    [g.id, input.title ?? null, input.description ?? null, input.weight ?? null, isManager],
  );
  res.json({ ok: true });
});

performanceRouter.delete("/goals/:id", async (req, res) => {
  const user = me(req);
  const { g } = await loadGoalFor(user, String(req.params.id));
  if (await lockedByAppraisal(g.id)) throw conflict("IN_REVIEW", "This goal is being rated in the open review, so it can't be deleted now.");
  await pool.query("DELETE FROM goals WHERE id = $1", [g.id]);
  res.json({ ok: true });
});

performanceRouter.post("/goals/:id/progress", async (req, res) => {
  const user = me(req);
  const input = parse(progressSchema, req.body);
  const { g, isOwner } = await loadGoalFor(user, String(req.params.id));
  await tx(async (client) => {
    await client.query("UPDATE goals SET progress = $2, updated_at = now() WHERE id = $1", [g.id, input.progress]);
    await client.query("INSERT INTO goal_updates (goal_id, progress, note, by_id, at) VALUES ($1, $2, $3, $4, $5)", [g.id, input.progress, input.note, user.id, now()]);
  });
  if (!isOwner) await notify(g.ownerId, `${user.name} updated "${g.title}"`, `${input.progress}%${input.note ? `: ${input.note}` : ""}`, "/goals");
  res.json({ ok: true });
});

performanceRouter.get("/goals/:id/updates", async (req, res) => {
  const user = me(req);
  const g = await one<{ ownerId: string }>('SELECT owner_id AS "ownerId" FROM goals WHERE id = $1', [req.params.id]);
  if (!g) throw notFound();
  if (!(await canSeeGoalsOf(user, g.ownerId))) throw forbidden();
  res.json({
    updates: await query(
      `SELECT u.progress, u.note, u.at, b.name AS "byName" FROM goal_updates u LEFT JOIN users b ON b.id = u.by_id WHERE u.goal_id = $1 ORDER BY u.at DESC`,
      [req.params.id],
    ),
  });
});

/** The manager agrees the goals (FR-9.1): weights must add up to exactly 100%. */
performanceRouter.post("/goals/agree/:userId", async (req, res) => {
  const user = me(req);
  const ownerId = String(req.params.userId);
  if ((await directManagerOf(ownerId)) !== user.id && !isHR(user)) throw forbidden("Only their manager can agree goals.");
  const { goals, totalWeight } = await goalsOf(ownerId);
  if (goals.length === 0) throw badRequest("NO_GOALS", "Add at least one goal first.");
  if (totalWeight !== 100) throw badRequest("WEIGHT_NOT_100", `Weights add up to ${totalWeight}%. They need to make 100% to agree.`);
  await pool.query("UPDATE goals SET status = 'agreed', agreed_by = $2, agreed_at = now() WHERE owner_id = $1 AND status = 'draft'", [ownerId, user.id]);
  await notify(ownerId, `${user.name} agreed your goals`, `${goals.length} ${goals.length === 1 ? "goal" : "goals"}`, "/goals");
  res.json({ ok: true });
});

/** Managers: each direct report's goals at a glance. */
performanceRouter.get("/team", async (req, res) => {
  const user = me(req);
  const people = await query<any>(
    `SELECT u.id, u.name, u.designation,
            (SELECT count(*)::int FROM goals g WHERE g.owner_id = u.id) AS goals,
            (SELECT coalesce(sum(weight), 0)::int FROM goals g WHERE g.owner_id = u.id) AS "totalWeight",
            (SELECT count(*)::int FROM goals g WHERE g.owner_id = u.id AND g.status = 'draft') AS drafts,
            (SELECT coalesce(round(avg(progress)), 0)::int FROM goals g WHERE g.owner_id = u.id) AS progress,
            a.id AS "appraisalId", a.status AS "appraisalStatus", a.skip_status AS "skipStatus", a.overall
     FROM users u
     LEFT JOIN LATERAL (
       SELECT a.* FROM appraisals a JOIN appraisal_cycles c ON c.id = a.cycle_id WHERE a.employee_id = u.id AND c.status = 'open' LIMIT 1
     ) a ON true
     WHERE u.manager_id = $1 AND u.status = 'active' ORDER BY u.name`,
    [user.id],
  );
  res.json({ people });
});

// ---- Appraisal cycles (HR) ---------------------------------------------------------------

function requireHRUser(user: AuthUser) {
  if (!isHR(user)) throw forbidden("Only HR runs appraisal cycles.");
}

performanceRouter.get("/cycles", async (req, res) => {
  const user = me(req);
  requireHRUser(user);
  const cycles = await query<any>(
    `SELECT c.id, c.name, c.period_start AS "periodStart", c.period_end AS "periodEnd", c.scale_max AS "scaleMax",
            c.joined_before AS "joinedBefore", c.self_due AS "selfDue", c.manager_due AS "managerDue", c.close_due AS "closeDue",
            c.status, c.opened_at AS "openedAt", c.closed_at AS "closedAt",
            (SELECT count(*)::int FROM appraisals a WHERE a.cycle_id = c.id) AS participants,
            (SELECT count(*)::int FROM appraisals a WHERE a.cycle_id = c.id AND a.status = 'done' AND a.skip_status IS DISTINCT FROM 'sent_back') AS rated,
            (SELECT count(*)::int FROM appraisals a WHERE a.cycle_id = c.id AND a.status = 'self') AS "selfPending"
     FROM appraisal_cycles c ORDER BY c.created_at DESC`,
  );
  const byDept = await query(
    `SELECT a.cycle_id AS "cycleId", u.department, count(*)::int AS total,
            count(*) FILTER (WHERE a.status = 'done' AND a.skip_status IS DISTINCT FROM 'sent_back')::int AS rated
     FROM appraisals a JOIN users u ON u.id = a.employee_id GROUP BY a.cycle_id, u.department ORDER BY u.department`,
  );
  const eligible = await one<{ n: number }>(
    "SELECT count(*)::int AS n FROM users WHERE status = 'active' AND manager_id IS NOT NULL AND joining_date < $1",
    [String(req.query.joinedBefore ?? todayIST())],
  );
  res.json({ cycles: cycles.map((c) => ({ ...c, byDepartment: byDept.filter((d: any) => d.cycleId === c.id) })), eligible: eligible?.n ?? 0 });
});

performanceRouter.post("/cycles", async (req, res) => {
  const user = me(req);
  requireHRUser(user);
  const input = parse(cycleSchema, req.body);
  const row = await one<{ id: string }>(
    `INSERT INTO appraisal_cycles (name, period_start, period_end, joined_before, self_due, manager_due, close_due, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [input.name, input.periodStart, input.periodEnd, input.joinedBefore, input.selfDue, input.managerDue, input.closeDue, user.id],
  );
  await audit(user.id, "create", "appraisal_cycle", row!.id, null, input);
  res.status(201).json({ id: row!.id });
});

/** Open a draft cycle: everyone active with a manager who joined before the cut-off takes part. */
performanceRouter.post("/cycles/:id/open", async (req, res) => {
  const user = me(req);
  requireHRUser(user);
  const result = await tx(async (client) => {
    const c = await one<{ status: string; name: string; joinedBefore: string; selfDue: string }>(
      `SELECT status, name, joined_before AS "joinedBefore", self_due AS "selfDue" FROM appraisal_cycles WHERE id = $1 FOR UPDATE`,
      [req.params.id],
      client,
    );
    if (!c) throw notFound();
    if (c.status !== "draft") throw conflict("NOT_DRAFT", "This cycle is already open or closed.");
    const other = await one("SELECT 1 FROM appraisal_cycles WHERE status = 'open'", [], client);
    if (other) throw conflict("ONE_OPEN", "Another cycle is open. Close it first.");
    const people = await query<{ id: string; managerId: string }>(
      `SELECT id, manager_id AS "managerId" FROM users WHERE status = 'active' AND manager_id IS NOT NULL AND joining_date < $1`,
      [c.joinedBefore],
      client,
    );
    if (people.length === 0) throw badRequest("NO_PARTICIPANTS", "No one with a manager joined before that date.");
    for (const p of people) {
      await client.query("INSERT INTO appraisals (cycle_id, employee_id, manager_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING", [req.params.id, p.id, p.managerId]);
      await notify(p.id, `${c.name} review is open`, `Rate your goals by ${c.selfDue}`, "/goals", client);
    }
    await client.query("UPDATE appraisal_cycles SET status = 'open', opened_at = now() WHERE id = $1", [req.params.id]);
    return { participants: people.length };
  });
  await audit(user.id, "open", "appraisal_cycle", String(req.params.id), null, result);
  res.json(result);
});

performanceRouter.post("/cycles/:id/remind", async (req, res) => {
  const user = me(req);
  requireHRUser(user);
  const c = await one<{ name: string; status: string }>("SELECT name, status FROM appraisal_cycles WHERE id = $1", [req.params.id]);
  if (!c || c.status !== "open") throw conflict("NOT_OPEN", "Only an open cycle can send reminders.");
  const self = await query<{ id: string }>("SELECT employee_id AS id FROM appraisals WHERE cycle_id = $1 AND status = 'self'", [req.params.id]);
  const mgr = await query<{ id: string; n: number }>(
    `SELECT manager_id AS id, count(*)::int AS n FROM appraisals WHERE cycle_id = $1 AND status = 'manager' AND manager_id IS NOT NULL GROUP BY manager_id`,
    [req.params.id],
  );
  for (const s of self) await notify(s.id, `Reminder: your ${c.name} self-review`, "Rate your goals and send it to your manager.", "/goals");
  for (const m of mgr) await notify(m.id, `Reminder: ${m.n} ${m.n === 1 ? "review" : "reviews"} to rate`, c.name, "/team/reviews");
  res.json({ selfReminded: self.length, managersReminded: mgr.length });
});

performanceRouter.post("/cycles/:id/close", async (req, res) => {
  const user = me(req);
  requireHRUser(user);
  const c = await one<{ status: string; name: string }>("SELECT status, name FROM appraisal_cycles WHERE id = $1", [req.params.id]);
  if (!c) throw notFound();
  if (c.status !== "open") throw conflict("NOT_OPEN", "Only an open cycle can be closed.");
  const left = await one<{ n: number }>(
    "SELECT count(*)::int AS n FROM appraisals WHERE cycle_id = $1 AND (status <> 'done' OR skip_status = 'sent_back')",
    [req.params.id],
  );
  if (left?.n) throw conflict("NOT_ALL_RATED", `${left.n} ${left.n === 1 ? "person is" : "people are"} not rated yet. Close unlocks when everyone is.`);
  await pool.query("UPDATE appraisal_cycles SET status = 'closed', closed_at = now() WHERE id = $1", [req.params.id]);
  const people = await query<{ id: string }>("SELECT employee_id AS id FROM appraisals WHERE cycle_id = $1", [req.params.id]);
  for (const p of people) await notify(p.id, `${c.name} review is complete`, "Your rating is ready to see.", "/goals");
  await audit(user.id, "close", "appraisal_cycle", String(req.params.id), null, null);
  res.json({ ok: true });
});

performanceRouter.delete("/cycles/:id", async (req, res) => {
  const user = me(req);
  requireHRUser(user);
  const c = await one<{ status: string }>("SELECT status FROM appraisal_cycles WHERE id = $1", [req.params.id]);
  if (!c) throw notFound();
  if (c.status !== "draft") throw conflict("NOT_DRAFT", "Only a draft cycle can be deleted.");
  await pool.query("DELETE FROM appraisal_cycles WHERE id = $1", [req.params.id]);
  res.json({ ok: true });
});

// ---- Appraisals ----------------------------------------------------------------------------

async function loadAppraisal(id: string) {
  const a = await one<any>(
    `SELECT a.id, a.cycle_id AS "cycleId", a.employee_id AS "employeeId", a.manager_id AS "managerId", a.status, a.win,
            a.overall::float AS overall, a.manager_note AS "managerNote", a.skip_status AS "skipStatus", a.skip_note AS "skipNote",
            a.self_at AS "selfAt", a.manager_at AS "managerAt", c.name AS "cycleName", c.status AS "cycleStatus",
            c.self_due AS "selfDue", c.manager_due AS "managerDue", c.scale_max AS "scaleMax",
            u.name AS "employeeName", u.designation, m.name AS "managerName"
     FROM appraisals a JOIN appraisal_cycles c ON c.id = a.cycle_id JOIN users u ON u.id = a.employee_id LEFT JOIN users m ON m.id = a.manager_id
     WHERE a.id = $1`,
    [id],
  );
  if (!a) throw notFound("That review doesn't exist.");
  return a;
}

/** Who may see this appraisal: the person, their rating manager, people above the manager (skip-level). */
async function viewerRole(user: AuthUser, a: any): Promise<"self" | "manager" | "skip" | null> {
  if (a.employeeId === user.id) return "self";
  if (a.managerId === user.id) return "manager";
  if (a.managerId && (await isAbove(user.id, a.managerId))) return "skip";
  return null;
}

async function appraisalView(a: any, role: "self" | "manager" | "skip") {
  const ratings = await query<{ goalId: string; kind: string; score: number; weight: number; title: string }>(
    `SELECT goal_id AS "goalId", kind, score, weight, title FROM ratings WHERE appraisal_id = $1`,
    [a.id],
  );
  // Before the self-review is sent, the goals to rate are the person's agreed goals.
  const goals =
    a.status === "self"
      ? (await query<any>(`SELECT id, title, weight, progress, status FROM goals WHERE owner_id = $1 ORDER BY created_at`, [a.employeeId])).map((g) => ({
          goalId: g.id, title: g.title, weight: g.weight, progress: g.progress, agreed: g.status === "agreed",
        }))
      : ratings.filter((r) => r.kind === "self").map((r) => ({ goalId: r.goalId, title: r.title, weight: r.weight, progress: null as number | null, agreed: true }));
  const managerVisible = role !== "self" || a.cycleStatus === "closed";
  return {
    ...a,
    // The employee sees the manager's rating only once HR closes the cycle; the skip-level note only the lead sees.
    overall: managerVisible ? a.overall : null,
    managerNote: managerVisible ? a.managerNote : "",
    skipNote: role === "manager" ? a.skipNote : "",
    skipStatus: role === "self" ? null : a.skipStatus,
    role,
    goals: goals.map((g) => ({
      ...g,
      self: ratings.find((r) => r.goalId === g.goalId && r.kind === "self")?.score ?? null,
      manager: managerVisible ? (ratings.find((r) => r.goalId === g.goalId && r.kind === "manager")?.score ?? null) : null,
    })),
  };
}

performanceRouter.get("/appraisals/mine", async (req, res) => {
  const user = me(req);
  const a = await one<{ id: string }>(
    `SELECT a.id FROM appraisals a JOIN appraisal_cycles c ON c.id = a.cycle_id WHERE a.employee_id = $1 AND c.status IN ('open', 'closed')
     ORDER BY c.opened_at DESC LIMIT 1`,
    [user.id],
  );
  if (!a) return res.json({ appraisal: null });
  res.json({ appraisal: await appraisalView(await loadAppraisal(a.id), "self") });
});

performanceRouter.get("/appraisals/:id", async (req, res) => {
  const user = me(req);
  const a = await loadAppraisal(String(req.params.id));
  const role = await viewerRole(user, a);
  if (!role) throw forbidden("Each person sees only their own review; managers see their reports'.");
  res.json({ appraisal: await appraisalView(a, role) });
});

/** Managers: their direct reports in the open cycle; senior managers: leads' ratings to review. */
performanceRouter.get("/reviews", async (req, res) => {
  const user = me(req);
  const toRate = await query(
    `SELECT a.id, a.status, a.skip_status AS "skipStatus", a.overall::float AS overall, u.name AS "employeeName", u.designation, c.name AS "cycleName", c.manager_due AS "managerDue"
     FROM appraisals a JOIN appraisal_cycles c ON c.id = a.cycle_id JOIN users u ON u.id = a.employee_id
     WHERE c.status = 'open' AND a.manager_id = $1 ORDER BY u.name`,
    [user.id],
  );
  const skip = await query(
    `SELECT a.id, a.status, a.skip_status AS "skipStatus", a.overall::float AS overall, u.name AS "employeeName", u.designation, m.name AS "managerName", c.name AS "cycleName"
     FROM appraisals a JOIN appraisal_cycles c ON c.id = a.cycle_id JOIN users u ON u.id = a.employee_id JOIN users m ON m.id = a.manager_id
     WHERE c.status = 'open' AND m.manager_id = $1 AND a.status = 'done' ORDER BY m.name, u.name`,
    [user.id],
  );
  res.json({ toRate, skip });
});

performanceRouter.post("/appraisals/:id/self", async (req, res) => {
  const user = me(req);
  const input = parse(selfSchema, req.body);
  await tx(async (client) => {
    const a = await loadAppraisal(String(req.params.id));
    if (a.employeeId !== user.id) throw forbidden("Only you can send your self-review.");
    if (a.cycleStatus !== "open") throw conflict("NOT_OPEN", "This review is closed.");
    if (a.status !== "self") throw conflict("ALREADY_SENT", "Your self-review is already sent.");
    const goals = await query<{ id: string; title: string; weight: number; status: string }>(
      "SELECT id, title, weight, status FROM goals WHERE owner_id = $1",
      [user.id],
      client,
    );
    if (goals.length === 0) throw badRequest("NO_GOALS", "Add your goals and get them agreed before the self-review.");
    if (goals.some((g) => g.status !== "agreed")) throw badRequest("NOT_AGREED", "Your manager needs to agree your goals first.");
    const missing = goals.filter((g) => !input.ratings.some((r) => r.goalId === g.id));
    if (missing.length) throw badRequest("RATE_ALL", `Rate all ${goals.length} goals to send. Missing: ${missing.map((g) => g.title).join(", ")}.`);
    for (const g of goals) {
      const score = input.ratings.find((r) => r.goalId === g.id)!.score;
      await client.query(
        `INSERT INTO ratings (appraisal_id, goal_id, kind, score, weight, title, by_id) VALUES ($1, $2, 'self', $3, $4, $5, $6)
         ON CONFLICT (appraisal_id, goal_id, kind) DO UPDATE SET score = EXCLUDED.score`,
        [a.id, g.id, score, g.weight, g.title, user.id],
      );
    }
    await client.query("UPDATE appraisals SET status = 'manager', win = $2, self_at = now() WHERE id = $1", [a.id, input.win]);
    if (a.managerId) await notify(a.managerId, `${user.name} sent their self-review`, `${a.cycleName}: rate it by ${a.managerDue}`, "/team/reviews", client);
  });
  res.json({ ok: true });
});

performanceRouter.post("/appraisals/:id/rate", async (req, res) => {
  const user = me(req);
  const input = parse(rateSchema, req.body);
  const result = await tx(async (client) => {
    const a = await loadAppraisal(String(req.params.id));
    if (a.managerId !== user.id) throw forbidden("Only their manager rates this review.");
    if (a.cycleStatus !== "open") throw conflict("NOT_OPEN", "This review is closed.");
    if (a.status === "self") throw conflict("SELF_FIRST", "Waiting for their self-review.");
    if (a.status === "done" && a.skipStatus !== "sent_back") throw conflict("ALREADY_RATED", "You've already rated this review.");
    const self = await query<{ goalId: string; weight: number; title: string }>(
      `SELECT goal_id AS "goalId", weight, title FROM ratings WHERE appraisal_id = $1 AND kind = 'self'`,
      [a.id],
      client,
    );
    const missing = self.filter((g) => !input.ratings.some((r) => r.goalId === g.goalId));
    if (missing.length) throw badRequest("RATE_ALL", `Rate all ${self.length} goals to send.`);
    let sum = 0;
    let weights = 0;
    for (const g of self) {
      const score = input.ratings.find((r) => r.goalId === g.goalId)!.score;
      sum += score * g.weight;
      weights += g.weight;
      await client.query(
        `INSERT INTO ratings (appraisal_id, goal_id, kind, score, weight, title, by_id) VALUES ($1, $2, 'manager', $3, $4, $5, $6)
         ON CONFLICT (appraisal_id, goal_id, kind) DO UPDATE SET score = EXCLUDED.score, at = now()`,
        [a.id, g.goalId, score, g.weight, g.title, user.id],
      );
    }
    const overall = Math.round((sum / weights) * 10) / 10;
    await client.query(
      `UPDATE appraisals SET status = 'done', overall = $2, manager_note = $3, manager_at = now(),
              skip_status = NULL, skip_note = '' WHERE id = $1`,
      [a.id, overall, input.note],
    );
    // Their skip-level manager reviews the rating (FR-8.4).
    const senior = await one<{ m: string | null }>("SELECT manager_id AS m FROM users WHERE id = $1", [user.id], client);
    if (senior?.m) await notify(senior.m, `${user.name} rated ${a.employeeName}`, `${a.cycleName}: agree or send back`, "/team/reviews", client);
    return { overall };
  });
  res.json(result);
});

performanceRouter.post("/appraisals/:id/skip", async (req, res) => {
  const user = me(req);
  const input = parse(skipSchema, req.body);
  const a = await loadAppraisal(String(req.params.id));
  if (!a.managerId || (await directManagerOf(a.managerId)) !== user.id) throw forbidden("Only the lead's own manager reviews this rating.");
  if (a.cycleStatus !== "open" || a.status !== "done") throw conflict("NOT_RATED", "There's no rating to review yet.");
  if (input.action === "send_back" && input.note.length < 5) throw badRequest("NOTE", "Add a note for the lead (at least 5 characters). Only they see it.");
  if (input.action === "agree") {
    await pool.query("UPDATE appraisals SET skip_status = 'agreed', skip_by = $2, skip_at = now(), skip_note = '' WHERE id = $1", [a.id, user.id]);
  } else {
    await pool.query("UPDATE appraisals SET status = 'manager', skip_status = 'sent_back', skip_by = $2, skip_at = now(), skip_note = $3 WHERE id = $1", [a.id, user.id, input.note]);
    await notify(a.managerId, `${user.name} sent back your rating of ${a.employeeName}`, input.note, "/team/reviews");
  }
  res.json({ ok: true });
});
