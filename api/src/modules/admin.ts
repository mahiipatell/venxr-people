// HR and super-admin: office and client-site locations (geofences). Roles: super-admin only.
import { Router } from "express";
import { locationSchema, orderCorners, roleUpdateSchema } from "@venxr/shared";
import { one, pool, query } from "../db/pool";
import { badRequest, forbidden, notFound } from "../lib/errors";
import { parse } from "../lib/validate";
import { audit } from "../lib/audit";
import { me } from "../middleware/auth";

export const adminRouter = Router();

const LOCATION_COLUMNS = `id, name, type, address, lat, lng, radius_m AS "radiusM", corners, active`;

adminRouter.get("/locations", async (_req, res) => {
  res.json({ locations: await query(`SELECT ${LOCATION_COLUMNS} FROM locations WHERE deleted_at IS NULL ORDER BY active DESC, type, name`) });
});

adminRouter.post("/locations", async (req, res) => {
  const actor = me(req);
  const input = parse(locationSchema, req.body);
  if (input.active && (input.lat === null || input.lng === null)) {
    throw badRequest("NO_PIN", "Set the map pin before switching a location on.");
  }
  const row = await one(
    `INSERT INTO locations (name, type, address, lat, lng, radius_m, active, corners) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING ${LOCATION_COLUMNS}`,
    [input.name, input.type, input.address, input.lat, input.lng, input.radiusM, input.active, input.corners ? JSON.stringify(orderCorners(input.corners)) : null],
  );
  await audit(actor.id, "create", "location", row.id, null, input);
  res.status(201).json(row);
});

adminRouter.patch("/locations/:id", async (req, res) => {
  const actor = me(req);
  const before = await one(`SELECT ${LOCATION_COLUMNS} FROM locations WHERE id = $1 AND deleted_at IS NULL`, [req.params.id]);
  if (!before) throw notFound();
  const input = parse(locationSchema.partial(), req.body);
  const next = { ...before, ...Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)) };
  if (next.active && (next.lat === null || next.lng === null)) {
    throw badRequest("NO_PIN", "Set the map pin before switching a location on.");
  }
  const row = await one(
    `UPDATE locations SET name = $2, type = $3, address = $4, lat = $5, lng = $6, radius_m = $7, active = $8, corners = $9
     WHERE id = $1 RETURNING ${LOCATION_COLUMNS}`,
    [before.id, next.name, next.type, next.address, next.lat, next.lng, next.radiusM, next.active, next.corners ? JSON.stringify(orderCorners(next.corners)) : null],
  );
  await audit(actor.id, "update", "location", before.id, before, input);
  res.json(row);
});

/**
 * Delete a location. One that was never used is removed; one with attendance history is
 * hidden and switched off, so old records keep their place name. The last active office
 * can't be deleted, or nobody could check in.
 */
adminRouter.delete("/locations/:id", async (req, res) => {
  const actor = me(req);
  const before = await one<{ id: string; name: string; type: string; active: boolean }>(
    `SELECT ${LOCATION_COLUMNS} FROM locations WHERE id = $1 AND deleted_at IS NULL`,
    [req.params.id],
  );
  if (!before) throw notFound();
  if (before.active && before.type === "office") {
    const others = await one<{ n: number }>(
      "SELECT count(*)::int AS n FROM locations WHERE active AND type = 'office' AND deleted_at IS NULL AND id <> $1",
      [before.id],
    );
    if (!others || others.n === 0) {
      throw badRequest("LAST_OFFICE", "This is the only active office. Add or switch on another office before deleting it.");
    }
  }
  const used = await one("SELECT 1 FROM attendance_sessions WHERE location_id = $1 LIMIT 1", [before.id]);
  if (used) await pool.query("UPDATE locations SET active = false, deleted_at = now() WHERE id = $1", [before.id]);
  else await pool.query("DELETE FROM locations WHERE id = $1", [before.id]);
  await audit(actor.id, "delete", "location", before.id, before, null);
  res.json({ deleted: true });
});

adminRouter.patch("/users/:id/role", async (req, res) => {
  if (me(req).role !== "superadmin") throw forbidden("Only a super-admin can change admin roles.");
  const actor = me(req);
  const { role } = parse(roleUpdateSchema, req.body);
  const before = await one<{ role: string }>("SELECT role FROM users WHERE id = $1", [req.params.id]);
  if (!before) throw notFound();
  if (req.params.id === actor.id && role !== "superadmin") {
    const others = await one<{ n: number }>("SELECT count(*)::int AS n FROM users WHERE role = 'superadmin' AND status = 'active' AND id <> $1", [actor.id]);
    if (!others || others.n === 0) throw badRequest("LAST_SUPERADMIN", "Make someone else super-admin first.");
  }
  await pool.query("UPDATE users SET role = $2, updated_at = now() WHERE id = $1", [req.params.id, role]);
  await audit(actor.id, "role_change", "user", req.params.id, before, { role });
  res.json({ ok: true, role });
});
