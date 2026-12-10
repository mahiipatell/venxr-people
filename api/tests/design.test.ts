// Backend for the PM's design: employee IDs, CSV preview, opening balances, the onboarding
// tracker, invites, offboarding with three clearances, nudges and the attendance calendar.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "../src/db/pool";
import { setNow } from "../src/lib/clock";
import { activateOffice, addUser, login, resetDb } from "./helpers";

const NOW = new Date("2026-12-10T04:00:00Z");
type Client = Awaited<ReturnType<typeof login>>;
let sa: Client, hr: Client, mgr: Client, emp: Client, fin: Client;
const ids: Record<string, string> = {};

beforeAll(async () => {
  setNow(NOW);
  await resetDb();
  await activateOffice();
  ids.sa = await addUser({ email: "sa@venxr.tech", name: "Sana Super", role: "superadmin" });
  ids.hr = await addUser({ email: "hr@venxr.tech", name: "Hema HR", role: "hr" });
  ids.mgr = await addUser({ email: "mgr@venxr.tech", name: "Manav Manager" });
  ids.emp = await addUser({ email: "emp@venxr.tech", name: "Esha Employee", manager: "mgr@venxr.tech", gender: "female" });
  ids.rep = await addUser({ email: "rep@venxr.tech", name: "Ravi Report", manager: "emp@venxr.tech" });
  ids.fin = await addUser({ email: "fin@venanalytics.io", name: "Farhan Finance" });
  await pool.query("UPDATE users SET is_finance = true WHERE id = $1", [ids.fin]);
  [sa, hr, mgr, emp, fin] = await Promise.all(
    ["sa@venxr.tech", "hr@venxr.tech", "mgr@venxr.tech", "emp@venxr.tech", "fin@venanalytics.io"].map((e) => login(e)),
  );
});

afterAll(async () => {
  setNow(null);
  await pool.end();
});

describe("Employee IDs", () => {
  it("gives everyone a unique VNX- code, shown on profiles and searchable", async () => {
    const me = await emp.get("/me");
    expect(me.body.employeeCode).toMatch(/^VNX-\d{4}$/);
    const list = await hr.get(`/hr/employees?q=${me.body.employeeCode}`);
    expect(list.body.employees.map((e: { id: string }) => e.id)).toEqual([ids.emp]);
  });
});

describe("CSV preview and opening balances", () => {
  const csv =
    "full_name,work_email,designation,department,manager_email,date_of_joining,leave_balance_today\n" +
    "Asha Mane,asha@venxr.tech,Analyst,Media,mgr@venxr.tech,2026-04-01,7.5\n" +
    "Gmail Person,someone@gmail.com,Analyst,Media,,2026-04-01,\n";

  it("previews without saving, with column, problem and fix per bad row", async () => {
    const r = await hr.upload("/hr/employees/import?dryRun=1", "file", csv, "p.csv", "text/csv");
    expect(r.body).toMatchObject({ dryRun: true, ready: 1, created: 0, failed: 1 });
    expect(r.body.errors[0]).toMatchObject({ row: 3, name: "Gmail Person", column: "work_email" });
    expect(r.body.errors[0].fix).toMatch(/@venanalytics.io|@venxr.tech/);
    const { rows } = await pool.query("SELECT 1 FROM users WHERE email = 'asha@venxr.tech'");
    expect(rows).toHaveLength(0);
  });

  it("imports and sets the balance from leave_balance_today", async () => {
    const r = await hr.upload("/hr/employees/import", "file", csv, "p.csv", "text/csv");
    expect(r.body.created).toBe(1);
    const asha = (await pool.query("SELECT id FROM users WHERE email = 'asha@venxr.tech'")).rows[0].id;
    const detail = await hr.get(`/hr/employees/${asha}`);
    expect(detail.body.balance.balance).toBe(7.5);
  });
});

describe("Onboarding tracker and invites", () => {
  it("counts steps and sends reminders", async () => {
    const t = await hr.get("/hr/onboarding");
    expect(t.status).toBe(200);
    const esha = t.body.people.find((p: { id: string }) => p.id === ids.emp);
    expect(esha).toMatchObject({ status: "invited", steps: 0 });
    const inv = await hr.post(`/hr/employees/${ids.emp}/invite`);
    expect(inv.body).toMatchObject({ ok: true, kind: "invite" });
    const s = await hr.get("/hr/summary");
    expect(s.body).toMatchObject({ pendingCorrections: 0, offboarding: 0 });
    expect(s.body.active).toBeGreaterThan(5);
  });

  it("is HR only", async () => {
    expect((await emp.get("/hr/onboarding")).status).toBe(403);
  });
});

describe("Offboarding with three clearances", () => {
  it("needs HR, manager and finance before Offboard works", async () => {
    const start = await hr.post(`/hr/offboarding/${ids.emp}`, { lastWorkingDay: "2026-12-31" });
    expect(start.status).toBe(201);
    expect(start.body.directReports).toBe(1);
    expect((await hr.get("/hr/employees?status=offboarding")).body.employees.map((e: { id: string }) => e.id)).toEqual([ids.emp]);

    const early = await hr.post(`/hr/offboarding/${ids.emp}/complete`);
    expect(early.status).toBe(409);
    expect(early.body.message).toBe("Waiting for: HR, Manager, Finance clearance.");

    expect((await hr.post(`/hr/offboarding/${ids.emp}/clear`, { kind: "hr" })).status).toBe(200);
    // The employee can't tick anything; the manager ticks theirs from /offboarding.
    expect((await emp.post(`/offboarding/${ids.emp}/clear`, { kind: "manager" })).status).toBe(403);
    const tasks = await mgr.get("/offboarding/tasks");
    expect(tasks.body.tasks).toMatchObject([{ userId: ids.emp, kind: "manager" }]);
    expect((await mgr.post(`/offboarding/${ids.emp}/clear`, { kind: "manager" })).status).toBe(200);
    // Only finance users tick finance.
    expect((await mgr.post(`/offboarding/${ids.emp}/clear`, { kind: "finance" })).status).toBe(403);
    expect((await fin.get("/offboarding/tasks")).body.tasks).toHaveLength(1);
    expect((await fin.post(`/offboarding/${ids.emp}/clear`, { kind: "finance" })).status).toBe(200);

    const done = await hr.post(`/hr/offboarding/${ids.emp}/complete`);
    expect(done.status).toBe(200);
    expect((await emp.get("/me")).status).toBe(401);
    // Ravi now reports to Esha's manager.
    const { rows } = await pool.query("SELECT manager_id FROM users WHERE id = $1", [ids.rep]);
    expect(rows[0].manager_id).toBe(ids.mgr);
  });
});

describe("Nudge and attendance calendar", () => {
  it("lets a manager nudge someone in their line, once a day", async () => {
    const a = await mgr.post(`/team/nudge/${ids.rep}`);
    expect(a.body).toEqual({ ok: true, alreadySent: false });
    const b = await mgr.post(`/team/nudge/${ids.rep}`);
    expect(b.body.alreadySent).toBe(true);
    expect((await mgr.post(`/team/nudge/${ids.fin}`)).status).toBe(403);
  });

  it("returns leave, WFH days and holidays with the month's history", async () => {
    const rep = await login("rep@venxr.tech");
    const r = await rep.get("/attendance/history?month=2026-12");
    expect(r.body).toMatchObject({ month: "2026-12", today: "2026-12-10" });
    expect(r.body.holidays.map((h: { date: string }) => h.date)).toContain("2026-12-25");
    expect(Array.isArray(r.body.leave)).toBe(true);
    expect((await rep.get("/attendance/corrections")).body.corrections).toEqual([]);
  });
});
