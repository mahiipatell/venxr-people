// Profiles: your own (/me) and the company directory (/people).
// Private details (phone, gender, emergency contact) are shown only to the person and HR.
import { Router } from "express";
import multer from "multer";
import { onboardingSchema } from "@venxr/shared";
import { one, pool, query } from "../db/pool";
import { badRequest, notFound } from "../lib/errors";
import { parse } from "../lib/validate";
import { signFileLink } from "../lib/tokens";
import { hasDirectReports } from "../lib/hierarchy";
import { isHR, me } from "../middleware/auth";
import { saveUpload } from "./files";
import { LOCATION_CONSENT_VERSION } from "./attendance";
import { todayIST } from "../lib/clock";
import { isWednesday, weekOf } from "../lib/wfhPolicy";

export const meRouter = Router();
export const peopleRouter = Router();

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

const PROFILE_COLUMNS = `u.id, u.email, u.employee_code AS "employeeCode", u.name, u.designation, u.department, u.role, u.is_finance AS "isFinance", u.is_manager AS "isManagerFlag",
  u.employment_type AS "employmentType", u.joining_date AS "joiningDate", u.probation_end_date AS "probationEndDate",
  u.gender, u.phone, u.personal_email AS "personalEmail", u.emergency_name AS "emergencyName",
  u.emergency_relation AS "emergencyRelation", u.emergency_phone AS "emergencyPhone",
  u.photo_file_id AS "photoId", u.onboarding_status AS "onboardingStatus", u.status,
  u.manager_id AS "managerId", m.name AS "managerName", m.designation AS "managerDesignation",
  u.last_working_day AS "lastWorkingDay", u.updated_at AS "updatedAt"`;

export async function loadProfile(id: string) {
  const row = await one(`SELECT ${PROFILE_COLUMNS} FROM users u LEFT JOIN users m ON m.id = u.manager_id WHERE u.id = $1`, [id]);
  if (!row) return null;
  const { photoId, ...rest } = row;
  return { ...rest, photoUrl: photoId ? signFileLink(photoId) : null };
}

const PRIVATE_FIELDS = ["phone", "personalEmail", "gender", "emergencyName", "emergencyRelation", "emergencyPhone", "probationEndDate", "isFinance"] as const;

meRouter.get("/", async (req, res) => {
  const user = me(req);
  const [profile, manager, consent] = await Promise.all([
    loadProfile(user.id),
    hasDirectReports(user.id),
    one("SELECT version FROM consents WHERE user_id = $1 AND kind = 'location'", [user.id]),
  ]);
  res.json({
    ...profile,
    isManager: manager,
    isHR: isHR(user),
    isSuperadmin: user.role === "superadmin",
    locationConsent: Boolean(consent && consent.version >= LOCATION_CONSENT_VERSION),
  });
});

/** Onboarding and later edits of your own personal details. HR-owned fields can't be changed here. */
meRouter.patch("/", async (req, res) => {
  const user = me(req);
  const input = parse(onboardingSchema, req.body);
  const current = await one(
    `SELECT phone, gender, emergency_name AS "emergencyName", emergency_relation AS "emergencyRelation",
            emergency_phone AS "emergencyPhone", photo_file_id AS "photoId", onboarding_status AS "onboardingStatus"
     FROM users WHERE id = $1`,
    [user.id],
  );
  const next = { ...current, ...stripUndefined(input) };
  let status = current.onboardingStatus;
  if (input.complete) {
    const missing = [
      !next.photoId && "a profile photo",
      !next.phone && "your phone number",
      !next.gender && "your gender",
      !(next.emergencyName && next.emergencyRelation && next.emergencyPhone) && "an emergency contact",
    ].filter(Boolean);
    if (missing.length) throw badRequest("INCOMPLETE", `Add ${missing.join(", ")} to finish.`);
    status = "complete";
  } else if (status === "invited") {
    status = "in_progress";
  }
  await pool.query(
    `UPDATE users SET
       phone = coalesce($2, phone), personal_email = CASE WHEN $3::text IS NULL THEN personal_email ELSE nullif($3, '') END,
       gender = coalesce($4, gender), emergency_name = coalesce($5, emergency_name),
       emergency_relation = coalesce($6, emergency_relation), emergency_phone = coalesce($7, emergency_phone),
       onboarding_status = $8, updated_at = now()
     WHERE id = $1`,
    [user.id, input.phone ?? null, input.personalEmail ?? null, input.gender ?? null, input.emergencyName ?? null,
      input.emergencyRelation ?? null, input.emergencyPhone ?? null, status],
  );
  res.json(await loadProfile(user.id));
});

meRouter.post("/photo", upload.single("file"), async (req, res) => {
  const user = me(req);
  if (!req.file) throw badRequest("NO_FILE", "Choose a photo to upload.");
  const fileId = await saveUpload(user.id, "photo", req.file, ["image/jpeg", "image/png", "image/webp"]);
  const old = await one<{ photoId: string | null }>(`SELECT photo_file_id AS "photoId" FROM users WHERE id = $1`, [user.id]);
  await pool.query(
    `UPDATE users SET photo_file_id = $2, onboarding_status = CASE WHEN onboarding_status = 'invited' THEN 'in_progress' ELSE onboarding_status END
     WHERE id = $1`,
    [user.id, fileId],
  );
  if (old?.photoId) await pool.query("DELETE FROM files WHERE id = $1", [old.photoId]);
  res.json({ photoUrl: signFileLink(fileId) });
});

meRouter.post("/consent", async (req, res) => {
  const user = me(req);
  await pool.query(
    `INSERT INTO consents (user_id, kind, version) VALUES ($1, 'location', $2)
     ON CONFLICT (user_id, kind) DO UPDATE SET version = EXCLUDED.version, accepted_at = now()`,
    [user.id, LOCATION_CONSENT_VERSION],
  );
  res.json({ ok: true });
});

/** Directory: search by name, email, department or designation. Paged 50 at a time. */
peopleRouter.get("/", async (req, res) => {
  const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 100) : "";
  const cursor = typeof req.query.cursor === "string" ? req.query.cursor : "";
  const [cursorName, cursorId] = cursor ? cursor.split("|") : ["", ""];
  const rows = await query(
    `SELECT u.id, u.name, u.designation, u.department, u.photo_file_id AS "photoId", m.name AS "managerName"
     FROM users u LEFT JOIN users m ON m.id = u.manager_id
     WHERE u.status = 'active'
       AND ($1 = '' OR u.name ILIKE '%' || $1 || '%' OR u.email ILIKE '%' || $1 || '%'
            OR u.department ILIKE '%' || $1 || '%' OR u.designation ILIKE '%' || $1 || '%')
       AND ($2 = '' OR (lower(u.name), u.id::text) > (lower($2), $3))
     ORDER BY lower(u.name), u.id::text LIMIT 51`,
    [q, cursorName, cursorId],
  );
  const page = rows.slice(0, 50).map(({ photoId, ...r }) => ({ ...r, photoUrl: photoId ? signFileLink(photoId) : null }));
  const last = page[page.length - 1];
  res.json({ people: page, nextCursor: rows.length > 50 && last ? `${last.name}|${last.id}` : null });
});

/** Everyone active, with who they report to: the client draws the org chart from this (M7). */
peopleRouter.get("/org", async (_req, res) => {
  const rows = await query<{ id: string; name: string; designation: string; department: string; managerId: string | null; photoId: string | null }>(
    `SELECT u.id, u.name, u.designation, u.department, u.photo_file_id AS "photoId",
            CASE WHEN m.status = 'active' THEN u.manager_id END AS "managerId"
     FROM users u LEFT JOIN users m ON m.id = u.manager_id
     WHERE u.status = 'active'
     ORDER BY lower(u.name)
     LIMIT 5000`,
  );
  res.json({ people: rows.map(({ photoId, ...r }) => ({ ...r, photoUrl: photoId ? signFileLink(photoId) : null })) });
});

peopleRouter.get("/:id", async (req, res) => {
  const viewer = me(req);
  const profile = await loadProfile(req.params.id);
  if (!profile || (profile.status !== "active" && !isHR(viewer))) throw notFound();
  const reports = await query(
    `SELECT id, name, designation, photo_file_id AS "photoId" FROM users WHERE manager_id = $1 AND status = 'active' ORDER BY name`,
    [req.params.id],
  );
  const chain = await query<{ id: string; name: string; designation: string }>(
    `WITH RECURSIVE up AS (
       SELECT m.id, m.name, m.designation, m.manager_id, 1 AS depth FROM users u JOIN users m ON m.id = u.manager_id WHERE u.id = $1
       UNION ALL
       SELECT m.id, m.name, m.designation, m.manager_id, up.depth + 1 FROM up JOIN users m ON m.id = up.manager_id WHERE up.depth < 20
     ) SELECT id, name, designation FROM up ORDER BY depth DESC`,
    [req.params.id],
  );
  // "Team": the people who report to them, or, if no one does, the people who share their manager.
  const peers = reports.length > 0 || !profile.managerId
    ? []
    : await query(
        `SELECT id, name, designation, photo_file_id AS "photoId" FROM users WHERE manager_id = $1 AND status = 'active' AND id <> $2 ORDER BY name`,
        [profile.managerId, req.params.id],
      );
  const canSeePrivate = viewer.id === profile.id || isHR(viewer);
  const result: Record<string, unknown> = { ...profile };
  if (!canSeePrivate) for (const f of PRIVATE_FIELDS) delete result[f];
  result.chain = chain;
  result.reports = reports.map(({ photoId, ...r }) => ({ ...r, photoUrl: photoId ? signFileLink(photoId) : null }));
  result.team = reports.length > 0
    ? { kind: "reports", people: result.reports }
    : { kind: "peers", people: peers.map(({ photoId, ...r }: any) => ({ ...r, photoUrl: photoId ? signFileLink(photoId) : null })) };
  result.today = await todayStatus(String(req.params.id));
  res.json(result);
});

/**
 * Where a colleague is today, for their profile (design E10: "In office today"). Never says
 * which leave or WFH kind: Women Wellness and leave types stay private.
 */
async function todayStatus(userId: string): Promise<"in_office" | "wfh" | "on_duty" | "on_leave" | null> {
  const today = todayIST();
  const r = await one<{ modes: string[] | null; dayKind: string | null; leaveHalf: string | null; holiday: boolean; swapped: boolean }>(
    `SELECT (SELECT array_agg(DISTINCT mode) FROM attendance_sessions WHERE user_id = $1 AND work_date = $2) AS modes,
            (SELECT kind FROM day_requests WHERE user_id = $1 AND date = $2 AND status = 'approved' LIMIT 1) AS "dayKind",
            (SELECT half FROM leave_requests WHERE user_id = $1 AND status = 'approved' AND $2 BETWEEN start_date AND end_date LIMIT 1) AS "leaveHalf",
            EXISTS (SELECT 1 FROM holidays WHERE date = $2) AS holiday,
            EXISTS (SELECT 1 FROM day_requests WHERE user_id = $1 AND kind = 'wed_swap' AND status = 'approved' AND date BETWEEN $3 AND $4) AS swapped`,
    [userId, today, weekOf(today).monday, weekOf(today).friday],
  );
  if (!r) return null;
  const modes = r.modes ?? [];
  if (modes.includes("office") || modes.includes("client")) return "in_office";
  if (modes.includes("on_duty") || r.dayKind === "on_duty") return "on_duty";
  if (r.leaveHalf === "none") return "on_leave";
  if (modes.includes("wfh") || (r.dayKind && r.dayKind !== "wed_swap") || (isWednesday(today) && !r.holiday && !r.swapped)) return "wfh";
  return null;
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}
