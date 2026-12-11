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
    const r = await emp.post("/days", { kind: "on_duty", dates: ["2026-12-15"], reason: "Client visit" });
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

  it("deletes locations: unused ones go, used ones are hidden, the last office stays", async () => {
    const list = async () => ((await sa.get("/admin/locations")).body.locations as { id: string; name: string; active: boolean; type: string }[]);
    const spare = (await sa.post("/admin/locations", { name: "Old test site", type: "client", address: "", lat: 19, lng: 72.8, radiusM: 100, active: false })).body;
    expect((await emp.del(`/admin/locations/${spare.id}`)).status).toBe(403);
    expect((await hr.del(`/admin/locations/${spare.id}`)).status).toBe(200); // HR can delete locations now
    expect((await list()).some((l) => l.id === spare.id)).toBe(false);
    expect((await pool.query("SELECT 1 FROM locations WHERE id = $1", [spare.id])).rowCount).toBe(0);

    const offices = (await list()).filter((l) => l.type === "office" && l.active);
    expect(offices.length).toBe(1);
    const last = await sa.del(`/admin/locations/${offices[0]!.id}`);
    expect(last.status).toBe(400);
    expect(last.body.code).toBe("LAST_OFFICE");

    // A second office makes the first deletable; it had check-ins, so it's hidden, not removed.
    const second = (await sa.post("/admin/locations", { name: "Venxr Pune office 2", type: "office", address: "", lat: 18.52, lng: 73.85, radiusM: 100, active: true })).body;
    await pool.query("UPDATE attendance_sessions SET location_id = $1 WHERE id = (SELECT id FROM attendance_sessions LIMIT 1)", [offices[0]!.id]);
    const used = (await pool.query("SELECT count(*)::int AS n FROM attendance_sessions WHERE location_id = $1", [offices[0]!.id])).rows[0].n;
    expect((await sa.del(`/admin/locations/${offices[0]!.id}`)).status).toBe(200);
    expect((await list()).some((l) => l.id === offices[0]!.id)).toBe(false);
    expect((await pool.query("SELECT 1 FROM locations WHERE id = $1", [offices[0]!.id])).rowCount).toBe(used > 0 ? 1 : 0);
    // Put things back for any later test.
    await pool.query("UPDATE locations SET deleted_at = NULL, active = true WHERE id = $1", [offices[0]!.id]);
    await sa.del(`/admin/locations/${second.id}`);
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

describe("Policy centre (M6)", () => {
  const pdf = (text: string) =>
    Buffer.from(
      `%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n` +
        `3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 144]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>endobj\n` +
        `4 0 obj<</Length ${text.length + 30}>>stream\nBT /F1 12 Tf 20 100 Td (${text}) Tj ET\nendstream endobj\n` +
        `5 0 obj<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF`,
    );

  it("lets HR upload a PDF; employees find it by words inside the PDF and read it", async () => {
    const r = await hr
      .upload("/hr/policies", "file", pdf("Economy class for trips under six hours"), "travel.pdf", "application/pdf")
      .field("title", "Travel policy").field("category", "Money").field("effectiveFrom", "2026-12-15");
    expect(r.status).toBe(201);
    expect(r.body.slug).toBe("travel-policy");
    expect(r.body.fileUrl).toMatch(/^\/files\//);
    const found = await emp.get("/policies?q=economy");
    expect(found.body.policies.map((p: { slug: string }) => p.slug)).toContain("travel-policy");
    const read = await emp.get("/policies/travel-policy");
    expect(read.body.version).toBe(1);
    expect(read.body.versions).toHaveLength(1);
  });

  it("refuses a file that isn't a PDF, and employees can't upload", async () => {
    const fake = await hr.upload("/hr/policies", "file", "hello", "x.pdf", "application/pdf").field("title", "Fake").field("category", "Misc").field("effectiveFrom", "2026-12-15");
    expect(fake.status).toBe(400);
    const emp1 = await emp.upload("/hr/policies", "file", pdf("x"), "x.pdf", "application/pdf").field("title", "Nope").field("category", "Misc").field("effectiveFrom", "2026-12-15");
    expect(emp1.status).toBe(403);
  });

  it("keeps the old version when a new one is uploaded, and tracks who has read it", async () => {
    expect((await emp.post("/policies/travel-policy/ack")).status).toBe(200);
    expect((await emp.get("/policies/travel-policy")).body.ackedAt).toBeTruthy();
    const v2 = await hr
      .upload("/hr/policies/travel-policy/versions", "file", pdf("Business class for trips over six hours"), "travel2.pdf", "application/pdf")
      .field("title", "Travel policy").field("category", "Money").field("effectiveFrom", "2027-01-01").field("note", "Business class for long trips");
    expect(v2.status).toBe(201);
    expect(v2.body.version).toBe(2);
    expect(v2.body.versions.map((v: { version: number }) => v.version)).toEqual([2, 1]);
    const old = await emp.get("/policies/travel-policy/versions/1");
    expect(old.body.effectiveFrom).toBe("2026-12-15");
    // Reading v1 doesn't count for v2.
    expect((await emp.get("/policies/travel-policy")).body.ackedAt).toBeNull();
    const reads = await hr.get("/policies".replace("/policies", "/hr/policies/travel-policy/reads"));
    expect(reads.body.version).toBe(2);
    // Employees were told about the update.
    const notes = (await emp.get("/notifications")).body.items.map((n: { title: string }) => n.title);
    expect(notes).toContain("Updated policy: Travel policy");
  });

  it("hides a policy from employees but not from HR", async () => {
    await hr.post("/hr/policies/travel-policy/visibility", { active: false });
    expect((await emp.get("/policies/travel-policy")).status).toBe(404);
    expect((await hr.get("/policies/travel-policy")).status).toBe(200);
    await hr.post("/hr/policies/travel-policy/visibility", { active: true });
  });
});

describe("Badges (M4)", () => {
  let badgeId = "";
  it("lets HR define a badge; employees can't", async () => {
    const r = await hr.post("/hr/badges", { name: "Data wizard", icon: "sparkle", description: "Made the numbers sing" });
    expect(r.status).toBe(201);
    badgeId = r.body.id;
    expect((await emp.post("/hr/badges", { name: "Nope" })).status).toBe(403);
    expect((await hr.post("/hr/badges", { name: "data WIZARD" })).status).toBe(409);
    const list = await emp.get("/badges");
    expect(list.body.badges.map((b: { name: string }) => b.name)).toContain("Data wizard");
  });

  it("lets a manager award someone in their line, shows it in the feed and on the profile", async () => {
    const r = await mgr.post("/badges/award", { badgeId, userId: ids.emp, citation: "Rebuilt the dashboard in a day" });
    expect(r.status).toBe(201);
    expect(r.body.status).toBe("awarded");
    const feed = await emp.get("/badges/feed");
    expect(feed.body.items[0]).toMatchObject({ userId: ids.emp, badgeName: "Data wizard", givenByName: "Manav Manager" });
    const mine = await emp.get(`/badges/of/${ids.emp}`);
    expect(mine.body.items).toHaveLength(1);
    const notes = (await emp.get("/notifications")).body.items.map((n: { title: string }) => n.title);
    expect(notes).toContain("You got the Data wizard badge");
  });

  it("turns an employee's award into a nomination the manager approves", async () => {
    // Esha nominates Pooja (who reports to Manav).
    const pooja = (await hr.get("/hr/employees?q=pooja")).body.employees[0];
    const r = await emp.post("/badges/award", { badgeId, userId: pooja.id, citation: "Helped me ship the release" });
    expect(r.body.status).toBe("nominated");
    expect((await emp.get("/badges/feed")).body.items.some((i: { userId: string }) => i.userId === pooja.id)).toBe(false);
    const inbox = await mgr.get("/badges/nominations");
    expect(inbox.body.items).toHaveLength(1);
    expect((await emp.post(`/badges/nominations/${r.body.id}/approve`)).status).toBe(403);
    expect((await mgr.post(`/badges/nominations/${r.body.id}/approve`)).status).toBe(200);
    expect((await emp.get("/badges/feed")).body.items[0].userId).toBe(pooja.id);
  });

  it("refuses self-awards and needs a citation; rejecting needs a comment", async () => {
    expect((await emp.post("/badges/award", { badgeId, userId: ids.emp, citation: "I'm great" })).status).toBe(400);
    expect((await hr.post("/badges/award", { badgeId, userId: ids.emp, citation: "" })).status).toBe(400);
    const r = await emp.post("/badges/award", { badgeId, userId: ids.mgr, citation: "Great manager all year" });
    // Manav's manager is Sana (set in the org test), so Sana decides.
    expect((await sa.post(`/badges/nominations/${r.body.id}/reject`, { comment: "" })).status).toBe(400);
    expect((await sa.post(`/badges/nominations/${r.body.id}/reject`, { comment: "Let's do this at year end" })).status).toBe(200);
  });
});

describe("Expense claims (M5)", () => {
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  const claim = (c: Client, amount: string, desc = "Cab to client office") =>
    c.upload("/expenses", "receipt", png, "receipt.png", "image/png")
      .field("category", "Local conveyance").field("amount", amount).field("spentOn", "2026-12-09").field("description", desc);
  let fin: Client;
  let claimId = "";

  beforeAll(async () => {
    await addUser({ email: "fin@venxr.tech", name: "Farah Finance" });
    await pool.query("UPDATE users SET is_finance = true WHERE email = 'fin@venxr.tech'");
    fin = await login("fin@venxr.tech");
  });

  it("submits with a receipt and routes to the manager; amounts keep paise", async () => {
    const r = await claim(emp, "452.50");
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ status: "submitted", amount: 452.5, category: "Local conveyance" });
    expect(r.body.receiptUrl).toMatch(/^\/files\//);
    claimId = r.body.id;
    expect((await emp.upload("/expenses", "receipt", png, "r.png", "image/png").field("category", "Food").field("amount", "-5").field("spentOn", "2026-12-09").field("description", "x lunch")).status).toBe(400);
    const noReceipt = await emp.post("/expenses", { category: "Food", amount: 100, spentOn: "2026-12-09", description: "Lunch" });
    expect(noReceipt.status).toBe(400);
    const inbox = await mgr.get("/expenses/inbox");
    expect(inbox.body.claims.map((c: { id: string }) => c.id)).toContain(claimId);
  });

  it("goes Submitted → Approved → Paid, with the right people at each step", async () => {
    expect((await fin.post(`/expenses/${claimId}/pay`, {})).status).toBe(409); // not approved yet
    expect((await emp.post(`/expenses/${claimId}/approve`)).status).toBe(403); // own claim
    expect((await mgr.post(`/expenses/${claimId}/approve`)).status).toBe(200);
    expect((await mgr.post(`/expenses/${claimId}/pay`, {})).status).toBe(403); // not finance
    const finInbox = await fin.get("/expenses/inbox");
    expect(finInbox.body.claims.map((c: { id: string }) => c.id)).toContain(claimId);
    expect((await fin.post(`/expenses/${claimId}/pay`, { reference: "UTR 99881" })).status).toBe(200);
    const mine = (await emp.get("/expenses/mine")).body.claims.find((c: { id: string }) => c.id === claimId);
    expect(mine).toMatchObject({ status: "paid", paymentRef: "UTR 99881", approvedByName: "Manav Manager", paidByName: "Farah Finance" });
    const notes = (await emp.get("/notifications")).body.items.map((n: { title: string }) => n.title);
    expect(notes).toContain("Your ₹452.5 claim is paid");
  });

  it("rejects with a reason, and lets people cancel a claim nobody has approved", async () => {
    const a = await claim(emp, "1200", "Team dinner");
    expect((await mgr.post(`/expenses/${a.body.id}/reject`, { comment: "" })).status).toBe(400);
    expect((await mgr.post(`/expenses/${a.body.id}/reject`, { comment: "Team dinners come from the team budget" })).status).toBe(200);
    const b = await claim(emp, "80", "Printouts");
    expect((await emp.post(`/expenses/${b.body.id}/cancel`)).status).toBe(200);
    expect((await emp.post(`/expenses/${claimId}/cancel`)).status).toBe(409);
  });

  it("gives Finance and HR every claim by month and status, with CSV", async () => {
    const all = await fin.get("/expenses/all?month=2026-12");
    expect(all.status).toBe(200);
    expect(all.body.totals.count).toBe(3);
    const paid = await hr.get("/expenses/all?month=2026-12&status=paid");
    expect(paid.body.claims).toHaveLength(1);
    expect((await emp.get("/expenses/all")).status).toBe(403);
    const csv = await fin.get("/expenses/all.csv?month=2026-12");
    expect(csv.status).toBe(200);
    expect(csv.text).toContain("452.50");
    expect(csv.text.split("\n")).toHaveLength(4);
  });
});

describe("Gmail API email format", () => {
  it("builds a valid two-part message with encoded non-ASCII text", async () => {
    const { buildMime } = await import("../src/lib/mailer");
    const m = buildMime("venxr.people@gmail.com", "rohan@venxr.tech", 'Rohan "R" Gupta', "Code · 123456", "Hi — 123456", "<b>123456</b>");
    expect(m).toContain('From: "Venxr People" <venxr.people@gmail.com>');
    // Without a sender address the From line is left for Gmail to fill in.
    expect(buildMime(null, "rohan@venxr.tech", "Rohan", "s", "t", "h")).not.toMatch(/^From:/m);
    expect(m).toContain('To: "Rohan R Gupta" <rohan@venxr.tech>');
    expect(m).toMatch(/Subject: =\?UTF-8\?B\?.+\?=/);
    expect(m.split("\r\n").filter((l) => l.startsWith("Content-Type: text/"))).toHaveLength(2);
  });
});

describe("The super-admin decides their own requests (no one is above them)", () => {
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

  it("sees and approves their own leave, WFH and expense claim", async () => {
    const types = (await sa.get("/leave/types")).body;
    const casual = (types.types ?? types).find((t: { code: string }) => t.code === "casual");
    const leave = await sa.post("/leave", { leaveTypeId: casual.id, startDate: "2026-12-23", endDate: "2026-12-23", reason: "School function" });
    expect(leave.status).toBe(201);
    const wfh = await sa.post("/days", { kind: "wfh", dates: ["2026-12-22"], reason: "Plumber visit" });
    expect(wfh.status).toBe(201);
    const claim = await sa.upload("/expenses", "receipt", png, "r.png", "image/png")
      .field("category", "Travel").field("amount", "450").field("spentOn", "2026-12-09").field("description", "Cab to site");
    expect(claim.status).toBe(201);

    const inbox = (await sa.get("/approvals")).body.items as { id: string; userId: string }[];
    expect(inbox.some((i) => i.id === leave.body.id && i.userId === ids.sa)).toBe(true);
    expect(inbox.some((i) => i.id === wfh.body.groupId)).toBe(true);
    expect((await sa.get("/expenses/inbox")).body.claims.some((c: { id: string }) => c.id === claim.body.id)).toBe(true);

    expect((await sa.post(`/approvals/leave/${leave.body.id}/approve`)).status).toBe(200);
    expect((await sa.post(`/approvals/day/${wfh.body.groupId}/approve`)).status).toBe(200);
    expect((await sa.post(`/expenses/${claim.body.id}/approve`)).status).toBe(200);
    const { rows } = await pool.query("SELECT status FROM leave_requests WHERE id = $1", [leave.body.id]);
    expect(rows[0].status).toBe("approved");
  });

  it("HR still can't approve their own request; it goes to someone else", async () => {
    const wfh = await hr.post("/days", { kind: "wfh", dates: ["2026-12-24"], reason: "Home repairs" });
    expect(wfh.status).toBe(201);
    expect(((await hr.get("/approvals")).body.items as { id: string }[]).some((i) => i.id === wfh.body.groupId)).toBe(false);
    expect((await hr.post(`/approvals/day/${wfh.body.groupId}/approve`)).status).toBe(403);
    expect((await sa.post(`/approvals/day/${wfh.body.groupId}/approve`)).status).toBe(200);
  });
});

describe("Office hours come from the database", () => {
  it("returns the 10 AM to 7 PM shift on Home and Team", async () => {
    expect((await emp.get("/attendance/today")).body.shift).toEqual({ start: "10:00", end: "19:00" });
    expect((await mgr.get("/team/today")).body.shift).toEqual({ start: "10:00", end: "19:00" });
    await pool.query("UPDATE work_settings SET shift_start = '09:30', shift_end = '18:30'");
    expect((await emp.get("/attendance/today")).body.shift).toEqual({ start: "09:30", end: "18:30" });
    await pool.query("UPDATE work_settings SET shift_start = '10:00', shift_end = '19:00'");
  });
});

describe("New employee leave: worked out from the joining date, manual only lower", () => {
  const person = (email: string, joiningDate: string, extra: object = {}) => ({
    name: "New Joiner", email, designation: "Analyst", department: "Media", joiningDate,
    employmentType: "full_time", role: "employee", ...extra,
  });

  it("previews the rest of the year up front (2 a month left, 1 for an intern), and Women Wellness by gender", async () => {
    const feb = (await hr.get("/hr/leave-preview?joiningDate=2027-02-01&gender=female")).body;
    expect(feb).toMatchObject({ leave: 4, months: 2, perYear: 24, womensHealthPerMonth: 2 });
    const dec = (await hr.get("/hr/leave-preview?joiningDate=2026-12-10&gender=male")).body;
    expect(dec).toMatchObject({ leave: 8, womensHealthPerMonth: 0 });
    const intern = (await hr.get("/hr/leave-preview?joiningDate=2026-12-10&employmentType=intern")).body;
    expect(intern).toMatchObject({ leave: 4, perYear: 12 });
  });

  it("refuses a manual balance above the worked-out one and saves a lower one", async () => {
    const high = await hr.post("/hr/employees", person("feb.high@venxr.tech", "2027-02-01", { leaveBalanceToday: 5 }));
    expect(high.status).toBe(400);
    expect(high.body.code).toBe("BALANCE_TOO_HIGH");
    expect(high.body.details.fields.leaveBalanceToday).toMatch(/4 days/);

    const low = await hr.post("/hr/employees", person("feb.low@venxr.tech", "2027-02-01", { leaveBalanceToday: 1 }));
    expect(low.status).toBe(201);
    const { rows } = await pool.query("SELECT sum(delta)::float AS delta FROM leave_adjustments a JOIN users u ON u.id = a.user_id WHERE u.email = 'feb.low@venxr.tech'");
    expect(rows[0].delta).toBe(-3);

    const auto = await hr.post("/hr/employees", person("feb.auto@venxr.tech", "2027-02-01"));
    expect(auto.status).toBe(201);
    const { rows: none } = await pool.query("SELECT 1 FROM leave_adjustments a JOIN users u ON u.id = a.user_id WHERE u.email = 'feb.auto@venxr.tech'");
    expect(none).toHaveLength(0);
  });

  it("applies the same cap to CSV uploads", async () => {
    const csv = "full_name,work_email,designation,department,date_of_joining,leave_balance_today\n" +
      "Too Many,too.many@venxr.tech,Analyst,Media,2027-02-01,6\n";
    const r = await hr.upload("/hr/employees/import?dryRun=1", "file", csv, "c.csv", "text/csv");
    expect(r.body.errors[0]).toMatchObject({ column: "leave_balance_today" });
    expect(r.body.errors[0].fix).toMatch(/4 or less/);
  });
});

describe("Leave-type configurator (HR)", () => {
  let id = "";
  it("creates a type with its own allowance, for chosen employment types, and people can use it", async () => {
    const r = await hr.post("/hr/leave-types", {
      name: "Mental health", quotaDays: 2, frequency: "yearly", employmentTypes: ["full_time", "part_time", "contract"],
      genders: null, afterProbation: false, noticeDays: 0, maxDays: 2, halfDayAllowed: false,
    });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ name: "Mental health", quotaDays: 2, frequency: "yearly", employmentTypes: ["full_time", "part_time", "contract"] });
    id = r.body.id;
    expect((await hr.post("/hr/leave-types", { name: "mental health", quotaDays: 1, frequency: "monthly", employmentTypes: ["full_time"] })).status).toBe(409);

    const before = (await emp.get("/leave/overview")).body;
    const mh = before.types.find((t: { id: string }) => t.id === id);
    expect(mh.own).toMatchObject({ left: 2, of: 2, word: "this year" });
    const shared = before.balance.available;

    const ok = await emp.post("/leave", { leaveTypeId: id, startDate: "2026-12-28", endDate: "2026-12-29", reason: "Rest days" });
    expect(ok.status).toBe(201);
    const after = (await emp.get("/leave/overview")).body;
    expect(after.types.find((t: { id: string }) => t.id === id).own.left).toBe(0);
    expect(after.balance.available).toBe(shared); // the shared balance doesn't move
    const more = await emp.post("/leave/quote", { leaveTypeId: id, startDate: "2027-01-04", endDate: "2027-01-04" });
    expect(more.status).toBe(400);
    expect(more.body.message).toMatch(/mental health/i);
    await emp.post(`/leave/${ok.body.id}/cancel`);
  });

  it("hides a type from people it isn't for (employment type, gender)", async () => {
    await pool.query("UPDATE users SET employment_type = 'intern' WHERE id = $1", [ids.emp]);
    expect((await emp.get("/leave/overview")).body.types.some((t: { id: string }) => t.id === id)).toBe(false);
    const q = await emp.post("/leave/quote", { leaveTypeId: id, startDate: "2027-01-04", endDate: "2027-01-04" });
    expect(q.body.code).toBe("NOT_ELIGIBLE");
    await pool.query("UPDATE users SET employment_type = 'full_time' WHERE id = $1", [ids.emp]);
    const pat = await hr.post("/hr/leave-types", { name: "Paternity", quotaDays: 10, frequency: "yearly", employmentTypes: ["full_time"], genders: ["male"], noticeDays: 7 });
    expect(pat.status).toBe(201);
    expect((await emp.get("/leave/overview")).body.types.some((t: { name: string }) => t.name === "Paternity")).toBe(false); // emp is female
  });

  it("supports quarterly, half-yearly and monthly allowances, and minimum notice", async () => {
    const q = await hr.post("/hr/leave-types", { name: "Study", quotaDays: 1.5, frequency: "quarterly", employmentTypes: ["full_time"], noticeDays: 5, halfDayAllowed: true });
    expect(q.status).toBe(201);
    const early = await emp.post("/leave/quote", { leaveTypeId: q.body.id, startDate: "2026-12-11", endDate: "2026-12-11" });
    expect(early.body.code).toBe("NOTICE");
    const t = (await emp.get("/leave/overview")).body.types.find((x: { id: string }) => x.id === q.body.id);
    expect(t.own).toMatchObject({ of: 1.5, word: "this quarter", periodEnd: "2026-12-31" });
    expect((await hr.patch(`/hr/leave-types/${q.body.id}`, { frequency: "half_yearly" })).body.frequency).toBe("half_yearly");
    expect((await hr.patch(`/hr/leave-types/${q.body.id}`, { quotaDays: null })).status).toBe(400); // days and how often go together
  });

  it("deletes: an unused type is removed, a used one is hidden but history keeps its name", async () => {
    const unused = (await hr.post("/hr/leave-types", { name: "Birthday", quotaDays: 1, frequency: "yearly", employmentTypes: ["full_time"] })).body;
    const d1 = await hr.del(`/hr/leave-types/${unused.id}`);
    expect(d1.body).toMatchObject({ ok: true, removed: true });
    expect((await pool.query("SELECT 1 FROM leave_types WHERE id = $1", [unused.id])).rowCount).toBe(0);

    const d2 = await hr.del(`/hr/leave-types/${id}`); // Mental health has a (cancelled) request
    expect(d2.body).toMatchObject({ ok: true, removed: false });
    expect((await hr.get("/hr/leave-types")).body.types.some((t: { id: string }) => t.id === id)).toBe(false);
    expect((await pool.query("SELECT name FROM leave_types WHERE id = $1", [id])).rows[0].name).toBe("Mental health");
    expect((await emp.del(`/hr/leave-types/${unused.id}`)).status).toBe(403);
  });
});

describe("Everyone's attendance for HR and the super-admin", () => {
  it("lists everyone, with leave and approved WFH, only for HR", async () => {
    const r = await sa.get(`/team/attendance?date=2026-12-10&all=1`);
    expect(r.status).toBe(200);
    expect(r.body.rows.length).toBeGreaterThanOrEqual(4);
    expect(r.body.rows.some((x: { id: string }) => x.id === ids.sa)).toBe(true); // includes themselves with all=1
    expect(r.body.rows[0]).toHaveProperty("approvedDay");
    expect(r.body.rows[0]).toHaveProperty("leaveType");
    expect((await emp.get(`/team/attendance?date=2026-12-10&all=1`)).status).toBe(403);
  });
});

describe("Official policy PDFs", () => {
  it("imports both PDFs into the Policy centre once, as new versions with searchable text", async () => {
    const { importOfficialPolicies } = await import("../src/seed/officialPolicies");
    await importOfficialPolicies(() => {});
    await importOfficialPolicies(() => {}); // second run changes nothing
    const leave = (await emp.get("/policies/leave-policy")).body;
    expect(leave).toMatchObject({ title: "Employee Leave Policy", effectiveFrom: "2026-11-26" });
    expect(leave.fileUrl).toBeTruthy();
    const wfh = (await emp.get("/policies/wfh-policy")).body;
    expect(wfh.title).toBe("Work From Home (WFH) Policy");
    expect(wfh.versions.filter((v: { title: string }) => v.title === "Work From Home (WFH) Policy")).toHaveLength(1);
    const found = (await emp.get("/policies?q=Women%20Wellness")).body.policies;
    expect(found.some((p: { slug: string }) => p.slug === "wfh-policy")).toBe(true);
  });
});

describe("Fixed Wednesday WFH and swaps (WFH Policy 2.1)", () => {
  it("lets anyone check in from anywhere on a Wednesday, unless they swapped it", async () => {
    const { setNow } = await import("../src/lib/clock");
    await addUser({ email: "rohan@venxr.tech", name: "Rohan Two", manager: "mgr@venxr.tech", gender: "male" });
    const emp2 = await login("rohan@venxr.tech");
    await emp2.post("/attendance/consent", { version: 1 });
    // Swap Wed 16 Dec for Mon 14 Dec; the manager approves.
    const swap = await emp2.post("/days", { kind: "wed_swap", dates: ["2026-12-14"], reason: "Client visit on Wednesday" });
    expect(swap.status).toBe(201);
    expect((await emp2.post("/days", { kind: "wed_swap", dates: ["2026-12-15"], reason: "Again" })).body.code).toBe("ALREADY_SWAPPED");
    expect((await mgr.post(`/approvals/day/${swap.body.groupId}/approve`)).status).toBe(200);
    try {
      setNow(new Date("2026-12-14T04:30:00Z")); // Monday 10 AM IST: the swapped day
      const mon = await emp2.post("/attendance/check-in", { mode: "wfh", lat: 19.07, lng: 72.87, accuracy: 30 });
      expect(mon.status).toBe(201);
      await emp2.post("/attendance/check-out", { lat: 19.07, lng: 72.87, accuracy: 30 });
      setNow(new Date("2026-12-16T04:30:00Z")); // Wednesday: swapped away, so office only
      expect((await emp2.post("/attendance/check-in", { mode: "wfh", lat: 19.07, lng: 72.87, accuracy: 30 })).status).toBe(403);
      const today = (await emp.get("/attendance/today")).body; // emp didn't swap: Wednesday WFH
      expect(today).toMatchObject({ approvedDay: "wfh", wfhWhy: "wednesday" });
      const wed = await emp.post("/attendance/check-in", { mode: "wfh", lat: 19.07, lng: 72.87, accuracy: 30 });
      expect(wed.status).toBe(201);
      await emp.post("/attendance/check-out", { lat: 19.07, lng: 72.87, accuracy: 30 });
    } finally {
      setNow(new Date("2026-12-10T04:00:00Z"));
    }
  });
});

describe("Leave types from the Leave Policy", () => {
  it("has mental health (after probation, not interns), maternity / paternity by gender, and unpaid only once earned leave is used", async () => {
    const types = (await hr.get("/hr/leave-types")).body.types as { code: string; name: string }[];
    expect(types.map((t) => t.code)).toEqual(expect.arrayContaining(["casual", "sick", "mental_health", "maternity", "paternity", "unpaid"]));
    expect(types.find((t) => t.code === "casual")!.name).toBe("Earned leave");
    const mine = ((await emp.get("/leave/overview")).body.types as { code: string }[]).map((t) => t.code);
    expect(mine).toContain("maternity"); // emp is female
    expect(mine).not.toContain("paternity");
    const unpaid = types.find((t) => t.code === "unpaid") as unknown as { id: string };
    const r = await emp.post("/leave/quote", { leaveTypeId: unpaid.id, startDate: "2026-12-11", endDate: "2026-12-11" });
    expect(r.body.code).toBe("USE_EARNED_FIRST");
  });
});
