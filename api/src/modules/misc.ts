// Small read-mostly endpoints: notifications and locations. Policies live in policyCentre.ts.
import { Router } from "express";
import { one, pool, query } from "../db/pool";
import { badRequest } from "../lib/errors";
import { audit } from "../lib/audit";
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
  // One notification (tapped), or all of them ("Mark all read").
  const id = typeof req.body?.id === "string" && /^[0-9a-f-]{36}$/i.test(req.body.id) ? req.body.id : null;
  await pool.query("UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL AND ($2::uuid IS NULL OR id = $2)", [user.id, id]);
  res.json({ ok: true });
});

/** "Report a problem" from the side menu: every super-admin is told, and it's kept in the audit log. */
export const feedbackRouter = Router();
feedbackRouter.post("/", async (req, res) => {
  const user = me(req);
  const message = String(req.body?.message ?? "").trim().slice(0, 1000);
  if (message.length < 5) throw badRequest("MESSAGE", "Tell us what went wrong (at least 5 characters).");
  const where = String(req.body?.page ?? "").slice(0, 120);
  await pool.query(
    `INSERT INTO notifications (user_id, title, body, link) SELECT id, $1, $2, '/admin' FROM users WHERE status = 'active' AND role = 'superadmin'`,
    [`Problem reported by ${user.name}`, `${message}${where ? ` (on ${where})` : ""}`],
  );
  await audit(user.id, "report_problem", "feedback", null, null, { message, page: where });
  res.status(201).json({ ok: true });
});
