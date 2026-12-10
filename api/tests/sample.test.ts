// The sample company loads cleanly, can be reloaded, and shows the scenarios it promises.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pool } from "../src/db/pool";
import { clearSample, seedSample } from "../src/seed/sample";
import { login, resetDb } from "./helpers";

beforeAll(async () => {
  await resetDb();
  await seedSample(() => {});
  await seedSample(() => {}); // re-runnable
});

afterAll(async () => {
  await pool.end();
});

describe("Sample data", () => {
  it("loads 30 people with a reporting tree and activity", async () => {
    const { rows } = await pool.query("SELECT count(*)::int AS n, count(manager_id)::int AS managed FROM users WHERE email <> 'sahil@venxr.tech'");
    expect(rows[0].n).toBe(30);
    expect(rows[0].managed).toBe(28); // the CEO and Omkar have no manager
    const s = await pool.query("SELECT count(*)::int AS n FROM attendance_sessions");
    expect(s.rows[0].n).toBeGreaterThan(300);
  });

  it("puts Omkar's leave in the HR queue and Rohan's correction in front of HR", async () => {
    const hr = await login("sneha.kulkarni@venxr.tech");
    const inbox = (await hr.get("/approvals")).body.items;
    expect(inbox.some((i: { userName: string; hrQueue: boolean }) => i.userName === "Omkar Jadhav" && i.hrQueue)).toBe(true);
    const corrections = (await hr.get("/hr/corrections")).body.corrections;
    expect(corrections.map((c: { userName: string }) => c.userName)).toContain("Rohan Gupta");
  });

  it("shows a women's health day to the manager only as WFH", async () => {
    const kavya = await login("kavya.pillai@venxr.tech");
    const r = await kavya.get("/team/calendar");
    expect(JSON.stringify(r.body)).not.toContain("wh_wfh");
    const inbox = await kavya.get("/approvals");
    expect(JSON.stringify(inbox.body)).not.toContain("wh_wfh");
  });

  it("flags Aman's overdue medical certificate to Neha", async () => {
    const neha = await login("neha.agarwal@venxr.tech");
    const item = (await neha.get("/approvals")).body.items.find((i: { userName: string }) => i.userName === "Aman Thakur");
    expect(item.documentNeeded).toBe(true);
    expect(item.documentOverdue).toBe(true);
  });

  it("clears completely, leaving only the first super-admin", async () => {
    await clearSample(() => {});
    const { rows } = await pool.query("SELECT email, role FROM users");
    expect(rows).toEqual([{ email: "sahil@venxr.tech", role: "superadmin" }]);
  });
});
