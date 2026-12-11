// Step 1 and 2 of every request: who is this (authenticate), and may they do this (authorise).
// The user and their role are loaded fresh from the database on every request, so
// editing a token or the app can never grant extra access.
import type { NextFunction, Request, Response } from "express";
import type { Gender, Role } from "@venxr/shared";
import { one } from "../db/pool";
import { forbidden, unauthorized } from "../lib/errors";
import { verifyAccessToken } from "../lib/tokens";
import { todayIST } from "../lib/clock";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  managerId: string | null;
  gender: Gender | null;
  joiningDate: string;
  probationEndDate: string | null;
  employmentType?: string | null;
  onboardingStatus: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export const USER_COLUMNS = `id, email, name, role, manager_id AS "managerId", gender,
  joining_date AS "joiningDate", probation_end_date AS "probationEndDate", employment_type AS "employmentType",
  onboarding_status AS "onboardingStatus"`;

export async function authenticate(req: Request, _res: Response, next: NextFunction) {
  const header = req.headers.authorization ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  const userId = token ? verifyAccessToken(token) : null;
  if (!userId) throw unauthorized();
  const user = await one<AuthUser & { status: string; lastWorkingDay: string | null }>(
    `SELECT ${USER_COLUMNS}, status, last_working_day AS "lastWorkingDay" FROM users WHERE id = $1`,
    [userId],
  );
  if (!user || !isActive(user.status, user.lastWorkingDay)) {
    throw unauthorized("Your account is no longer active. Contact HR.");
  }
  req.user = user;
  next();
}

export function isActive(status: string, lastWorkingDay: string | null): boolean {
  if (status !== "active") return false;
  return !lastWorkingDay || lastWorkingDay >= todayIST();
}

/** The signed-in user. Only valid on routes behind `authenticate`. */
export function me(req: Request): AuthUser {
  if (!req.user) throw unauthorized();
  return req.user;
}

export const isHR = (u: AuthUser) => u.role === "hr" || u.role === "superadmin";
/** The super-admin has no one above them, so their own requests come back to them to decide. */
export const topOfOrg = (u: AuthUser) => u.role === "superadmin";

export function requireRole(...roles: Role[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!roles.includes(me(req).role)) throw forbidden();
    next();
  };
}

export const requireHR = requireRole("hr", "superadmin");
export const requireSuperadmin = requireRole("superadmin");
