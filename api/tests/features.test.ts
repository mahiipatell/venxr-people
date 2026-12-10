// Feature walk-through added on 10 Dec 2026 (night): HR's own employee IDs, "Add as a manager",
// new departments, login for both work domains, onboarding, cancelling requests, notifications,
// leave policy and location edits. Complements api/design/hardening tests.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { pool } from "../src/db/pool";
import { setNow } from "../src/lib/clock";
import { OFFICE, activateOffice, addUser, app, login, resetDb } from "./helpers";

const NOW = new Date("2026-12-10T04:00:00Z"); // Thu 10 Dec, 9:30 AM IST
type Client = Awaited<ReturnType<typeof login>>;
let sa: Client, hr: Client, mgr: Client, emp: Client;
const ids: Record<string, string> = {};

beforeAll(async () => {
  setNow(NOW);
  await resetDb();
  await activateOffice();
  ids.sa = await addUser({ email: "sa@venxr.tech", name: "Sana Super", role: "superadmin" });
  ids.hr = await addUser({ email: "hr@venanalytics.io", name: "Hema HR", role: "hr" });
  ids.mgr = await addUser({ email: "mgr@venxr.tech", name: "Manav Manager" });
  ids.emp = await addUser({ email: "emp@venanalytics.io", name: "Esha Employee", manager: "mgr@venxr.tech", gender: "female" });
  [sa, hr, mgr, emp] = await Promise.all(["sa@venxr.tech", "hr@venanalytics.io", "mgr@venxr.tech", "emp@venanalytics.io"].map((e) => login(e)));
});

afterAll(async () => {
  setNow(null);
  await pool.end();
});

const base = {
  designation: "Analyst",
  joiningDate: "2026-12-01",
  employmentType: "full_time",
  role: "employee",
};

describe("Login works for both work domains", () => {
  it("sends a code to @venxr.tech and @venanalytics.io people HR has added", async () => {
    for (const email of ["mgr@venxr.tech", "emp@venanalytics.io"]) {
      await pool.query("UPDATE otp_codes SET created_at = created_at - interval '1 minute' WHERE email = $1", [email]);
      const r = await request(app).post("/auth/otp/request").send({ email: email.toUpperCase() });
      expect(r.status).toBe(200);
      expect(r.body.devCode).toMatch(/^\d{6}$/);
    }
  });
});

describe("Add employee: employee ID, new department, add as a manager", () => {
  it("uses the employee ID HR types, and refuses a duplicate", async () => {
    const r = await hr.post("/hr/employees", { ...base, name: "Kiran Kale", email: "kiran@venxr.tech", department: "Product", employeeCode: "VX-777" });
    expect(r.status).toBe(201);
    expect(r.body.employeeCode).toBe("VX-777");
    const dup = await hr.post("/hr/employees", { ...base, name: "Kunal Kale", email: "kunal@venxr.tech", department: "Product", employeeCode: "vx-777" });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe("EMPLOYEE_CODE_TAKEN");
    expect(dup.body.details.fields.employeeCode).toMatch(/already used/);
  });

  it("gives the next VNX number when the ID is left empty", async () => {
    const r = await hr.post("/hr/employees", { ...base, name: "Lata Lele", email: "lata@venanalytics.io", department: "Product", employeeCode: "" });
    expect(r.status).toBe(201);
    expect(r.body.employeeCode).toMatch(/^VNX-\d{4}$/);
  });

  it("refuses an ID with spaces or symbols", async () => {
    const r = await hr.post("/hr/employees", { ...base, name: "Mira Mane", email: "mira@venxr.tech", department: "Product", employeeCode: "VNX 12!" });
    expect(r.status).toBe(400);
  });

  it("creates a brand-new department and lists it for the dropdown", async () => {
    const r = await hr.post("/hr/employees", { ...base, name: "Nina Naik", email: "nina@venxr.tech", department: "Brand Partnerships" });
    expect(r.status).toBe(201);
    const list = await hr.get("/hr/employees?status=active");
    expect(list.body.departments).toContain("Brand Partnerships");
  });

  it("adds someone as a manager: Approvals and Team work before anyone reports to them", async () => {
    const r = await hr.post("/hr/employees", { ...base, name: "Omkar Oak", email: "omkar@venxr.tech", department: "Sales", isManager: true });
    expect(r.status).toBe(201);
    expect(r.body.isManagerFlag).toBe(true);
    await pool.query("INSERT INTO consents (user_id, kind, version) VALUES ($1, 'location', 1)", [r.body.id]);
    const omkar = await login("omkar@venxr.tech");
    expect((await omkar.get("/me")).body.isManager).toBe(true);
    const today = await omkar.get("/team/today");
    expect(today.status).toBe(200);
    expect((await omkar.get("/approvals")).status).toBe(200);
    const managers = await hr.get("/hr/employees?status=active&role=manager");
    expect(managers.body.employees.map((e: { email: string }) => e.email)).toContain("omkar@venxr.tech");
    // Someone without the tick or reports still can't open team views.
    const lata = await login("lata@venanalytics.io");
    expect((await lata.get("/me")).body.isManager).toBe(false);
    expect((await lata.get("/team/today")).status).toBe(403);
  });

  it("lets HR edit the ID and the manager tick later", async () => {
    const r = await hr.patch(`/hr/employees/${ids.emp}`, { employeeCode: "VA-0100", isManager: true });
    expect(r.status).toBe(200);
    expect(r.body.employeeCode).toBe("VA-0100");
    expect(r.body.isManagerFlag).toBe(true);
    const clash = await hr.patch(`/hr/employees/${ids.mgr}`, { employeeCode: "VX-777" });
    expect(clash.status).toBe(409);
    await hr.patch(`/hr/employees/${ids.emp}`, { isManager: false });
  });
});

describe("Onboarding", () => {
  it("saves each step and finishes", async () => {
    const r = await hr.post("/hr/employees", { ...base, name: "Pooja Pai", email: "pooja@venxr.tech", department: "Product", managerEmail: "mgr@venxr.tech" });
    await pool.query("INSERT INTO consents (user_id, kind, version) VALUES ($1, 'location', 1)", [r.body.id]);
    const pooja = await login("pooja@venxr.tech");
    expect((await pooja.patch("/me", { phone: "9822012345", gender: "female" })).status).toBe(200);
    // Finishing needs a photo: without one it says exactly what's missing.
    const early = await pooja.patch("/me", { complete: true });
    expect(early.status).toBe(400);
    expect(early.body.message).toMatch(/profile photo/);
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
    expect((await pooja.upload("/me/photo", "file", png, "me.png", "image/png")).status).toBeLessThan(300);
    const done = await pooja.patch("/me", { emergencyName: "Raj Pai", emergencyRelation: "Father", emergencyPhone: "9822054321", complete: true });
    expect(done.status).toBe(200);
    expect((await pooja.get("/me")).body.onboardingStatus).toBe("complete");
  });
});

describe("Day-to-day", () => {
  it("checks in at the office and out again", async () => {
    const inn = await mgr.post("/attendance/check-in", { mode: "office", lat: OFFICE.lat, lng: OFFICE.lng, accuracy: 20 });
    expect(inn.status).toBe(201);
    const out = await mgr.post("/attendance/check-out", { lat: OFFICE.lat, lng: OFFICE.lng, accuracy: 20 });
    expect(out.status).toBe(200);
    const today = await mgr.get("/attendance/today");
    expect(today.status).toBe(200);
  });

  it("applies for leave, cancels it, and the balance comes back", async () => {
    const types = (await emp.get("/leave/types")).body;
    const casual = (types.types ?? types).find((t: { code: string }) => t.code === "casual");
    const before = (await emp.get("/leave/balance")).body;
    const r = await emp.post("/leave", { leaveTypeId: casual.id, startDate: "2026-12-21", endDate: "2026-12-21", reason: "Family function" });
    expect(r.status).toBe(201);
    const cancel = await emp.post(`/leave/${r.body.id}/cancel`);
    expect(cancel.status).toBe(200);
    const after = (await emp.get("/leave/balance")).body;
    expect(after.available).toBe(before.available);
  });

  it("requests WFH, the manager approves, and a notification arrives", async () => {
    const r = await emp.post("/days", { kind: "wfh", dates: ["2026-12-15"], reason: "Plumber visit" });
    expect(r.status).toBe(201);
    const inbox = (await mgr.get("/approvals")).body;
    const item = (inbox.items ?? inbox).find((i: { userId?: string; requester?: { id: string } }) => (i.userId ?? i.requester?.id) === ids.emp);
    expect(item).toBeTruthy();
    const ok = await mgr.post(`/approvals/${item.kind === "leave" ? "leave" : "day"}/${item.id}/approve`, {});
    expect(ok.status).toBe(200);
    const notes = await emp.get("/notifications");
    expect(notes.status).toBe(200);
    const list = notes.body.notifications ?? notes.body.items ?? notes.body;
    expect(list.length).toBeGreaterThan(0);
    expect((await emp.post("/notifications/read", {})).status).toBe(200);
  });
});

describe("HR settings", () => {
  it("edits leave policy and an office location", async () => {
    const types = (await hr.get("/hr/leave-types")).body;
    const casual = (types.types ?? types).find((t: { code: string }) => t.code === "casual");
    expect((await hr.patch(`/hr/leave-types/${casual.id}`, { noticeDays: 5 })).status).toBe(200);
    expect((await hr.patch("/hr/leave-settings", { carryOverMax: 6 })).status).toBe(200);
    const locs = (await sa.get("/admin/locations")).body;
    const pune = (locs.locations ?? locs).find((l: { name: string }) => l.name === "Venxr Pune office");
    expect((await sa.patch(`/admin/locations/${pune.id}`, { radiusM: 150 })).status).toBe(200);
  });
});

describe("CSV import with employee IDs and managers", () => {
  it("uses the file's IDs, gives VNX numbers to blanks, marks managers, and reports clashes", async () => {
    const csv =
      "full_name,work_email,employee_id,designation,department,manager_email,is_manager,date_of_joining\n" +
      "Asha Iyer,asha.csv@venxr.tech,CSV-1,Lead,Ops,,yes,2026-01-05\n" +
      "Bina Rao,bina.csv@venxr.tech,,Analyst,Ops,asha.csv@venxr.tech,,2026-02-05\n" +
      "Chirag Das,chirag.csv@venxr.tech,CSV-1,Analyst,Ops,,no,2026-02-05\n" +
      "Dev Sen,dev.csv@venxr.tech,VX-777,Analyst,Ops,,no,2026-02-05\n";
    const r = await hr.upload("/hr/employees/import", "file", csv, "people.csv", "text/csv");
    expect(r.status).toBe(200);
    expect(r.body.created).toBe(2);
    expect(r.body.errors.map((e: { row: number; column: string }) => `${e.row}:${e.column}`)).toEqual(["4:employee_id", "5:employee_id"]);
    const asha = (await hr.get("/hr/employees?q=asha.csv")).body.employees[0];
    expect(asha.employeeCode).toBe("CSV-1");
    expect(asha.isManager).toBe(true);
    const bina = (await hr.get("/hr/employees?q=bina.csv")).body.employees[0];
    expect(bina.employeeCode).toMatch(/^VNX-\d{4}$/);
    // Re-importing without an ID keeps the existing one.
    const again = await hr.upload("/hr/employees/import", "file", "full_name,work_email,designation,department,date_of_joining\nAsha Iyer,asha.csv@venxr.tech,Lead,Ops,2026-01-05\n", "p.csv", "text/csv");
    expect(again.body.updated).toBe(1);
    expect((await hr.get("/hr/employees?q=asha.csv")).body.employees[0].employeeCode).toBe("CSV-1");
  });
});

describe("Org chart (M7)", () => {
  it("lists everyone active with their manager, and a profile shows the full reporting line", async () => {
    const org = await emp.get("/people/org");
    expect(org.status).toBe(200);
    const byEmail = new Map<string, { id: string; managerId: string | null }>(
      (await hr.get("/hr/employees?status=active")).body.employees.map((e: { email: string; id: string }) => [e.email, e]),
    );
    const esha = org.body.people.find((p: { id: string }) => p.id === ids.emp);
    expect(esha.managerId).toBe(ids.mgr);
    expect(org.body.people.length).toBeGreaterThanOrEqual(byEmail.size);
    const pooja = byEmail.get("pooja@venxr.tech")!;
    // Manav → Pooja; give Manav a manager to make a 3-level line.
    await hr.patch(`/hr/employees/${ids.mgr}`, { managerEmail: "sa@venxr.tech" });
    const prof = await emp.get(`/people/${pooja.id}`);
    expect(prof.body.chain.map((c: { name: string }) => c.name)).toEqual(["Sana Super", "Manav Manager"]);
    // Private fields stay hidden in the org data.
    expect(Object.keys(esha)).not.toContain("phone");
  });
});
