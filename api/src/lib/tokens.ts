// Tokens and secrets.
// - Access token: a signed JWT that lives 15 minutes. The role inside it is NOT trusted;
//   the user and role are re-read from the database on every request.
// - Refresh token: a random string valid 30 days, stored only as a hash, replaced on every use.
// - Login codes: 6 digits, stored only as an HMAC.
// - File links: a JWT that opens one file for 10 minutes.
import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import { config } from "../config";

const ACCESS_TTL = "15m";
export const REFRESH_TTL_DAYS = 30;

export function signAccessToken(userId: string): string {
  return jwt.sign({}, config.JWT_SECRET, { subject: userId, expiresIn: ACCESS_TTL, audience: "api" });
}

export function verifyAccessToken(token: string): string | null {
  try {
    const payload = jwt.verify(token, config.JWT_SECRET, { audience: "api" });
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
  return crypto.createHmac("sha256", config.JWT_SECRET).update(`${email}:${code}`).digest("hex");
}

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

export function signFileLink(fileId: string): string {
  const t = jwt.sign({ f: fileId }, config.JWT_SECRET, { expiresIn: "10m", audience: "file" });
  return `/files/${fileId}?t=${t}`;
}

export function verifyFileLink(fileId: string, token: string): boolean {
  try {
    const payload = jwt.verify(token, config.JWT_SECRET, { audience: "file" });
    return typeof payload === "object" && payload.f === fileId;
  } catch {
    return false;
  }
}
