// Tokens and secrets.
// - Access token: a signed JWT that lives 15 minutes. The role inside it is NOT trusted;
//   the user and role are re-read from the database on every request.
// - Refresh token: a random string valid 30 days, stored only as a hash, replaced on every use.
// - Login codes: 6 digits, stored only as an HMAC.
// - File links: a JWT that opens one file for 10 minutes.
import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import { isDemo } from "../db/pool";
import { config } from "../config";

const ACCESS_TTL = "15m";

// The signing secret: JWT_SECRET if set, otherwise a random one generated on first
// start and kept in the database, so it survives restarts and never sits in code.
let secret = config.JWT_SECRET ?? "";

export async function initSecret(): Promise<void> {
  if (secret) return;
  const { pool } = await import("../db/pool");
  await pool.query(
    "INSERT INTO app_secrets (name, value) VALUES ('jwt', $1) ON CONFLICT (name) DO NOTHING",
    [crypto.randomBytes(48).toString("base64url")],
  );
  const { rows } = await pool.query("SELECT value FROM app_secrets WHERE name = 'jwt'");
  secret = rows[0].value;
}
export const REFRESH_TTL_DAYS = 30;

// Demo logins get their own audience, so a demo token never works on the real app and back.
const aud = () => (isDemo() ? "api-demo" : "api");

export function signAccessToken(userId: string): string {
  return jwt.sign({}, secret, { subject: userId, expiresIn: ACCESS_TTL, audience: aud() });
}

export function verifyAccessToken(token: string): string | null {
  try {
    const payload = jwt.verify(token, secret, { audience: aud() });
    return typeof payload === "object" && payload.sub ? payload.sub : null;
  } catch {
    return null;
  }
}

export function newRefreshToken(): { token: string; hash: string } {
  const token = crypto.randomBytes(48).toString("base64url");
  return { token, hash: sha256(token) };
}

export const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

export function newLoginCode(): string {
  return crypto.randomInt(0, 1_000_000).toString().padStart(6, "0");
}

export function hashLoginCode(email: string, code: string): string {
  return crypto.createHmac("sha256", secret).update(`${email}:${code}`).digest("hex");
}

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

export function signFileLink(fileId: string): string {
  const t = jwt.sign({ f: fileId }, secret, { expiresIn: "10m", audience: "file" });
  return `/files/${fileId}?t=${t}`;
}

export function verifyFileLink(fileId: string, token: string): boolean {
  try {
    const payload = jwt.verify(token, secret, { audience: "file" });
    return typeof payload === "object" && payload.f === fileId;
  } catch {
    return false;
  }
}
