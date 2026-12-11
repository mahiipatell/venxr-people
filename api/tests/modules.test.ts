// Prototype modules added on 11 Dec 2026: approval routing (cover while away, senior/HR step-in,
// reminders, history), HR's approvals view (H09), goals and appraisals (M07–M09, H14) and
// "Report a problem". Dates follow the app clock, so each step sets it.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "../src/db/pool";
import { setNow } from "../src/lib/clock";
import { OFFICE, activateOffice, addUser, login, resetDb } from "./helpers";

type Client = Awaited<ReturnType<typeof login>>;
let sa: Client, hr: Client, ceo: Client, lead: Client, emp: Client, emp2: Client;
const ids: Record<string, string> = {};
let earned = "";

// Mon 14 Dec 2026, 10:30 AM IST
const at = (iso: string) => setNow(new Date(iso));

beforeAll(async () => {
  at("2026-12-14T05:00:00Z");
  await resetDb();
  await activateOffice();
  ids.sa = await addUser({ email: "sa@venxr.tech", name: "Sana Super", role: "superadmin" });
  ids.hr = await addUser({ email: "hr@venxr.tech", name: "Hema HR", role: "hr" });
  ids.ceo = await addUser({ email: "ceo@venxr.tech", name: "Chandra CEO", joining: "2026-12-05" });
  ids.lead = await addUser({ email: "lead@venxr.tech", name: "Leela Lead", manager: "ceo@venxr.tech", joining: "2026-12-05" });
  ids.emp = await addUser({ email: "emp@venxr.tech", name: "Esha Employee", manager: "lead@venxr.tech", gender: "female" });
  ids.emp2 = await addUser({ email: "emp2@venxr.tech", name: "Rohan Employee", manager: "lead@venxr.tech", gender: "male", joining: "2026-12-05" });
  [sa, hr, ceo, lead, emp, emp2] = await Promise.all(
    ["sa@venxr.tech", "hr@venxr.tech", "ceo@venxr.tech", "lead@venxr.tech", "emp@venxr.tech", "emp2@venxr.tech"].map((e) => login(e)),
  );
  earned = (await emp.get("/leave/overview")).body.types.find((t: any) => t.code === "casual").id;
});

afterAll(async () => {
  setNow(null);
  await pool.end();
});

describe("Escalation: reminder, senior manager, then HR", () => {
  let leaveId = "";
  let wfhGroup = "";

  it("goes to the direct manager; nobody else can decide on day one", async () => {
    at("2026-12-14T05:00:00Z");
    const r = await emp.post("/leave", { leaveTypeId: earned, startDate: "2027-01-04", endDate: "2027-01-04", half: "none", reason: "Family function" });
    expect(r.status).toBe(201);
    leaveId = r.body.id;
    const routing = (await emp.get("/leave/routing")).body;
    expect(routing.approverName).toBe("Leela Lead");
    expect(routing.toHR).toBe(false);

    const early = await ceo.post(`/approvals/leave/${leaveId}/approve`, { comment: "Covering for Leela" });
    expect(early.status).toBe(403);
    expect(early.body.message).toMatch(/after 2 working days/);
    const hrEarly = await hr.post(`/approvals/leave/${leaveId}/approve`, { comment: "Covering for Leela" });
    expect(hrEarly.status).toBe(403);
    expect(hrEarly.body.message).toMatch(/after 3 working days/);

    // The senior manager sees it under "Your org" with a reminder button, not a decision.
    const org = (await ceo.get("/approvals")).body.org;
    const row = org.find((o: any) => o.id === leaveId);
    expect(row).toBeTruthy();
    expect(row.canStepIn).toBe(false);
    expect(row.canNudge).toBe(true);
  });

  it("a senior manager or HR can send one reminder a day; the approver is told", async () => {
    const w = await emp2.post("/days", { kind: "wfh", dates: ["2026-12-21", "2026-12-22"], reason: "Plumber visit" });
    expect(w.status).toBe(201);
    wfhGroup = w.body.groupId;
    const first = await ceo.post(`/approvals/day/${wfhGroup}/nudge`);
    expect(first.status).toBe(200);
    const again = await hr.post(`/approvals/day/${wfhGroup}/nudge`);
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("ALREADY_NUDGED");
    const peer = await emp.post(`/approvals/day/${wfhGroup}/nudge`);
    expect(peer.status).toBe(403);
    const notes = (await lead.get("/notifications")).body.items;
    expect(notes.some((n: any) => n.title.startsWith("Reminder from Chandra CEO"))).toBe(true);
  });

  it("after 2 working days the senior manager can step in, with a reason, on the lead's behalf", async () => {
    at("2026-12-16T05:00:00Z"); // Wed: 15 and 16 Dec are 2 working days
    const noReason = await ceo.post(`/approvals/leave/${leaveId}/approve`);
    expect(noReason.status).toBe(400);
    expect(noReason.body.code).toBe("REASON");
    const ok = await ceo.post(`/approvals/leave/${leaveId}/approve`, { comment: "Leela is at the offsite" });
    expect(ok.status).toBe(200);
    const row = (await pool.query("SELECT status, on_behalf_of FROM leave_requests WHERE id = $1", [leaveId])).rows[0];
    expect(row.status).toBe("approved");
    expect(row.on_behalf_of).toBe(ids.lead);
    // The lead is told someone decided for them; the history names both.
    const notes = (await lead.get("/notifications")).body.items;
    expect(notes.some((n: any) => n.title.startsWith("Chandra CEO approved"))).toBe(true);
    const history = (await emp.get(`/approvals/leave/${leaveId}/history`)).body.events;
    const decided = history.find((e: any) => e.action === "approved");
    expect(decided.actorName).toBe("Chandra CEO");
    expect(decided.onBehalfOfName).toBe("Leela Lead");
  });

  it("after 3 working days HR sees it as stuck and can decide", async () => {
    at("2026-12-17T05:00:00Z"); // Thu: 3 working days since Mon
    const list = (await hr.get("/hr/approvals?tab=stuck")).body;
    const stuck = list.items.find((i: any) => i.id === wfhGroup);
    expect(stuck.state).toBe("stuck");
    expect(stuck.canAct).toBe(true);
    expect(list.counts.stuck).toBeGreaterThanOrEqual(1);
    const ok = await hr.post(`/approvals/day/${wfhGroup}/approve`, { comment: "Waited 3 days, approving" });
    expect(ok.status).toBe(200);
    const done = (await hr.get("/hr/approvals?tab=done")).body.items;
    expect(done.some((i: any) => i.id === wfhGroup)).toBe(true);
  });

  it("non-HR people can't open HR's approvals view", async () => {
    expect((await lead.get("/hr/approvals")).status).toBe(403);
  });
});

describe("Cover while a manager is on leave", () => {
  let waiting = "";

  it("a manager picks who covers; their own manager approves the leave", async () => {
    at("2026-12-17T05:00:00Z");
    // Something already waiting for Leela before she goes.
    const w = await emp.post("/leave", { leaveTypeId: earned, startDate: "2027-01-11", endDate: "2027-01-11", half: "none", reason: "Bank work" });
    waiting = w.body.id;
    const routing = (await lead.get("/leave/routing")).body;
    expect(routing.isManager).toBe(true);
    expect(routing.waitingForMe).toBeGreaterThanOrEqual(1);

    const r = await lead.post("/leave", { leaveTypeId: earned, startDate: "2026-12-21", endDate: "2026-12-22", half: "none", reason: "Wedding", cover: "manager" });
    expect(r.status).toBe(201);
    const cover = (await pool.query("SELECT cover_id FROM covers WHERE manager_id = $1", [ids.lead])).rows[0];
    expect(cover.cover_id).toBe(ids.ceo);
    expect((await ceo.post(`/approvals/leave/${r.body.id}/approve`)).status).toBe(200);
  });

  it("while she's away, new and waiting requests go to the cover", async () => {
    at("2026-12-21T05:00:00Z"); // Mon 21 Dec, Leela on leave
    const routing = (await emp.get("/leave/routing")).body;
    expect(routing.managerAwayUntil).toBe("2026-12-22");
    expect(routing.approverName).toBe("Chandra CEO");
    const fresh = await emp.post("/leave", { leaveTypeId: earned, startDate: "2027-01-18", endDate: "2027-01-18", half: "none", reason: "Exam" });
    expect((await pool.query("SELECT approver_id FROM leave_requests WHERE id = $1", [fresh.body.id])).rows[0].approver_id).toBe(ids.ceo);

    // The one already waiting moves on the next inbox load, keeping who it was with.
    const inbox = (await ceo.get("/approvals")).body.items;
    const moved = inbox.find((i: any) => i.id === waiting);
    expect(moved).toBeTruthy();
    expect(moved.coveringFor).toBe("Leela Lead");
    expect((await ceo.post(`/approvals/leave/${waiting}/approve`)).status).toBe(200);
  });

  it("when she's back she sees what was decided while she was away", async () => {
    at("2026-12-23T05:00:00Z");
    const away = (await lead.get("/approvals")).body.away;
    expect(away.from).toBe("2026-12-21");
    expect(away.items.some((a: any) => a.id === waiting && a.decidedByName === "Chandra CEO")).toBe(true);
  });
});

describe("Goals and appraisals", () => {
  let cycleId = "";
  let appraisalId = "";
  const goalIds: string[] = [];

  it("the manager sets weighted goals and agrees them only when they make 100%", async () => {
    at("2026-12-23T05:00:00Z");
    for (const [title, weight] of [["Ship the onboarding flow", 60], ["Write the research plan", 30]] as const) {
      const r = await lead.post("/performance/goals", { ownerId: ids.emp, title, weight });
      expect(r.status).toBe(201);
      goalIds.push(r.body.id);
    }
    const tooMuch = await lead.post("/performance/goals", { ownerId: ids.emp, title: "Too much", weight: 20 });
    expect(tooMuch.status).toBe(400);
    const short = await lead.post(`/performance/goals/agree/${ids.emp}`);
    expect(short.status).toBe(400);
    expect((await lead.patch(`/performance/goals/${goalIds[1]}`, { weight: 40 })).status).toBe(200);
    expect((await lead.post(`/performance/goals/agree/${ids.emp}`)).status).toBe(200);
    // Someone outside the line can't see them.
    expect((await emp2.get(`/performance/goals/of/${ids.emp}`)).status).toBe(403);
  });

  it("the employee updates progress with a note", async () => {
    const r = await emp.post(`/performance/goals/${goalIds[0]}/progress`, { progress: 75, note: "Flows done, testing next" });
    expect(r.status).toBe(200);
    const mine = (await emp.get("/performance/goals/mine")).body;
    expect(mine.totalWeight).toBe(100);
    expect(mine.allAgreed).toBe(true);
    expect(mine.goals[0].progress).toBe(75);
    const updates = (await emp.get(`/performance/goals/${goalIds[0]}/updates`)).body.updates;
    expect(updates[0].note).toBe("Flows done, testing next");
  });

  it("HR creates and opens a cycle for people who joined before the cut-off", async () => {
    expect((await lead.post("/performance/cycles", {})).status).toBe(403);
    const c = await hr.post("/performance/cycles", {
      name: "H2 2026", periodStart: "2026-07-01", periodEnd: "2026-12-31", joinedBefore: "2026-12-01",
      selfDue: "2027-01-08", managerDue: "2027-01-15", closeDue: "2027-01-22",
    });
    expect(c.status).toBe(201);
    cycleId = c.body.id;
    const open = await hr.post(`/performance/cycles/${cycleId}/open`);
    expect(open.status).toBe(200);
    expect(open.body.participants).toBe(1); // only Esha joined before 1 Dec and has a manager
    const mine = (await emp.get("/performance/appraisals/mine")).body;
    appraisalId = mine.appraisal?.id ?? mine.appraisals?.[0]?.id;
    expect(appraisalId).toBeTruthy();
  });

  it("self-review needs every goal rated; the manager's weighted rating follows", async () => {
    const partial = await emp.post(`/performance/appraisals/${appraisalId}/self`, { ratings: [{ goalId: goalIds[0], score: 4 }] });
    expect(partial.status).toBe(400);
    const self = await emp.post(`/performance/appraisals/${appraisalId}/self`, {
      ratings: [{ goalId: goalIds[0], score: 4 }, { goalId: goalIds[1], score: 4 }], win: "Drop-off fell from 40% to 12%",
    });
    expect(self.status).toBe(200);
    expect((await emp2.post(`/performance/appraisals/${appraisalId}/rate`, { ratings: [{ goalId: goalIds[0], score: 3 }] })).status).toBe(403);
    const rate = await lead.post(`/performance/appraisals/${appraisalId}/rate`, {
      ratings: [{ goalId: goalIds[0], score: 4 }, { goalId: goalIds[1], score: 3 }], note: "Strong half",
    });
    expect(rate.status).toBe(200);
    expect(Number(rate.body.overall)).toBe(3.6); // 4×60% + 3×40%
    // The employee doesn't see the manager's rating until HR closes the cycle.
    const view = (await emp.get(`/performance/appraisals/${appraisalId}`)).body.appraisal;
    expect(view.overall).toBeNull();
    expect(view.goals.every((g: any) => g.manager === null)).toBe(true);
  });

  it("the skip-level manager can send it back; HR can't close until it's settled", async () => {
    const skipList = (await ceo.get("/performance/reviews")).body.skip;
    expect(skipList.some((r: any) => r.id === appraisalId)).toBe(true);
    const noNote = await ceo.post(`/performance/appraisals/${appraisalId}/skip`, { action: "send_back" });
    expect(noNote.status).toBe(400);
    expect((await ceo.post(`/performance/appraisals/${appraisalId}/skip`, { action: "send_back", note: "Goal 2 looks under-rated" })).status).toBe(200);
    const blocked = await hr.post(`/performance/cycles/${cycleId}/close`);
    expect(blocked.status).toBeGreaterThanOrEqual(400);
    const again = await lead.post(`/performance/appraisals/${appraisalId}/rate`, {
      ratings: [{ goalId: goalIds[0], score: 4 }, { goalId: goalIds[1], score: 4 }], note: "Revised after review",
    });
    expect(again.status).toBe(200);
    expect((await ceo.post(`/performance/appraisals/${appraisalId}/skip`, { action: "agree" })).status).toBe(200);
  });

  it("after HR closes the cycle the employee sees the rating", async () => {
    const close = await hr.post(`/performance/cycles/${cycleId}/close`);
    expect(close.status).toBe(200);
    const view = (await emp.get(`/performance/appraisals/${appraisalId}`)).body.appraisal;
    expect(Number(view.overall)).toBe(4);
    expect(view.goals.every((g: any) => g.manager === 4)).toBe(true);
    const cycles = (await hr.get("/performance/cycles")).body.cycles;
    expect(cycles.find((c: any) => c.id === cycleId).status).toBe("closed");
  });
});

describe("Report a problem", () => {
  it("tells the super-admin straight away", async () => {
    const short = await emp.post("/feedback", { message: "bad" });
    expect(short.status).toBe(400);
    const r = await emp.post("/feedback", { message: "Check-in says I'm outside the office", page: "/" });
    expect(r.status).toBe(201);
    const notes = (await sa.get("/notifications")).body.items;
    expect(notes[0].title).toBe("Problem reported by Esha Employee");
  });
});

describe("Notifications: tap one, or mark all", () => {
  it("marks only the tapped notification read", async () => {
    const before = (await lead.get("/notifications")).body;
    const unread = before.items.filter((n: any) => !n.readAt);
    expect(unread.length).toBeGreaterThan(1);
    expect((await lead.post("/notifications/read", { id: unread[0].id })).status).toBe(200);
    const after = (await lead.get("/notifications")).body;
    expect(after.unread).toBe(before.unread - 1);
    expect(after.items.find((n: any) => n.id === unread[0].id).readAt).toBeTruthy();
    await lead.post("/notifications/read");
    expect((await lead.get("/notifications")).body.unread).toBe(0);
  });
});

describe("Live tracking while the app is open", () => {
  it("pauses on leaving the office area, resumes on return, and doesn't count paused time", async () => {
    at("2026-12-24T05:00:00Z"); // Thu 10:30 AM IST
    const inn = await emp2.post("/attendance/check-in", { mode: "office", lat: OFFICE.lat, lng: OFFICE.lng, accuracy: 10 });
    expect(inn.status).toBe(201);
    expect((await emp2.post("/attendance/ping", { lat: OFFICE.lat, lng: OFFICE.lng, accuracy: 10 })).body.action).toBe("none");
    at("2026-12-24T06:00:00Z"); // 11:30: walks out
    expect((await emp2.post("/attendance/ping", { lat: OFFICE.lat + 0.02, lng: OFFICE.lng, accuracy: 10 })).body.action).toBe("paused");
    expect((await emp2.post("/attendance/ping", { lat: OFFICE.lat + 0.02, lng: OFFICE.lng, accuracy: 10 })).body.action).toBe("none");
    const today = (await emp2.get("/attendance/today")).body;
    expect(today.open.pausedAt).toBeTruthy();
    // Weak GPS is ignored.
    expect((await emp2.post("/attendance/ping", { lat: OFFICE.lat, lng: OFFICE.lng, accuracy: 900 })).body.action).toBe("none");
    at("2026-12-24T06:45:00Z"); // 12:15: back after 45 minutes
    expect((await emp2.post("/attendance/ping", { lat: OFFICE.lat, lng: OFFICE.lng, accuracy: 10 })).body.action).toBe("resumed");
    at("2026-12-24T07:00:00Z"); // 12:30: out again, still out at check-out
    expect((await emp2.post("/attendance/ping", { lat: OFFICE.lat + 0.02, lng: OFFICE.lng, accuracy: 10 })).body.action).toBe("paused");
    at("2026-12-24T07:30:00Z"); // 1:00 PM: the employee checks out (from anywhere)
    const out = await emp2.post("/attendance/check-out", {});
    expect(out.status).toBe(200);
    expect(out.body.pausedMinutes).toBe(75); // 45 + 30
    expect(out.body.minutes).toBe(150 - 75); // 10:30 to 1:00 is 150 minutes
    const pauses = (await emp2.get(`/attendance/sessions/${out.body.id}/pauses`)).body.pauses;
    expect(pauses.map((p: any) => p.minutes)).toEqual([45, 30]);
    const week = (await emp2.get("/attendance/week")).body;
    expect(week.pausedMinutes).toBeGreaterThanOrEqual(75);
    at("2026-12-24T15:00:00Z"); // 8:30 PM IST
    expect((await emp2.post("/attendance/ping", { lat: OFFICE.lat + 0.02, lng: OFFICE.lng, accuracy: 10 })).body.why).toBe("outside_hours");
  });
});

describe("Office boundary with 4 corners", () => {
  it("uses the 4-corner shape instead of the circle", async () => {
    const d = 0.002; // about 220 m each way: wider than the 100 m circle
    await pool.query(`UPDATE locations SET corners = $1::jsonb WHERE active`, [JSON.stringify([[OFFICE.lat - d, OFFICE.lng - d], [OFFICE.lat - d, OFFICE.lng + d], [OFFICE.lat + d, OFFICE.lng + d], [OFFICE.lat + d, OFFICE.lng - d]])]);
    at("2026-12-28T05:00:00Z"); // Mon 10:30 AM IST
    const inn = await emp.post("/attendance/check-in", { mode: "office", lat: OFFICE.lat + 0.0015, lng: OFFICE.lng, accuracy: 10 });
    expect(inn.status).toBe(201); // ~165 m from the pin: outside the old circle, inside the rectangle
    expect((await emp.post("/attendance/ping", { lat: OFFICE.lat - 0.0018, lng: OFFICE.lng + 0.0018, accuracy: 10 })).body.action).toBe("none");
    expect((await emp.post("/attendance/ping", { lat: OFFICE.lat + 0.004, lng: OFFICE.lng, accuracy: 10 })).body.action).toBe("paused");
    await emp.post("/attendance/check-out", {});
    const far = await emp.post("/attendance/check-in", { mode: "office", lat: OFFICE.lat + 0.004, lng: OFFICE.lng, accuracy: 10 });
    expect(far.body.code).toBe("OUTSIDE");
    await pool.query(`UPDATE locations SET corners = NULL`);
  });
});

describe("Automatic check-in and check-out", () => {
  it("checks in on arrival and out when leaving after the shift", async () => {
    at("2026-12-30T04:00:00Z"); // Wed 9:30 AM IST, not checked in
    expect((await emp.post("/attendance/ping", { lat: OFFICE.lat + 0.03, lng: OFFICE.lng, accuracy: 10 })).body.action).toBe("none");
    expect((await emp.post("/attendance/ping", { lat: OFFICE.lat, lng: OFFICE.lng, accuracy: 10 })).body.action).toBe("checked_in");
    at("2026-12-30T08:00:00Z"); // 1:30 PM: lunch outside → paused, not checked out
    expect((await emp.post("/attendance/ping", { lat: OFFICE.lat + 0.03, lng: OFFICE.lng, accuracy: 10 })).body.action).toBe("paused");
    at("2026-12-30T08:30:00Z");
    expect((await emp.post("/attendance/ping", { lat: OFFICE.lat, lng: OFFICE.lng, accuracy: 10 })).body.action).toBe("resumed");
    at("2026-12-30T13:45:00Z"); // 7:15 PM: leaves after the shift → checked out at 7:15
    expect((await emp.post("/attendance/ping", { lat: OFFICE.lat + 0.03, lng: OFFICE.lng, accuracy: 10 })).body.action).toBe("checked_out");
    const s = (await pool.query("SELECT minutes, paused_minutes, status FROM attendance_sessions WHERE user_id = (SELECT id FROM users WHERE email='emp@venxr.tech') AND work_date = '2026-12-30'")).rows[0];
    expect(s.status).toBe("closed");
    expect(s.paused_minutes).toBe(30);
    expect(s.minutes).toBe(9 * 60 + 45 - 30); // 9:30 AM to 7:15 PM, less the 30-minute pause
    // Back near the office later: no second automatic check-in the same day.
    expect((await emp.post("/attendance/ping", { lat: OFFICE.lat, lng: OFFICE.lng, accuracy: 10 })).body.action).toBe("none");
  });
});

describe("HR attendance log", () => {
  it("shows HR each day with time paused and every pause; others can't see it", async () => {
    const r = await hr.get(`/attendance/of/${ids.emp2}?month=2026-12`);
    expect(r.status).toBe(200);
    const day = r.body.sessions.find((s: any) => s.workDate === "2026-12-24");
    expect(day.pausedMinutes).toBe(75);
    expect(day.pauses.map((p: any) => p.minutes)).toEqual([45, 30]);
    expect((await emp.get(`/attendance/of/${ids.emp2}?month=2026-12`)).status).toBe(403);
    expect((await sa.get(`/attendance/of/${ids.emp2}?month=2026-12`)).status).toBe(200);
  });
});
