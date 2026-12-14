// Login with a Venxr email and a 6-digit code. Only emails HR has added can log in.
import { Router } from "express";
import rateLimit from "express-rate-limit";
import { otpRequestSchema, otpVerifySchema, refreshSchema } from "@venxr/shared";
import type pg from "pg";
import { isDemo, one, pool, tx } from "../db/pool";
import { config } from "../config";
import { AppError, badRequest, unauthorized } from "../lib/errors";
import { now } from "../lib/clock";
import { parse } from "../lib/validate";
import { sendLoginCode } from "../lib/mailer";
import {
  REFRESH_TTL_DAYS,
  hashLoginCode,
  newLoginCode,
  newRefreshToken,
  safeEqual,
  sha256,
  signAccessToken,
} from "../lib/tokens";
import { isActive } from "../middleware/auth";

export const authRouter = Router();

// Many people share one office IP, so the per-IP limit is generous; the real
// protection is per email (below) and per code (5 tries).
authRouter.use(rateLimit({ windowMs: 15 * 60 * 1000, limit: 300, standardHeaders: true, legacyHeaders: false }));

const CODE_TTL_MIN = 10;
const MAX_TRIES = 5;

/** Create a login code for a user. Used by the login screen and by HR's "show a code". */
export async function createLoginCode(email: string, db: pg.Pool | pg.PoolClient = pool): Promise<string> {
  const code = newLoginCode();
  // A new code replaces any older one that wasn't used.
  await db.query("UPDATE otp_codes SET used_at = now() WHERE email = $1 AND used_at IS NULL", [email]);
  await db.query("INSERT INTO otp_codes (email, code_hash, expires_at) VALUES ($1, $2, $3)", [
    email,
    hashLoginCode(email, code),
    new Date(now().getTime() + CODE_TTL_MIN * 60_000),
  ]);
  return code;
}

authRouter.post("/otp/request", async (req, res) => {
  if (isDemo()) throw badRequest("DEMO", "This is a demo: use the Try as Employee, Manager or HR buttons.");
  const { email } = parse(otpRequestSchema, req.body);
  const user = await one<{ name: string; status: string; lastWorkingDay: string | null }>(
    `SELECT name, status, last_working_day AS "lastWorkingDay" FROM users WHERE email = $1`,
    [email],
  );
  if (!user || !isActive(user.status, user.lastWorkingDay)) {
    throw new AppError(404, "NOT_SET_UP", "Your account isn't set up yet. Ask HR to add you.");
  }
  const recent = await one<{ lastMinute: number; lastHour: number }>(
    `SELECT count(*) FILTER (WHERE created_at > now() - interval '45 seconds') AS "lastMinute",
            count(*) FILTER (WHERE created_at > now() - interval '1 hour') AS "lastHour"
     FROM otp_codes WHERE email = $1`,
    [email],
  );
  if (recent && recent.lastMinute > 0) {
    throw new AppError(429, "WAIT", "A code was just sent. Check your inbox and Junk folder, or try again in a minute.");
  }
  if (recent && recent.lastHour >= 6) {
    throw new AppError(429, "TOO_MANY_CODES", "Too many codes requested. Try again in an hour, or ask HR for a code.");
  }
  const code = await createLoginCode(email);
  try {
    await sendLoginCode(email, user.name, code);
  } catch (err) {
    console.error("Email send failed:", (err as Error).message);
    // The email never went out, so drop the code: the person can try again straight away
    // instead of being told "a code was just sent".
    await pool.query("DELETE FROM otp_codes WHERE email = $1 AND used_at IS NULL", [email]);
    throw new AppError(502, "EMAIL_FAILED", "We couldn't send the email. Try again, or ask HR for a login code.");
  }
  res.json({ sent: true, ...(config.showOtp ? { devCode: code } : {}) });
});

authRouter.post("/otp/verify", async (req, res) => {
  const { email, code } = parse(otpVerifySchema, req.body);
  const result = await tx<{ wrong?: number; session?: { accessToken: string; refreshToken: string } }>(async (client) => {
    const row = await one<{ id: string; codeHash: string; attempts: number }>(
      `SELECT id, code_hash AS "codeHash", attempts FROM otp_codes
       WHERE email = $1 AND used_at IS NULL AND expires_at > $2
       ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
      [email, now()],
      client,
    );
    if (!row) throw badRequest("CODE_EXPIRED", "That code has expired. Ask for a new one.");
    if (row.attempts >= MAX_TRIES) {
      throw new AppError(429, "TOO_MANY_TRIES", "Too many wrong tries. Ask for a new code.");
    }
    if (!safeEqual(row.codeHash, hashLoginCode(email, code))) {
      await client.query("UPDATE otp_codes SET attempts = attempts + 1 WHERE id = $1", [row.id]);
      const left = MAX_TRIES - row.attempts - 1;
      return { wrong: left };
    }
    await client.query("UPDATE otp_codes SET used_at = now() WHERE id = $1", [row.id]);
    const user = await one<{ id: string; status: string; lastWorkingDay: string | null }>(
      `SELECT id, status, last_working_day AS "lastWorkingDay" FROM users WHERE email = $1`,
      [email],
      client,
    );
    if (!user || !isActive(user.status, user.lastWorkingDay)) {
      throw new AppError(404, "NOT_SET_UP", "Your account isn't set up yet. Ask HR to add you.");
    }
    return { session: await issueSession(user.id, client) };
  });
  if (result.wrong !== undefined || !result.session) {
    const left = result.wrong ?? 0;
    throw badRequest(
      "WRONG_CODE",
      left > 0 ? `That code isn't right. ${left} ${left === 1 ? "try" : "tries"} left.` : "That code isn't right. Ask for a new one.",
    );
  }
  res.json(result.session);
});

/** The three demo people behind "Try as Employee / Manager / HR" (fictional, demo schema only). */
export const DEMO_PERSONAS = {
  employee: "tanvi.shah@lumoralabs.demo", // Product Designer
  manager: "aditi.bhosale@lumoralabs.demo", // Engineering Manager with a team
  hr: "sneha.kulkarni@lumoralabs.demo", // HR Executive
} as const;

/** One-click login for the public demo. Only exists under /demo; the real app has no such door. */
authRouter.post("/demo", async (req, res) => {
  if (!isDemo()) throw new AppError(404, "NOT_FOUND", "Not found.");
  const as = String(req.body?.as ?? "") as keyof typeof DEMO_PERSONAS;
  const email = DEMO_PERSONAS[as];
  if (!email) throw badRequest("BAD_ROLE", "Pick Employee, Manager or HR.");
  const user = await one<{ id: string }>("SELECT id FROM users WHERE email = $1", [email]);
  if (!user) throw new AppError(503, "DEMO_RESETTING", "The demo is being reset. Try again in a minute.");
  res.json(await tx((client) => issueSession(user.id, client)));
});

authRouter.post("/refresh", async (req, res) => {
  const { refreshToken } = parse(refreshSchema, req.body);
  const result = await tx<{ replayed?: true; session?: { accessToken: string; refreshToken: string } }>(async (client) => {
    const row = await one<{ id: string; userId: string; revoked: boolean; expired: boolean; status: string; lastWorkingDay: string | null }>(
      `SELECT r.id, r.user_id AS "userId", r.revoked_at IS NOT NULL AS revoked, r.expires_at < now() AS expired,
              u.status, u.last_working_day AS "lastWorkingDay"
       FROM refresh_tokens r JOIN users u ON u.id = r.user_id
       WHERE r.token_hash = $1 FOR UPDATE OF r`,
      [sha256(refreshToken)],
      client,
    );
    if (!row) throw unauthorized();
    if (row.revoked) {
      // An old token was replayed: treat it as stolen and sign this person out everywhere.
      // Return (not throw) so this revocation commits.
      await client.query("UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL", [row.userId]);
      return { replayed: true as const };
    }
    if (row.expired || !isActive(row.status, row.lastWorkingDay)) throw unauthorized();
    await client.query("UPDATE refresh_tokens SET revoked_at = now() WHERE id = $1", [row.id]);
    return { session: await issueSession(row.userId, client) };
  });
  if (!result.session) throw unauthorized();
  res.json(result.session);
});

authRouter.post("/logout", async (req, res) => {
  const body = refreshSchema.safeParse(req.body);
  if (body.success) {
    await pool.query("UPDATE refresh_tokens SET revoked_at = now() WHERE token_hash = $1", [sha256(body.data.refreshToken)]);
  }
  res.json({ ok: true });
});

async function issueSession(userId: string, client: pg.PoolClient) {
  const refresh = newRefreshToken();
  await client.query("INSERT INTO refresh_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, now() + $3::interval)", [
    userId,
    refresh.hash,
    `${REFRESH_TTL_DAYS} days`,
  ]);
  return { accessToken: signAccessToken(userId), refreshToken: refresh.token };
}
