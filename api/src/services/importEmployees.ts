// Bulk add employees from a CSV. Built for 10 rows or 10,000:
//  1. Parse and check every row first (fields, duplicates, managers, reporting loops).
//  2. Write the good rows in batches of 500 inside one transaction.
//  3. Link managers in a second pass, so a manager listed lower in the file still links.
// Bad rows are reported with their row number and reason; good rows still import.
import { parse as parseCsv } from "csv-parse";
import { Readable } from "node:stream";
import { employeeCreateSchema, type Role } from "@venxr/shared";
import { query, tx } from "../db/pool";
import { audit } from "../lib/audit";

export interface ImportResult {
  total: number;
  created: number;
  updated: number;
  failed: number;
  errors: { row: number; email: string; reason: string }[];
}

const HEADER_ALIASES: Record<string, string> = {
  name: "name",
  "full name": "name",
  email: "email",
  "work email": "email",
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

export async function importEmployees(csv: Buffer | string, actor: { id: string | null; role: Role }): Promise<ImportResult> {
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

  const errors: ImportResult["errors"] = [];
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
    };
    const parsed = employeeCreateSchema.safeParse(normalised);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      errors.push({ row: rowNumber, email, reason: `${issue.path.join(".") || "row"}: ${issue.message}` });
      return;
    }
    if (good.has(parsed.data.email)) {
      errors.push({ row: rowNumber, email, reason: `Duplicate email; already on row ${good.get(parsed.data.email)!.row}` });
      return;
    }
    if (parsed.data.role !== "employee" && actor.role !== "superadmin") {
      errors.push({ row: rowNumber, email, reason: "Only a super-admin can add HR admins or super-admins" });
      return;
    }
    if (parsed.data.managerEmail && parsed.data.managerEmail === parsed.data.email) {
      errors.push({ row: rowNumber, email, reason: "Someone can't be their own manager" });
      return;
    }
    good.set(parsed.data.email, { ...parsed.data, row: rowNumber });
  });

  // Managers must exist in the file or already in the app, and must not create a loop.
  const existing = await query<{ email: string; managerEmail: string | null }>(
    `SELECT u.email, m.email AS "managerEmail" FROM users u LEFT JOIN users m ON m.id = u.manager_id`,
  );
  const managerOf = new Map<string, string | null>(existing.map((e) => [e.email, e.managerEmail]));
  for (const [email, r] of good) managerOf.set(email, r.managerEmail || null);
  for (const [email, r] of [...good]) {
    if (r.managerEmail && !managerOf.has(r.managerEmail)) {
      errors.push({ row: r.row, email, reason: `Manager ${r.managerEmail} isn't in this file or in the app` });
      good.delete(email);
      managerOf.set(email, null);
      continue;
    }
    const chain = [email];
    let next = managerOf.get(email) ?? null;
    while (next) {
      if (chain.includes(next)) {
        errors.push({ row: r.row, email, reason: `Reporting loop: ${[...chain, next].join(" → ")}` });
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
  if (list.length > 0) {
    await tx(async (client) => {
      for (let i = 0; i < list.length; i += BATCH) {
        const b = list.slice(i, i + BATCH);
        const res = await client.query(
          `INSERT INTO users (name, email, designation, department, joining_date, employment_type, role, probation_end_date, gender)
           SELECT * FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::date[], $6::text[], $7::text[], $8::date[], $9::text[])
           ON CONFLICT (email) DO UPDATE SET
             name = EXCLUDED.name, designation = EXCLUDED.designation, department = EXCLUDED.department,
             joining_date = EXCLUDED.joining_date, employment_type = EXCLUDED.employment_type,
             role = CASE WHEN $10 THEN EXCLUDED.role ELSE users.role END,
             probation_end_date = EXCLUDED.probation_end_date,
             gender = coalesce(EXCLUDED.gender, users.gender), updated_at = now()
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
  errors.sort((a, b) => a.row - b.row);
  return { total: rows.length, created, updated, failed: errors.length, errors };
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
  "name,email,designation,department,manager_email,joining_date,employment_type,role,probation_end_date,gender\n" +
  "Priya Sharma,priya@venxr.com,Head of Product,Product,,2024-06-01,full_time,employee,,female\n" +
  "Rohan Mehta,rohan@venxr.com,Product Designer,Product,priya@venxr.com,2025-01-15,full_time,employee,,male\n";
