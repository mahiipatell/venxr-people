import request from "supertest";
import { createApp } from "../src/app";
import { pool } from "../src/db/pool";
import { migrate } from "../src/db/migrate";
import { seedBase } from "../src/seed/base";

export const app = createApp();

/** Fresh, empty database with base data. */
export async function resetDb() {
  await pool.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await migrate(() => {});
  await seedBase(() => {});
}

export async function addUser(u: {
  email: string;
  name: string;
  role?: string;
  manager?: string;
  gender?: string;
  joining?: string;
  probationEnd?: string;
}): Promise<string> {
  const managerId = u.manager
    ? (await pool.query("SELECT id FROM users WHERE email = $1", [u.manager])).rows[0].id
    : null;
  const { rows } = await pool.query(
    `INSERT INTO users (email, name, designation, department, role, manager_id, gender, joining_date, probation_end_date)
     VALUES ($1, $2, 'Associate', 'Product', $3, $4, $5, $6, $7) RETURNING id`,
    [u.email, u.name, u.role ?? "employee", managerId, u.gender ?? null, u.joining ?? "2025-01-01", u.probationEnd ?? null],
  );
  await pool.query("INSERT INTO consents (user_id, kind, version) VALUES ($1, 'location', 1)", [rows[0].id]);
  return rows[0].id;
}

/** Logs in through the real OTP flow and returns a request helper with the token set. */
export async function login(email: string) {
  const r1 = await request(app).post("/auth/otp/request").send({ email });
  if (r1.status !== 200) throw new Error(`OTP request failed: ${JSON.stringify(r1.body)}`);
  // Each email may ask for one code per 45 s; tests reset that window directly.
  await pool.query("UPDATE otp_codes SET created_at = created_at - interval '1 minute' WHERE email = $1", [email]);
  const r2 = await request(app).post("/auth/otp/verify").send({ email, code: r1.body.devCode });
  if (r2.status !== 200) throw new Error(`OTP verify failed: ${JSON.stringify(r2.body)}`);
  const token = r2.body.accessToken as string;
  const auth = { Authorization: `Bearer ${token}` };
  return {
    token,
    refreshToken: r2.body.refreshToken as string,
    get: (url: string) => request(app).get(url).set(auth),
    post: (url: string, body: object = {}) => request(app).post(url).set(auth).send(body),
    patch: (url: string, body: object = {}) => request(app).patch(url).set(auth).send(body),
    del: (url: string) => request(app).delete(url).set(auth),
    upload: (url: string, field: string, content: Buffer | string, filename: string, contentType: string) =>
      request(app).post(url).set(auth).attach(field, Buffer.from(content), { filename, contentType }),
  };
}

export const OFFICE = { lat: 18.5204, lng: 73.8567 };

export async function activateOffice() {
  await pool.query(
    "UPDATE locations SET lat = $1, lng = $2, active = true WHERE name = 'Venxr Pune office'",
    [OFFICE.lat, OFFICE.lng],
  );
}
