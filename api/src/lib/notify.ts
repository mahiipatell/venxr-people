// In-app notifications. The app fetches them every 30 seconds while open.
import type { Db } from "../db/pool";
import { pool } from "../db/pool";

export async function notify(
  userId: string,
  title: string,
  body = "",
  link = "",
  db: Db = pool,
): Promise<void> {
  await db.query("INSERT INTO notifications (user_id, title, body, link) VALUES ($1, $2, $3, $4)", [
    userId,
    title,
    body,
    link,
  ]);
}

/** Notify every HR admin and super-admin. */
export async function notifyHR(title: string, body = "", link = "", db: Db = pool): Promise<void> {
  await db.query(
    `INSERT INTO notifications (user_id, title, body, link)
     SELECT id, $1, $2, $3 FROM users WHERE role IN ('hr', 'superadmin') AND status = 'active'`,
    [title, body, link],
  );
}
