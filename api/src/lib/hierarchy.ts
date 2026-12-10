// Reporting lines. Manager powers are never assigned by hand: anyone with at least one
// direct report is a manager. Their "reporting line" is everyone below them, at any depth.
import type { Db } from "../db/pool";
import { one, pool, query } from "../db/pool";
import type { AuthUser } from "../middleware/auth";
import { isHR } from "../middleware/auth";
import { forbidden } from "./errors";

export async function hasDirectReports(userId: string, db: Db = pool): Promise<boolean> {
  const row = await one(
    `SELECT 1 WHERE EXISTS (SELECT 1 FROM users WHERE id = $1 AND is_manager)
        OR EXISTS (SELECT 1 FROM users WHERE manager_id = $1 AND status = 'active')`,
    [userId],
    db,
  );
  return Boolean(row);
}

/** Everyone below `managerId` in the reporting tree (not including the manager). */
export async function reportIds(managerId: string, db: Db = pool): Promise<string[]> {
  const rows = await query<{ id: string }>(
    `WITH RECURSIVE tree AS (
       SELECT id FROM users WHERE manager_id = $1
       UNION
       SELECT u.id FROM users u JOIN tree t ON u.manager_id = t.id
     )
     SELECT id FROM tree`,
    [managerId],
    db,
  );
  return rows.map((r) => r.id);
}

/**
 * The people a viewer may see team data for: everyone for HR, the reporting line
 * for managers, nobody for others. `null` means "everyone".
 */
export async function visibleUserIds(viewer: AuthUser): Promise<string[] | null> {
  if (isHR(viewer)) return null;
  return reportIds(viewer.id);
}

export async function assertCanView(viewer: AuthUser, targetId: string): Promise<void> {
  if (viewer.id === targetId || isHR(viewer)) return;
  const ids = await reportIds(viewer.id);
  if (!ids.includes(targetId)) throw forbidden("This person isn't in your reporting line.");
}

/** True if setting `managerId` as the manager of `userId` would create a loop. */
export async function wouldCreateLoop(userId: string, managerId: string, db: Db = pool): Promise<boolean> {
  if (userId === managerId) return true;
  const ids = await reportIds(userId, db);
  return ids.includes(managerId);
}
