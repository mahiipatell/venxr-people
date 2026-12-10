// Small read-mostly endpoints: notifications and locations. Policies live in policyCentre.ts.
import { Router } from "express";
import { one, pool, query } from "../db/pool";
import { me } from "../middleware/auth";

export const notificationsRouter = Router();
export const locationsRouter = Router();

/** Active locations only, for auto-selecting where someone is checking in. */
locationsRouter.get("/", async (_req, res) => {
  res.json({
    locations: await query(
      `SELECT id, name, type, address, lat, lng, radius_m AS "radiusM" FROM locations WHERE active ORDER BY type, name`,
    ),
  });
});

notificationsRouter.get("/", async (req, res) => {
  const user = me(req);
  const [items, unread] = await Promise.all([
    query(
      `SELECT id, title, body, link, read_at AS "readAt", created_at AS "createdAt"
       FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50`,
      [user.id],
    ),
    one<{ n: number }>("SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL", [user.id]),
  ]);
  res.json({ items, unread: unread?.n ?? 0 });
});

notificationsRouter.post("/read", async (req, res) => {
  const user = me(req);
  await pool.query("UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL", [user.id]);
  res.json({ ok: true });
});
