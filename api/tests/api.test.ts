// End-to-end API tests against a real Postgres, following the build PRD's acceptance criteria.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { pool } from "../src/db/pool";
import { setNow } from "../src/lib/clock";
import { demoCsv } from "../src/seed/demo";
import { OFFICE, activateOffice, addUser, app, login, resetDb } from "./helpers";

// Thursday 10 Dec 2026, 9:30 AM IST
const NOW = new Date("2026-12-10T04:00:00Z");
type Client = Awaited<ReturnType<typeof login>>;
let hr: Client, ceo: Client, mgr: Client, emp: Client, emp2: Client, other: Client;
const ids: Record<string, string> = {};
let casualId = "";
let sickId = "";

beforeAll(async () => {
  setNow(NOW);
  await resetDb();
  await activateOffice();
  ids.hr = await addUser({ email: "hr@venxr.tech", name: "Hema HR", role: "hr" });
  ids.ceo = await addUser({ email: "ceo@venxr.tech", name: "Chandra CEO" });
  ids.mgr = await addUser({ email: "mgr@venxr.tech", name: "Manav Manager", manager: "ceo@venxr.tech" });
  ids.emp = await addUser({ email: "emp@venxr.tech", name: "Priya Employee", manager: "mgr@venxr.tech", gender: "female" });
  ids.emp2 = await addUser({ email: "emp2@venxr.tech", name: "Rohan Employee", manager: "mgr@venxr.tech", gender: "male" });
  ids.other = await addUser({ email: "other@venxr.tech", name: "Omar Other", manager: "ceo@venxr.tech" });
  [hr, ceo, mgr, emp, emp2, other] = await Promise.all(
    ["hr", "ceo", "mgr", "emp", "emp2", "other"].map((n) => login(`${n}@venxr.tech`)),
  );
  const types = (await emp.get("/leave/overview")).body.types;
  casualId = types.find((t: { code: string }) => t.code === "casual").id;
  sickId = types.find((t: { code: string }) => t.code === "sick").id;
});

afterAll(async () => {
  setNow(null);
  await pool.end();
});

describe("US1 login", () => {
  it("refuses an email HR hasn't added", async () => {
    const r = await request(app).post("/auth/otp/request").send({ email: "stranger@gmail.com" });
    expect(r.status).toBe(404);
    expect(r.body.message).toBe("Your account isn't set up yet. Ask HR to add you.");
  });

  it("counts down wrong codes", async () => {
    const r1 = await request(app).post("/auth/otp/request").send({ email: "ceo@venxr.tech" });
    expect(r1.status).toBe(200);
    const wrong = r1.body.devCode === "000000" ? "111111" : "000000";
    const r2 = await request(app).post("/auth/otp/verify").send({ email: "ceo@venxr.tech", code: wrong });
    expect(r2.status).toBe(400);
    expect(r2.body.message).toMatch(/4 tries left/);
  });

  it("rotates refresh tokens and blocks a replayed one", async () => {
    const r1 = await request(app).post("/auth/refresh").send({ refreshToken: emp.refreshToken });
    expect(r1.status).toBe(200);
    const replay = await request(app).post("/auth/refresh").send({ refreshToken: emp.refreshToken });
    expect(replay.status).toBe(401);
    // Replay signs the person out everywhere, including the new token.
    const r2 = await request(app).post("/auth/refresh").send({ refreshToken: r1.body.refreshToken });
    expect(r2.status).toBe(401);
  });

  it("rejects a missing or forged token", async () => {
    expect((await request(app).get("/me")).status).toBe(401);
    expect((await request(app).get("/me").set("Authorization", "Bearer forged.token.here")).status).toBe(401);
  });
});

describe("Roles are enforced on the server", () => {
  it("blocks employees from HR and admin routes", async () => {
    expect((await emp.get("/hr/employees")).status).toBe(403);
    expect((await emp.get("/admin/locations")).status).toBe(403);
    expect((await hr.get("/admin/locations")).status).toBe(200); // HR manages locations too
    expect((await hr.patch(`/admin/users/${ids.emp}/role`, { role: "hr" })).status).toBe(403); // roles: super-admin only
  });

  it("gives team views to managers only, for their reporting line", async () => {
    expect((await emp.get("/team/today")).status).toBe(403);
    const r = await mgr.get("/team/today");
    expect(r.status).toBe(200);
    const names = r.body.people.map((p: { name: string }) => p.name).sort();
    expect(names).toEqual(["Priya Employee", "Rohan Employee"]);
    // The CEO sees the whole line below them, at every level.
    const c = await ceo.get("/team/today");
    expect(c.body.people).toHaveLength(4);
  });

  it("hides private profile fields from colleagues", async () => {
    const asColleague = await emp2.get(`/people/${ids.emp}`);
    expect(asColleague.body.gender).toBeUndefined();
    const asHR = await hr.get(`/people/${ids.emp}`);
    expect(asHR.body.gender).toBe("female");
  });
});

describe("US4/US5 GPS attendance", () => {
  it("refuses weak GPS", async () => {
    const r = await emp2.post("/attendance/check-in", { mode: "office", lat: OFFICE.lat, lng: OFFICE.lng, accuracy: 250 });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe("WEAK_GPS");
  });

  it("refuses a check-in outside the geofence, saying how far", async () => {
    const r = await emp2.post("/attendance/check-in", { mode: "office", lat: OFFICE.lat + 0.00306, lng: OFFICE.lng, accuracy: 20 });
    expect(r.status).toBe(400);
    expect(r.body.message).toBe("You're 340 m from Venxr Pune office. Move closer or request WFH.");
  });

  it("refuses WFH check-in without approved WFH", async () => {
    const r = await emp2.post("/attendance/check-in", { mode: "wfh", lat: 19, lng: 72.8, accuracy: 20 });
    expect(r.status).toBe(403);
  });

  it("checks in inside the geofence and blocks a second check-in", async () => {
    const r = await emp2.post("/attendance/check-in", { mode: "office", lat: OFFICE.lat + 0.0005, lng: OFFICE.lng, accuracy: 30 });
    expect(r.status).toBe(201);
    const again = await emp2.post("/attendance/check-in", { mode: "office", lat: OFFICE.lat, lng: OFFICE.lng, accuracy: 30 });
    expect(again.status).toBe(409);
    expect(again.body.message).toBe("You're already checked in since 9:30 AM.");
  });

  it("counts minutes to check-out exactly", async () => {
    setNow(new Date(NOW.getTime() + (8 * 60 + 15) * 60_000)); // 8h 15m later
    const r = await emp2.post("/attendance/check-out", { lat: 19, lng: 72.8, accuracy: 40 }); // anywhere
    expect(r.status).toBe(200);
    expect(r.body.minutes).toBe(495);
    setNow(NOW);
  });

  it("lets only one of many simultaneous check-ins through", async () => {
    const tries = await Promise.all(
      Array.from({ length: 6 }, () => other.post("/attendance/check-in", { mode: "office", lat: OFFICE.lat, lng: OFFICE.lng, accuracy: 15 })),
    );
    expect(tries.filter((t) => t.status === 201)).toHaveLength(1);
    expect(tries.filter((t) => t.status === 409)).toHaveLength(5);
  });
});

describe("US7/US8 leave", () => {
  it("works out the balance: 2 credited each month plus carry-over (Leave Policy)", async () => {
    // Joined Jan 2025: 3 carried into April 2026, plus 9 months x 2 credited by December = 21
    const r = await emp.get("/leave/overview");
    expect(r.body.balance.carriedOver).toBe(3);
    expect(r.body.balance.available).toBe(21);
  });

  it("needs a week's notice for earned leave of 3 or more days, not for shorter", async () => {
    const r = await emp.post("/leave/quote", { leaveTypeId: casualId, startDate: "2026-12-14", endDate: "2026-12-16" });
    expect(r.status).toBe(400);
    expect(r.body.message).toBe("Earned leave of 3 or more days needs 7 days' notice. The earliest start is 17 Dec.");
    expect((await emp.post("/leave/quote", { leaveTypeId: casualId, startDate: "2026-12-11", endDate: "2026-12-11" })).status).toBe(200);
  });

  it("allows half days only for earned leave", async () => {
    expect((await emp.post("/leave/quote", { leaveTypeId: casualId, startDate: "2026-12-11", endDate: "2026-12-11", half: "first" })).body.days).toBe(0.5);
    const r = await emp.post("/leave/quote", { leaveTypeId: sickId, startDate: "2026-12-11", endDate: "2026-12-11", half: "first" });
    expect(r.body.code).toBe("NO_HALF_DAY");
  });

  it("asks for a document for sick leave over 3 days", async () => {
    const r = await emp.post("/leave/quote", { leaveTypeId: sickId, startDate: "2026-12-14", endDate: "2026-12-17" });
    expect(r.status).toBe(200);
    expect(r.body.days).toBe(4);
    expect(r.body.documentRequired).toBe(true);
  });

  let leaveId = "";
  it("creates a request routed to the direct manager", async () => {
    const r = await emp.post("/leave", { leaveTypeId: casualId, startDate: "2026-12-17", endDate: "2026-12-18", reason: "Family function" });
    expect(r.status).toBe(201);
    expect(r.body.days).toBe(2);
    leaveId = r.body.id;
    const inbox = await mgr.get("/approvals");
    expect(inbox.body.items.map((i: { id: string }) => i.id)).toContain(leaveId);
    expect((await other.get("/approvals")).body.items).toHaveLength(0);
  });

  it("holds pending days and blocks overlaps", async () => {
    const o = await emp.get("/leave/overview");
    expect(o.body.balance.held).toBe(2);
    expect(o.body.balance.available).toBe(19);
    const r = await emp.post("/leave", { leaveTypeId: sickId, startDate: "2026-12-18", endDate: "2026-12-18", reason: "Unwell today" });
    expect(r.status).toBe(409);
    expect(r.body.message).toBe("You already have leave on 18 Dec.");
  });

  it("needs a comment to reject, and only the approver or HR can decide", async () => {
    expect((await mgr.post(`/approvals/leave/${leaveId}/reject`, {})).status).toBe(400);
    expect((await other.post(`/approvals/leave/${leaveId}/approve`)).status).toBe(403);
    expect((await emp.post(`/approvals/leave/${leaveId}/approve`)).status).toBe(403);
  });

  it("approves in one tap, notifies, and the second decision loses", async () => {
    // HR can't decide a fresh request in the manager's queue (only once it's stuck for 3 working days).
    const early = await hr.post(`/approvals/leave/${leaveId}/reject`, { comment: "Not now" });
    expect(early.status).toBe(403);
    const ok = await mgr.post(`/approvals/leave/${leaveId}/approve`);
    expect(ok.status).toBe(200);
    // A retry of the same tap is safe; a different decision afterwards loses and names who decided.
    expect((await mgr.post(`/approvals/leave/${leaveId}/approve`)).status).toBe(200);
    const loser = await mgr.post(`/approvals/leave/${leaveId}/reject`, { comment: "Clash" });
    expect(loser.status).toBe(409);
    expect(loser.body.message).toMatch(/^Already approved by /);
    const late = await hr.post(`/approvals/leave/${leaveId}/reject`, { comment: "Too late" });
    expect(late.status).toBe(409);
    expect(late.body.message).toMatch(/^Already approved by Manav/);
    const notes = await emp.get("/notifications");
    expect(notes.body.items[0].title).toBe("Your earned leave was approved");
    const o = await emp.get("/leave/overview");
    expect(o.body.balance.used).toBe(2);
    expect(o.body.balance.available).toBe(19);
  });
});

describe("US9 WFH (WFH Policy): Extended WFH, Women Wellness and On duty", () => {
  it("Extended WFH: one stretch, a week's notice, 7 working days in 1 stretch until March 2027", async () => {
    const early = await emp2.post("/days", { kind: "wfh", dates: ["2026-12-14"], reason: "Family function" });
    expect(early.body.code).toBe("NOTICE");
    const gap = await emp2.post("/days", { kind: "wfh", dates: ["2026-12-21", "2026-12-23"], reason: "Family function" });
    expect(gap.body.code).toBe("NOT_A_STRETCH");
    // 21 Dec to 31 Dec is 8 working days (25 Dec is a holiday): more than the 7 allowed.
    const eight = await emp2.post("/days", { kind: "wfh", dates: ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31"], reason: "Family function" });
    expect(eight.body.code).toBe("NO_DAYS_LEFT");
    const ok = await emp2.post("/days", { kind: "wfh", dates: ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-28", "2026-12-29"], reason: "Family function" });
    expect(ok.status).toBe(201);
    expect(ok.body.status).toBe("pending");
    const second = await emp2.post("/days", { kind: "wfh", dates: ["2027-01-11"], reason: "Another stretch" });
    expect(second.body.code).toBe("NO_STRETCH_LEFT");
    const usage = (await emp2.get("/days/mine")).body.usage.extended;
    expect(usage).toMatchObject({ used: 6, limit: 7, stretchesUsed: 1, stretches: 1 });
  });

  it("blocks leave and WFH on the same day", async () => {
    const r = await emp.post("/days", { kind: "wfh", dates: ["2026-12-17"], reason: "Working from home" });
    expect(r.status).toBe(409);
  });

  it("offers Women Wellness WFH only to women", async () => {
    const r = await emp2.post("/days", { kind: "wh_wfh", dates: ["2026-12-10"] });
    expect(r.status).toBe(403);
  });

  it("Women Wellness WFH: same day, 2 a month, no carry-over", async () => {
    const future = await emp.post("/days", { kind: "wh_wfh", dates: ["2026-12-14"] });
    expect(future.body.code).toBe("SAME_DAY");
    await pool.query(
      `INSERT INTO day_requests (group_id, user_id, kind, date, status) VALUES (gen_random_uuid(), $1, 'wh_wfh', '2026-12-07', 'approved'),
       (gen_random_uuid(), $1, 'wh_wfh', '2026-12-08', 'approved')`,
      [ids.emp],
    );
    const third = await emp.post("/days", { kind: "wh_wfh", dates: ["2026-12-10"] });
    expect(third.body.code).toBe("MONTH_LIMIT");
    await pool.query("DELETE FROM day_requests WHERE user_id = $1 AND kind = 'wh_wfh'", [ids.emp]);
  });

  it("Women Wellness WFH needs no approval; HR is told, the manager hears only 'working from home'", async () => {
    const r = await emp.post("/days", { kind: "wh_wfh", dates: ["2026-12-10"], reason: "Period cramps" });
    expect(r.status).toBe(201);
    expect(r.body.status).toBe("approved");
    expect(((await mgr.get("/approvals")).body.items as { id: string }[]).some((i) => i.id === r.body.groupId)).toBe(false);
    const hrNotes = JSON.stringify((await hr.get("/notifications")).body);
    expect(hrNotes).toMatch(/Women Wellness/);
    const mgrNotes = JSON.stringify((await mgr.get("/notifications")).body);
    expect(mgrNotes).toMatch(/working from home today/);
    expect(mgrNotes).not.toMatch(/cramps|Wellness|health/i);
    const today = await mgr.get("/team/today");
    const priya = today.body.people.find((p: { id: string }) => p.id === ids.emp);
    expect(priya.group).toBe("wfh");
    expect(JSON.stringify([today.body, (await mgr.get("/team/calendar")).body])).not.toMatch(/wh_wfh|health|wellness|cramps/i);
  });

  it("unlocks check-in from anywhere on an approved WFH day", async () => {
    const r = await emp.post("/attendance/check-in", { mode: "wfh", lat: 19.076, lng: 72.8777, accuracy: 500 });
    expect(r.status).toBe(201);
    expect(r.body.mode).toBe("wfh");
  });

  it("sends requests to the next manager up when the manager is on leave", async () => {
    await pool.query(
      `INSERT INTO leave_requests (user_id, leave_type_id, leave_year, start_date, end_date, days, reason, status)
       VALUES ($1, $2, 2026, '2026-12-10', '2026-12-10', 1, 'Away', 'approved')`,
      [ids.mgr, sickId],
    );
    const r = await emp2.post("/days", { kind: "on_duty", dates: ["2027-01-04"], reason: "Client meeting in Mumbai" });
    expect(r.status).toBe(201);
    const inbox = await ceo.get("/approvals");
    expect(inbox.body.items.some((i: { userId: string; kind: string }) => i.userId === ids.emp2 && i.kind === "on_duty")).toBe(true);
    await pool.query("DELETE FROM leave_requests WHERE user_id = $1", [ids.mgr]);
  });
});

describe("US6 missed check-out", () => {
  it("marks a session open for 16 hours Incomplete, then HR corrects it", async () => {
    setNow(new Date(NOW.getTime() + 17 * 3_600_000)); // Friday 2:30 AM IST
    const t = await other.get("/attendance/today");
    expect(t.body.missedCheckouts).toHaveLength(1);
    const sessionId = t.body.missedCheckouts[0].id;
    const c = await other.post(`/attendance/${sessionId}/correction`, { outTime: "18:30", reason: "Forgot to check out" });
    expect(c.status).toBe(201);
    const list = await hr.get("/hr/corrections");
    const correction = list.body.corrections.find((x: { userId: string }) => x.userId === ids.other);
    expect((await hr.post(`/hr/corrections/${correction.id}/decide`, { approve: true }).then((r) => r.status))).toBe(200);
    const { rows } = await pool.query("SELECT status, minutes FROM attendance_sessions WHERE id = $1", [sessionId]);
    expect(rows[0]).toEqual({ status: "corrected", minutes: 540 });
    setNow(NOW);
  });
});

describe("US2 bulk add and US10 export", () => {
  it("imports 1,000 rows quickly", async () => {
    const started = Date.now();
    const r = await hr.upload("/hr/employees/import", "file", demoCsv(1000), "people.csv", "text/csv");
    expect(r.status).toBe(200);
    expect(r.body.created).toBe(1000);
    expect(r.body.failed).toBe(0);
    expect(Date.now() - started).toBeLessThan(30_000);
  });

  it("reports bad rows by number and still imports the good ones", async () => {
    const csv = [
      "name,email,designation,department,manager_email,joining_date",
      "Asha Good,asha@venxr.tech,Designer,Design,mgr@venxr.tech,01/06/2025",
      "Bad Manager,badm@venxr.tech,Designer,Design,ghost@venxr.tech,2025-06-01",
      "Asha Again,asha@venxr.tech,Designer,Design,,2025-06-01",
      "Loop A,loopa@venxr.tech,Lead,Design,loopb@venxr.tech,2025-06-01",
      "Loop B,loopb@venxr.tech,Lead,Design,loopa@venxr.tech,2025-06-01",
      "Bad Date,baddate@venxr.tech,Lead,Design,,someday",
      "Late Manager,late@venxr.tech,Lead,Design,boss@venxr.tech,2025-06-01",
      "Boss Later,boss@venxr.tech,Head,Design,,2025-06-01",
    ].join("\n");
    const r = await hr.upload("/hr/employees/import", "file", csv, "people.csv", "text/csv");
    expect(r.status).toBe(200);
    const reasons = Object.fromEntries(r.body.errors.map((e: { row: number; reason: string }) => [e.row, e.reason]));
    expect(reasons[3]).toMatch(/ghost@venxr.tech matches no employee in this file or in the app/);
    expect(reasons[4]).toMatch(/Duplicate email/);
    expect(Object.values(reasons).some((x) => /Reporting loop/.test(x as string))).toBe(true);
    expect(r.body.errors.find((e: { row: number }) => e.row === 7)).toMatchObject({ column: "date_of_joining", name: "Bad Date" });
    // A manager listed lower in the same file still links.
    const { rows } = await pool.query("SELECT m.email FROM users u JOIN users m ON m.id = u.manager_id WHERE u.email = 'late@venxr.tech'");
    expect(rows[0].email).toBe("boss@venxr.tech");
    // DD/MM/YYYY dates are understood.
    const asha = await pool.query("SELECT joining_date FROM users WHERE email = 'asha@venxr.tech'");
    expect(asha.rows[0].joining_date).toBe("2025-06-01");
  });

  it("only lets a super-admin import HR admins", async () => {
    const csv = "name,email,designation,department,joining_date,role\nNew HR,newhr@venxr.tech,HR,HR,2025-06-01,hr\n";
    const r = await hr.upload("/hr/employees/import", "file", csv, "people.csv", "text/csv");
    expect(r.body.errors[0].reason).toMatch(/super-admin/);
  });

  it("exports one CSV row per person per working day", async () => {
    const r = await mgr.get("/team/attendance.csv?from=2026-12-10&to=2026-12-11");
    expect(r.status).toBe(200);
    const lines = r.text.trim().split("\n");
    expect(lines[0]).toContain("Name,Email,Department,Date,Status");
    expect(lines).toHaveLength(1 + 3 * 2); // 3 people (incl. Asha from the import) x 2 days
    expect(r.text).toContain("Rohan Employee,emp2@venxr.tech,Product,2026-12-10,Present,09:30,17:45,495,8:15");
  });
});

describe("Offboarding", () => {
  it("blocks login and API access once offboarded", async () => {
    const r = await hr.patch(`/hr/employees/${ids.emp2}`, { status: "offboarded" });
    expect(r.status).toBe(200);
    expect((await emp2.get("/me")).status).toBe(401);
    const otp = await request(app).post("/auth/otp/request").send({ email: "emp2@venxr.tech" });
    expect(otp.status).toBe(404);
  });
});

describe("Input validation never crashes the server", () => {
  it("answers bad input with 400, not 500", async () => {
    const cases = [
      emp.post("/leave", { leaveTypeId: "not-a-uuid" }),
      emp.post("/attendance/check-in", { mode: "office", lat: "north" }),
      emp.post("/days", { kind: "holiday", dates: [] }),
      request(app).post("/auth/otp/verify").set("Content-Type", "application/json").send("{bad json"),
    ];
    for (const r of await Promise.all(cases)) expect(r.status).toBe(400);
  });
});

describe("Dates stay on the right day", () => {
  it("returns multi-date requests as plain YYYY-MM-DD strings", async () => {
    const made = await mgr.post("/days", { kind: "wfh", dates: ["2026-12-22", "2026-12-23"], reason: "Quiet planning days" });
    expect(made.status).toBe(201);
    const r = await mgr.get("/days/mine");
    expect(r.body.requests[0].dates).toEqual(["2026-12-22", "2026-12-23"]);
  });
});
