// Production hardening: retry safety, admin-account protection, email domains,
// PRD contract endpoints and the sick-certificate deadline.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { pool } from "../src/db/pool";
import { setNow } from "../src/lib/clock";
import { OFFICE, activateOffice, addUser, app, login, resetDb } from "./helpers";

const NOW = new Date("2026-12-10T04:00:00Z"); // Thu 10 Dec 2026, 9:30 AM IST
type Client = Awaited<ReturnType<typeof login>>;
let superadmin: Client, hr: Client, mgr: Client, emp: Client;
const ids: Record<string, string> = {};

beforeAll(async () => {
  setNow(NOW);
  await resetDb();
  await activateOffice();
  ids.sa = await addUser({ email: "sa@venxr.tech", name: "Sana Super", role: "superadmin" });
  ids.hr = await addUser({ email: "hr@venanalytics.io", name: "Hema HR", role: "hr" });
  ids.hr2 = await addUser({ email: "hr2@venanalytics.io", name: "Harsh HR", role: "hr" });
  ids.mgr = await addUser({ email: "mgr@venxr.tech", name: "Manav Manager" });
  ids.emp = await addUser({ email: "emp@venxr.tech", name: "Esha Employee", manager: "mgr@venxr.tech", gender: "female" });
  [superadmin, hr, mgr, emp] = await Promise.all(
    ["sa@venxr.tech", "hr@venanalytics.io", "mgr@venxr.tech", "emp@venxr.tech"].map((e) => login(e)),
  );
});

afterAll(async () => {
  setNow(null);
  await pool.end();
});

const withKey = (c: Client, url: string, key: string, body: object) =>
  request(app).post(url).set("Authorization", `Bearer ${c.token}`).set("Idempotency-Key", key).send(body);

describe("Retry safety (PRD §9)", () => {
  it("returns the first check-in when the same tap is retried", async () => {
    const body = { mode: "office", lat: OFFICE.lat, lng: OFFICE.lng, accuracy: 20 };
    const first = await withKey(emp, "/attendance/check-in", "tap-1", body);
    expect(first.status).toBe(201);
    const retry = await withKey(emp, "/attendance/check-in", "tap-1", body);
    expect(retry.status).toBe(200);
    expect(retry.body.id).toBe(first.body.id);
    // A new tap (new key) is still blocked.
    const again = await withKey(emp, "/attendance/check-in", "tap-2", body);
    expect(again.status).toBe(409);
  });

  it("handles parallel retries of one tap as one check-out", async () => {
    setNow(new Date(NOW.getTime() + 60 * 60_000));
    const tries = await Promise.all([1, 2, 3].map(() => withKey(emp, "/attendance/check-out", "out-1", {})));
    expect(tries.every((t) => t.status === 200)).toBe(true);
    expect(new Set(tries.map((t) => t.body.id)).size).toBe(1);
    expect(tries[0].body.minutes).toBe(60);
    setNow(NOW);
  });

  it("rejects a malformed key", async () => {
    const r = await withKey(emp, "/attendance/check-out", "bad key with spaces", {});
    expect(r.status).toBe(400);
  });

  it("treats a repeated approve by the same person as success", async () => {
    const made = await emp.post("/days", { kind: "on_duty", dates: ["2026-12-14"], reason: "Client visit" });
    expect(made.status).toBe(201);
    const a = await mgr.post(`/approvals/day/${made.body.groupId}/approve`);
    const b = await mgr.post(`/approvals/day/${made.body.groupId}/approve`);
    expect([a.status, b.status]).toEqual([200, 200]);
    // A different decision, or a different person, still conflicts.
    expect((await mgr.post(`/approvals/day/${made.body.groupId}/reject`, { comment: "Changed my mind" })).status).toBe(409);
    const hrTry = await hr.post(`/approvals/day/${made.body.groupId}/approve`);
    expect(hrTry.status).toBe(409);
    expect(hrTry.body.message).toBe("Already approved by Manav Manager.");
  });
});

describe("Admin accounts are protected", () => {
  it("lets HR show a login code only for employees", async () => {
    expect((await hr.post(`/hr/employees/${ids.emp}/login-code`)).status).toBe(200);
    expect((await hr.post(`/hr/employees/${ids.sa}/login-code`)).status).toBe(403);
    expect((await hr.post(`/hr/employees/${ids.hr2}/login-code`)).status).toBe(403);
    expect((await hr.post(`/hr/employees/${ids.hr}/login-code`)).status).toBe(403);
    expect((await superadmin.post(`/hr/employees/${ids.hr2}/login-code`)).status).toBe(200);
  });

  it("stops HR from changing another admin's email", async () => {
    const r = await hr.patch(`/hr/employees/${ids.hr2}`, { email: "takeover@venxr.tech" });
    expect(r.status).toBe(403);
  });
});

describe("First login", () => {
  it("always has sahil@venxr.tech as a super-admin who can log in", async () => {
    const { rows } = await pool.query("SELECT role FROM users WHERE email = 'sahil@venxr.tech'");
    expect(rows[0].role).toBe("superadmin");
    const sahil = await login("sahil@venxr.tech");
    const me = await sahil.get("/me");
    expect(me.body.isSuperadmin).toBe(true);
    expect((await sahil.get("/admin/locations")).status).toBe(200);
  });
});

describe("Only allowed email domains", () => {
  it("refuses other domains in the form, accepts @gmail.com", async () => {
    const r = await hr.post("/hr/employees", {
      name: "Yash Yahoo", email: "yash@yahoo.com", designation: "Analyst", department: "Media",
      joiningDate: "2026-11-02", employmentType: "full_time", role: "employee",
    });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe("EMAIL_DOMAIN");
    const ok = await hr.post("/hr/employees", {
      name: "Gita Rao", email: "gita@venanalytics.io", designation: "Analyst", department: "Media",
      joiningDate: "2026-11-02", employmentType: "full_time", role: "employee",
    });
    expect(ok.status).toBe(201);
    const gmail = await hr.post("/hr/employees", {
      name: "Gita Gmail", email: "gita.gmail@gmail.com", designation: "Analyst", department: "Media",
      joiningDate: "2026-11-02", employmentType: "full_time", role: "employee",
    });
    expect(gmail.status).toBe(201);
    const { rows } = await pool.query("SELECT email FROM users WHERE email = 'gita.gmail@gmail.com'");
    expect(rows).toHaveLength(1);
  });

  it("reports other domains as bad CSV rows", async () => {
    const csv = "name,email,designation,department,joining_date\nAmit Shah,amit@venxr.tech,Analyst,Media,2026-01-05\nOut Sider,out@yahoo.com,Analyst,Media,2026-01-05\n";
    const r = await hr.upload("/hr/employees/import", "file", csv, "p.csv", "text/csv");
    expect(r.body.created).toBe(1);
    expect(r.body.errors[0]).toMatchObject({ row: 3, email: "out@yahoo.com" });
  });
});

describe("PRD contract endpoints", () => {
  it("serves balance, types and active locations", async () => {
    const b = await emp.get("/leave/balance");
    expect(b.status).toBe(200);
    expect(typeof b.body.available).toBe("number");
    const t = await emp.get("/leave/types");
    const codes = t.body.types.map((x: { code: string }) => x.code);
    expect(codes.slice(0, 2)).toEqual(["casual", "sick"]);
    expect(codes).toContain("unpaid");
    const l = await emp.get("/locations");
    expect(l.body.locations).toHaveLength(1);
    expect(l.body.locations[0].name).toBe("Venxr Pune office");
  });
});

describe("Sick-leave certificate deadline", () => {
  it("flags a missing certificate as overdue after 2 days", async () => {
    const types = (await emp.get("/leave/types")).body.types;
    const sick = types.find((x: { code: string }) => x.code === "sick").id;
    const r = await emp.post("/leave", { leaveTypeId: sick, startDate: "2026-12-07", endDate: "2026-12-11", half: "none", reason: "Viral fever" });
    expect(r.status).toBe(201);
    let mine = (await emp.get("/leave/mine")).body[0];
    expect(mine.documentNeeded).toBe(true);
    expect(mine.documentDueDate).toBe("2026-12-12");
    expect(mine.documentOverdue).toBe(false);
    setNow(new Date("2026-12-13T05:00:00Z"));
    mine = (await emp.get("/leave/mine")).body[0];
    expect(mine.documentOverdue).toBe(true);
    const inbox = (await mgr.get("/approvals")).body.items.find((i: { kind: string }) => i.kind === "leave");
    expect(inbox.documentOverdue).toBe(true);
    setNow(NOW);
  });
});
