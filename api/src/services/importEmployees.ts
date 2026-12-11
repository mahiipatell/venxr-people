// Bulk add employees from a CSV. Built for 10 rows or 10,000:
//  1. Parse and check every row first (fields, duplicates, managers, reporting loops).
//  2. Write the good rows in batches of 500 inside one transaction.
//  3. Link managers in a second pass, so a manager listed lower in the file still links.
// Bad rows are reported with their row number and reason; good rows still import.
import { parse as parseCsv } from "csv-parse";
import { Readable } from "node:stream";
import { autoOpeningBalance, employeeCreateSchema, type Role } from "@venxr/shared";
import { one, pool, query, tx } from "../db/pool";
import { balanceFor, leaveSettings } from "./leave";
import { todayIST } from "../lib/clock";
import { audit } from "../lib/audit";
import { allowedDomainsText, isAllowedEmail } from "../lib/domains";
import { sendPendingInvites } from "../lib/mailer";

export interface ImportError {
  row: number;
  email: string;
  name: string;
  /** The CSV column at fault, or "row". */
  column: string;
  reason: string;
  fix: string;
}

export interface ImportResult {
  total: number;
  /** Rows that pass every check (what "Import" would add or update). */
  ready: number;
  created: number;
  updated: number;
  failed: number;
  dryRun: boolean;
  errors: ImportError[];
}

/** Sets someone's current balance to `target` days with an HR adjustment ("leave balance today"). */
export async function setOpeningBalance(userId: string, target: number, actorId: string | null): Promise<void> {
  const person = await one<{ id: string; joiningDate: string; probationEndDate: string | null; employmentType: string | null }>(
    `SELECT id, joining_date AS "joiningDate", probation_end_date AS "probationEndDate", employment_type AS "employmentType" FROM users WHERE id = $1`,
    [userId],
  );
  if (!person) return;
  // Someone joining later is measured against what they'll have on their first day.
  const b =
    person.joiningDate > todayIST()
      ? autoOpeningBalance({ joiningDate: person.joiningDate, probationEndDate: person.probationEndDate, today: todayIST(), intern: person.employmentType === "intern", settings: await leaveSettings() })
      : await balanceFor(person);
  const delta = Math.round((target - b.balance) * 2) / 2;
  if (delta === 0) return;
  const by = actorId ?? (await one<{ id: string }>("SELECT id FROM users WHERE role = 'superadmin' ORDER BY created_at LIMIT 1"))?.id;
  if (!by) return;
  await pool.query(
    "INSERT INTO leave_adjustments (user_id, leave_year, delta, reason, created_by) VALUES ($1, $2, $3, $4, $5)",
    [userId, b.leaveYear, delta, `Opening balance from HR sheet: ${target} days`, by],
  );
}

const HEADER_ALIASES: Record<string, string> = {
  name: "name",
  "full name": "name",
  full_name: "name",
  email: "email",
  "work email": "email",
  work_email: "email",
  date_of_joining: "joiningDate",
  "leave balance today": "leaveBalanceToday",
  leave_balance_today: "leaveBalanceToday",
  "leave balance": "leaveBalanceToday",
  balance: "leaveBalanceToday",
  is_finance: "isFinance",
  finance: "isFinance",
  is_manager: "isManager",
  "is manager": "isManager",
  employee_id: "employeeCode",
  "employee id": "employeeCode",
  emp_id: "employeeCode",
  employee_code: "employeeCode",
  designation: "designation",
  title: "designation",
  department: "department",
  "manager email": "managerEmail",
  manager_email: "managerEmail",
  managers_email: "managerEmail",
  "manager's email": "managerEmail",
  "joining date": "joiningDate",
  joining_date: "joiningDate",
  "date of joining": "joiningDate",
  "employment type": "employmentType",
  employment_type: "employmentType",
  role: "role",
  "probation end date": "probationEndDate",
  probation_end_date: "probationEndDate",
  gender: "gender",
};

const BATCH = 500;

export async function importEmployees(
  csv: Buffer | string,
  actor: { id: string | null; role: Role },
  options: { anyDomain?: boolean; dryRun?: boolean } = {},
): Promise<ImportResult> {
  const rows: Record<string, string>[] = [];
  const parser = Readable.from([csv]).pipe(
    parseCsv({
      columns: (header: string[]) =>
        header.map((h) => HEADER_ALIASES[h.trim().toLowerCase().replace(/\s+/g, " ")] ?? h.trim()),
      skip_empty_lines: true,
      trim: true,
      bom: true,
      relax_column_count: true,
    }),
  );
  for await (const record of parser) rows.push(record);

  const errors: ImportError[] = [];
  const settings = await leaveSettings();
  const today = todayIST();
  const fail = (row: number, raw: { email?: string; name?: string }, column: string, reason: string, fix: string) =>
    errors.push({ row, email: (raw.email ?? "").toLowerCase(), name: (raw.name ?? "").trim() || "(blank)", column, reason, fix });
  const COLUMN_NAMES: Record<string, string> = {
    name: "full_name", email: "work_email", designation: "designation", department: "department",
    managerEmail: "manager_email", joiningDate: "date_of_joining", employmentType: "employment_type", role: "role",
    probationEndDate: "probation_end_date", gender: "gender", leaveBalanceToday: "leave_balance_today", isFinance: "is_finance",
    isManager: "is_manager", employeeCode: "employee_id",
  };
  const FIXES: Record<string, string> = {
    name: "Add the full name", email: "Use a valid work email", designation: "Add a designation", department: "Add a department",
    joiningDate: "Use YYYY-MM-DD or DD/MM/YYYY", probationEndDate: "Use YYYY-MM-DD or DD/MM/YYYY, or leave blank",
    employmentType: "Use full_time, part_time, intern or contract", role: "Use employee, hr or superadmin",
    gender: "Use female, male or non_binary", leaveBalanceToday: "Use a number of days, like 10 or 7.5", managerEmail: "Use a valid email",
    employeeCode: "Use letters, numbers and - _ / only, or leave blank",
  };
  const good = new Map<string, ReturnType<typeof employeeCreateSchema.parse> & { row: number }>();

  rows.forEach((raw, i) => {
    const rowNumber = i + 2; // row 1 is the header
    const email = (raw.email ?? "").toLowerCase();
    const normalised = {
      ...raw,
      employmentType: normaliseEnum(raw.employmentType, { "full-time": "full_time", "full time": "full_time", fulltime: "full_time" }) || undefined,
      role: normaliseEnum(raw.role, { admin: "hr", "hr admin": "hr", "super admin": "superadmin", "super-admin": "superadmin" }) || undefined,
      gender: normaliseEnum(raw.gender, { f: "female", m: "male", "non-binary": "non_binary", "non binary": "non_binary", nonbinary: "non_binary" }) || "",
      joiningDate: normaliseDate(raw.joiningDate),
      probationEndDate: raw.probationEndDate ? normaliseDate(raw.probationEndDate) : "",
      leaveBalanceToday: raw.leaveBalanceToday === undefined || raw.leaveBalanceToday === "" ? undefined : Number(raw.leaveBalanceToday),
      isFinance: ["yes", "true", "1", "y"].includes((raw.isFinance ?? "").trim().toLowerCase()),
      isManager: ["yes", "true", "1", "y"].includes((raw.isManager ?? "").trim().toLowerCase()),
      employeeCode: (raw.employeeCode ?? "").trim().toUpperCase(),
    };
    const parsed = employeeCreateSchema.safeParse(normalised);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const field = String(issue.path[0] ?? "row");
      const value = (raw as Record<string, string>)[field];
      fail(rowNumber, raw, COLUMN_NAMES[field] ?? field, value ? `"${value}": ${issue.message}` : "Missing", FIXES[field] ?? "Check this value");
      return;
    }
    if (!options.anyDomain && !isAllowedEmail(parsed.data.email)) {
      fail(rowNumber, raw, "work_email", `${parsed.data.email} is not an allowed address`, `Use a ${allowedDomainsText()} email`);
      return;
    }
    if (parsed.data.leaveBalanceToday !== undefined) {
      const auto = autoOpeningBalance({ joiningDate: parsed.data.joiningDate, probationEndDate: parsed.data.probationEndDate || null, today, intern: parsed.data.employmentType === "intern", settings }).balance;
      if (parsed.data.leaveBalanceToday > auto) {
        fail(rowNumber, raw, "leave_balance_today", `${parsed.data.leaveBalanceToday} is more than the ${auto} days the app works out from the joining date`, `Use ${auto} or less, or leave it blank`);
        return;
      }
    }
    if (good.has(parsed.data.email)) {
      fail(rowNumber, raw, "work_email", `Duplicate email; already on row ${good.get(parsed.data.email)!.row}`, "Remove one of the two rows");
      return;
    }
    if (parsed.data.role !== "employee" && actor.role !== "superadmin") {
      fail(rowNumber, raw, "role", "Only a super-admin can add HR admins or super-admins", "Set role to employee, or ask a super-admin");
      return;
    }
    if (parsed.data.managerEmail && parsed.data.managerEmail === parsed.data.email) {
      fail(rowNumber, raw, "manager_email", "Someone can't be their own manager", "Use their manager's email");
      return;
    }
    const code = parsed.data.employeeCode?.toUpperCase();
    if (code) {
      const twin = [...good.values()].find((g) => g.employeeCode?.toUpperCase() === code);
      if (twin) {
        fail(rowNumber, raw, "employee_id", `Employee ID ${code} is also on row ${twin.row}`, "Give each person their own ID, or leave it blank");
        return;
      }
    }
    good.set(parsed.data.email, { ...parsed.data, row: rowNumber });
  });

  // Employee IDs already used by someone else in the app.
  const coded = [...good.values()].filter((r) => r.employeeCode);
  if (coded.length) {
    const taken = await query<{ email: string; code: string }>(
      "SELECT email, upper(employee_code) AS code FROM users WHERE upper(employee_code) = ANY($1::text[])",
      [coded.map((r) => r.employeeCode!.toUpperCase())],
    );
    const owner = new Map(taken.map((t) => [t.code, t.email]));
    for (const r of coded) {
      const who = owner.get(r.employeeCode!.toUpperCase());
      if (who && who !== r.email) {
        fail(r.row, r, "employee_id", `Employee ID ${r.employeeCode} already belongs to ${who}`, "Use a different ID, or leave it blank for the next VNX number");
        good.delete(r.email);
      }
    }
  }

  // Managers must exist in the file or already in the app, and must not create a loop.
  const existing = await query<{ email: string; managerEmail: string | null }>(
    `SELECT u.email, m.email AS "managerEmail" FROM users u LEFT JOIN users m ON m.id = u.manager_id`,
  );
  const managerOf = new Map<string, string | null>(existing.map((e) => [e.email, e.managerEmail]));
  for (const [email, r] of good) managerOf.set(email, r.managerEmail || null);
  for (const [email, r] of [...good]) {
    if (r.managerEmail && !managerOf.has(r.managerEmail)) {
      fail(r.row, r, "manager_email", `${r.managerEmail} matches no employee in this file or in the app`, "Check the spelling, or add the manager first");
      good.delete(email);
      managerOf.set(email, null);
      continue;
    }
    const chain = [email];
    let next = managerOf.get(email) ?? null;
    while (next) {
      if (chain.includes(next)) {
        fail(r.row, r, "manager_email", `Reporting loop: ${[...chain, next].join(" → ")}`, "Fix who reports to whom");
        good.delete(email);
        managerOf.set(email, null);
        break;
      }
      chain.push(next);
      next = managerOf.get(next) ?? null;
    }
  }

  let created = 0;
  let updated = 0;
  const list = [...good.values()];
  if (options.dryRun) {
    errors.sort((a, b) => a.row - b.row);
    return { total: rows.length, ready: list.length, created: 0, updated: 0, failed: errors.length, dryRun: true, errors };
  }
  if (list.length > 0) {
    await tx(async (client) => {
      for (let i = 0; i < list.length; i += BATCH) {
        const b = list.slice(i, i + BATCH);
        const res = await client.query(
          `INSERT INTO users (name, email, designation, department, joining_date, employment_type, role, probation_end_date, gender,
                              is_finance, is_manager, employee_code)
           SELECT x.name, x.email, x.designation, x.department, x.joining_date, x.employment_type, x.role, x.probation_end_date, x.gender,
                  x.is_finance, x.is_manager, coalesce(nullif(x.code, ''), 'VNX-' || lpad(nextval('employee_code_seq')::text, 4, '0'))
           FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::date[], $6::text[], $7::text[], $8::date[], $9::text[],
                       $11::boolean[], $12::boolean[], $13::text[])
                AS x(name, email, designation, department, joining_date, employment_type, role, probation_end_date, gender, is_finance, is_manager, code)
           ON CONFLICT (email) DO UPDATE SET
             name = EXCLUDED.name, designation = EXCLUDED.designation, department = EXCLUDED.department,
             joining_date = EXCLUDED.joining_date, employment_type = EXCLUDED.employment_type,
             role = CASE WHEN $10 THEN EXCLUDED.role ELSE users.role END,
             probation_end_date = EXCLUDED.probation_end_date,
             gender = coalesce(EXCLUDED.gender, users.gender), is_finance = EXCLUDED.is_finance OR users.is_finance,
             is_manager = EXCLUDED.is_manager OR users.is_manager,
             -- Keep an existing person's ID unless the file gives one.
             employee_code = CASE WHEN EXCLUDED.employee_code = ANY($13::text[]) THEN EXCLUDED.employee_code ELSE users.employee_code END,
             updated_at = now()
           RETURNING (xmax = 0) AS inserted`,
          [
            b.map((r) => r.name),
            b.map((r) => r.email),
            b.map((r) => r.designation),
            b.map((r) => r.department),
            b.map((r) => r.joiningDate),
            b.map((r) => r.employmentType),
            b.map((r) => r.role),
            b.map((r) => r.probationEndDate || null),
            b.map((r) => r.gender || null),
            actor.role === "superadmin",
            b.map((r) => r.isFinance),
            b.map((r) => r.isManager),
            b.map((r) => (r.employeeCode ?? "").toUpperCase()),
          ],
        );
        for (const r of res.rows) (r.inserted ? created++ : updated++);
      }
      // Second pass: link managers by email.
      for (let i = 0; i < list.length; i += BATCH) {
        const b = list.slice(i, i + BATCH);
        await client.query(
          `UPDATE users u SET manager_id = m.id
           FROM unnest($1::text[], $2::text[]) AS x(email, manager_email)
           LEFT JOIN users m ON m.email = x.manager_email
           WHERE u.email = x.email`,
          [b.map((r) => r.email), b.map((r) => r.managerEmail || null)],
        );
      }
      await audit(actor.id, "import", "users", null, null, { created, updated, failed: errors.length }, client);
    });
  }
  // Opening balances ("leave balance today"), only for rows that gave one.
  for (const r of list) {
    if (r.leaveBalanceToday === undefined) continue;
    const u = await one<{ id: string }>("SELECT id FROM users WHERE email = $1", [r.email]);
    if (u) await setOpeningBalance(u.id, r.leaveBalanceToday, actor.id);
  }
  // Invite emails for the people this file added (same email as "Add employee").
  if (created > 0) await sendPendingInvites(list.map((r) => r.email)).catch((e) => console.error("Invites failed:", e.message));
  errors.sort((a, b) => a.row - b.row);
  return { total: rows.length, ready: list.length, created, updated, failed: errors.length, dryRun: false, errors };
}

function normaliseEnum(v: string | undefined, aliases: Record<string, string>): string {
  const s = (v ?? "").trim().toLowerCase();
  return aliases[s] ?? s.replace(/[\s-]+/g, "_");
}

/** Accepts YYYY-MM-DD, DD-MM-YYYY and DD/MM/YYYY (the common Indian spreadsheet format). */
function normaliseDate(v: string | undefined): string {
  const s = (v ?? "").trim();
  const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s);
  if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
  return s;
}

export const CSV_TEMPLATE =
  "full_name,work_email,employee_id,designation,department,manager_email,is_manager,date_of_joining,employment_type,role,probation_end_date,gender,leave_balance_today\n" +
  "Priya Sharma,priya@venxr.tech,VNX-0101,Head of Product,Product,,yes,2024-06-01,full_time,employee,,female,12\n" +
  "Rohan Mehta,rohan@venanalytics.io,,Product Designer,Product,priya@venxr.tech,no,2025-01-15,full_time,employee,2026-01-14,male,7.5\n";
