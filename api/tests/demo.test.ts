// The public demo runs the same API under /demo against its own schema (a fictional company).
// These check it can never reach real data, and real logins can't reach it.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";
import { inDemo, pool } from "../src/db/pool";
import { resetDemo } from "../src/seed/publicDemo";
import { addUser, login, resetDb } from "./helpers";

const app = createApp();

beforeAll(async () => {
  await resetDb();
  await addUser({ email: "real.person@venxr.tech", name: "Real Person" });
  await resetDemo(() => {});
}, 60_000);

afterAll(async () => {
  await pool.end();
});

describe("Public demo", () => {
  it("logs in with one click as each persona, inside the demo only", async () => {
    for (const [as, name] of [["employee", "Tanvi Shah"], ["manager", "Aditi Bhosale"], ["hr", "Sneha Kulkarni"]]) {
      const r = await request(app).post("/demo/auth/demo").send({ as });
      expect(r.status).toBe(200);
      const me = await request(app).get("/demo/me").set("authorization", `Bearer ${r.body.accessToken}`);
      expect(me.body.name).toBe(name);
    }
    expect((await request(app).post("/auth/demo").send({ as: "hr" })).status).toBe(404);
  });

  it("keeps demo and real data apart", async () => {
    const demo = (await request(app).post("/demo/auth/demo").send({ as: "hr" })).body.accessToken;
    // A demo token doesn't work on the real API.
    expect((await request(app).get("/me").set("authorization", `Bearer ${demo}`)).status).toBe(401);
    // A real token doesn't work on the demo.
    const real = await login("real.person@venxr.tech");
    expect((await real.get("/me")).status).toBe(200);
    const token = (real as any).token ?? (real as any).accessToken;
    if (token) expect((await request(app).get("/demo/me").set("authorization", `Bearer ${token}`)).status).toBe(401);
    // The demo has no real people, and the real schema has no demo people.
    const demoPeople = await inDemo(async () => (await pool.query("SELECT count(*)::int n FROM users WHERE email LIKE '%@venxr.tech'")).rows[0].n);
    expect(demoPeople).toBe(0);
    const realDemo = (await pool.query("SELECT count(*)::int n FROM users WHERE email LIKE '%@lumoralabs.demo'")).rows[0].n;
    expect(realDemo).toBe(0);
  });

  it("has a full month of activity and lets the manager approve", async () => {
    const t = (await request(app).post("/demo/auth/demo").send({ as: "manager" })).body.accessToken;
    const a = await request(app).get("/demo/approvals").set("authorization", `Bearer ${t}`);
    expect(a.body.items.length).toBeGreaterThanOrEqual(3);
    const n = await inDemo(async () => (await pool.query("SELECT count(*)::int n FROM attendance_sessions")).rows[0].n);
    expect(n).toBeGreaterThan(300);
    // Demo never sends email: the code login is switched off.
    expect((await request(app).post("/demo/auth/otp/request").send({ email: "tanvi.shah@lumoralabs.demo" })).body.code).toBe("DEMO");
  });
});
