// Small read-mostly endpoints: policies, notifications, holidays.
import { Router } from "express";
import { one, pool, query } from "../db/pool";
import { notFound } from "../lib/errors";
import { me } from "../middleware/auth";

export const policiesRouter = Router();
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

policiesRouter.get("/", async (req, res) => {
  const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 100) : "";
  const rows = await query(
    `SELECT slug, title, category, effective_from AS "effectiveFrom", version,
            CASE WHEN $1 = '' THEN NULL ELSE substring(body FROM greatest(1, position(lower($1) IN lower(body)) - 60) FOR 160) END AS snippet
     FROM policies
     WHERE $1 = '' OR title ILIKE '%' || $1 || '%' OR body ILIKE '%' || $1 || '%' OR category ILIKE '%' || $1 || '%'
     ORDER BY category, title`,
    [q],
  );
  res.json({ policies: rows });
});

policiesRouter.get("/:slug", async (req, res) => {
  const row = await one(
    `SELECT slug, title, category, effective_from AS "effectiveFrom", version, body, updated_at AS "updatedAt"
     FROM policies WHERE slug = $1`,
    [req.params.slug],
  );
  if (!row) throw notFound("That policy doesn't exist.");
  res.json(row);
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
