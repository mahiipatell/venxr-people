// Badges (brief M4). HR defines badges. HR and managers (for people in their reporting line)
// award them with a citation. Anyone else nominates: the nominee's manager decides, or HR when
// there's no manager (any HR admin can always decide). Awarded badges show on profiles and in a
// company-wide feed.
import { Router } from "express";
import { badgeAwardSchema, badgeSchema, badgeUpdateSchema, rejectSchema } from "@venxr/shared";
import { one, pool, query, tx } from "../db/pool";
import { badRequest, conflict, forbidden, notFound } from "../lib/errors";
import { parse } from "../lib/validate";
import { audit } from "../lib/audit";
import { notify } from "../lib/notify";
import { reportIds } from "../lib/hierarchy";
import { signFileLink } from "../lib/tokens";
import { isHR, me } from "../middleware/auth";

export const badgesRouter = Router();
export const hrBadgesRouter = Router();

const photo = (id: string | null) => (id ? signFileLink(id) : null);

badgesRouter.get("/", async (req, res) => {
  const user = me(req);
  const rows = await query(
    `SELECT b.id, b.name, b.icon, b.description, b.active,
            (SELECT count(*)::int FROM badge_awards a WHERE a.badge_id = b.id AND a.status = 'awarded') AS awarded
     FROM badges b WHERE b.active OR $1 ORDER BY b.active DESC, lower(b.name)`,
    [isHR(user)],
  );
  res.json({ badges: rows });
});

/** Company-wide feed of awarded badges, newest first. */
badgesRouter.get("/feed", async (req, res) => {
  const before = typeof req.query.before === "string" && !Number.isNaN(Date.parse(req.query.before)) ? req.query.before : null;
  const rows = await query<any>(
    `SELECT a.id, a.citation, a.awarded_at AS "awardedAt",
            b.name AS "badgeName", b.icon,
            u.id AS "userId", u.name AS "userName", u.designation, u.photo_file_id AS "photoId",
            g.name AS "givenByName", (a.decided_by IS DISTINCT FROM a.given_by) AS "viaNomination"
     FROM badge_awards a JOIN badges b ON b.id = a.badge_id JOIN users u ON u.id = a.user_id
     LEFT JOIN users g ON g.id = a.given_by
     WHERE a.status = 'awarded' AND u.status = 'active' AND ($1::timestamptz IS NULL OR a.awarded_at < $1)
     ORDER BY a.awarded_at DESC LIMIT 31`,
    [before],
  );
  const page = rows.slice(0, 30).map(({ photoId, ...r }) => ({ ...r, photoUrl: photo(photoId) }));
  res.json({ items: page, next: rows.length > 30 ? page[page.length - 1]!.awardedAt : null });
});

/** Badges one person has received (shown on their profile). */
badgesRouter.get("/of/:userId", async (req, res) => {
  const rows = await query(
    `SELECT a.id, a.citation, a.awarded_at AS "awardedAt", b.name AS "badgeName", b.icon, g.name AS "givenByName"
     FROM badge_awards a JOIN badges b ON b.id = a.badge_id LEFT JOIN users g ON g.id = a.given_by
     WHERE a.user_id = $1 AND a.status = 'awarded' ORDER BY a.awarded_at DESC LIMIT 100`,
    [req.params.userId],
  );
  res.json({ items: rows });
});

/** Award (HR, or a manager for someone in their reporting line) or nominate (everyone else). */
badgesRouter.post("/award", async (req, res) => {
  const user = me(req);
  const input = parse(badgeAwardSchema, req.body);
  if (input.userId === user.id) throw badRequest("SELF", "You can't give yourself a badge.");
  const [badge, target] = await Promise.all([
    one<{ id: string; name: string }>("SELECT id, name FROM badges WHERE id = $1 AND active", [input.badgeId]),
    one<{ id: string; name: string; managerId: string | null }>(
      `SELECT id, name, manager_id AS "managerId" FROM users WHERE id = $1 AND status = 'active'`,
      [input.userId],
    ),
  ]);
  if (!badge) throw notFound("That badge isn't available.");
  if (!target) throw notFound("That person isn't in the app.");
  const canAward = isHR(user) || (await reportIds(user.id)).includes(target.id);
  if (canAward) {
    const row = await one<{ id: string }>(
      `INSERT INTO badge_awards (badge_id, user_id, citation, status, given_by, decided_by, awarded_at)
       VALUES ($1, $2, $3, 'awarded', $4, $4, now()) RETURNING id`,
      [badge.id, target.id, input.citation, user.id],
    );
    await notify(target.id, `You got the ${badge.name} badge`, `From ${user.name}: “${input.citation}”`, "/badges");
    await audit(user.id, "award", "badge", row!.id, null, { badge: badge.name, to: target.id });
    res.status(201).json({ id: row!.id, status: "awarded" });
    return;
  }
  // Nomination: the nominee's manager decides, unless that's the nominator; then HR.
  const approverId = target.managerId && target.managerId !== user.id ? target.managerId : null;
  const row = await one<{ id: string }>(
    `INSERT INTO badge_awards (badge_id, user_id, citation, status, given_by, approver_id)
     VALUES ($1, $2, $3, 'nominated', $4, $5) RETURNING id`,
    [badge.id, target.id, input.citation, user.id, approverId],
  );
  const title = `${user.name} nominated ${target.name} for ${badge.name}`;
  if (approverId) await notify(approverId, title, `“${input.citation}”`, "/approvals");
  else
    await pool.query(
      `INSERT INTO notifications (user_id, title, body, link)
       SELECT id, $1, $2, '/approvals' FROM users WHERE role IN ('hr', 'superadmin') AND status = 'active' AND id <> $3`,
      [title, `“${input.citation}”`, target.id],
    );
  res.status(201).json({ id: row!.id, status: "nominated" });
});

/** Nominations waiting for me (HR also sees the HR queue). */
badgesRouter.get("/nominations", async (req, res) => {
  const user = me(req);
  const rows = await query<any>(
    `SELECT a.id, a.citation, a.created_at AS "createdAt", b.name AS "badgeName", b.icon,
            u.id AS "userId", u.name AS "userName", u.designation, u.photo_file_id AS "photoId",
            n.name AS "nominatedByName", a.approver_id IS NULL AS "hrQueue"
     FROM badge_awards a JOIN badges b ON b.id = a.badge_id JOIN users u ON u.id = a.user_id
     LEFT JOIN users n ON n.id = a.given_by
     WHERE a.status = 'nominated' AND u.status = 'active' AND a.user_id <> $1
       AND (a.approver_id = $1 OR ($2 AND a.approver_id IS NULL))
     ORDER BY a.created_at`,
    [user.id, isHR(user)],
  );
  res.json({ items: rows.map(({ photoId, ...r }) => ({ ...r, photoUrl: photo(photoId) })) });
});

async function decide(userId: string, hr: boolean, id: string, approve: boolean, note: string, deciderName: string) {
  return tx(async (client) => {
    const a = await one<any>(
      `SELECT a.id, a.user_id AS "userId", a.given_by AS "givenBy", a.approver_id AS "approverId", a.status, a.citation, b.name AS "badgeName"
       FROM badge_awards a JOIN badges b ON b.id = a.badge_id WHERE a.id = $1 FOR UPDATE OF a`,
      [id],
      client,
    );
    if (!a) throw notFound("That nomination doesn't exist.");
    if (a.userId === userId) throw forbidden("You can't decide your own nomination.");
    if (a.approverId !== userId && !hr) throw forbidden("This nomination isn't for you to decide.");
    if (a.status !== "nominated") {
      if ((a.status === "awarded") === approve) return a; // a repeated tap
      throw conflict("ALREADY_DECIDED", "Someone already decided this nomination.");
    }
    await client.query(
      `UPDATE badge_awards SET status = $2, decided_by = $3, decision_note = $4, awarded_at = CASE WHEN $2 = 'awarded' THEN now() END
       WHERE id = $1`,
      [id, approve ? "awarded" : "rejected", userId, note],
      );
    if (approve) {
      await notify(a.userId, `You got the ${a.badgeName} badge`, `“${a.citation}”`, "/badges", client);
      if (a.givenBy) await notify(a.givenBy, `Your nomination was approved`, `${a.badgeName}, approved by ${deciderName}`, "/badges", client);
    } else if (a.givenBy) {
      await notify(a.givenBy, `Your ${a.badgeName} nomination wasn't approved`, note, "/badges", client);
    }
    return a;
  });
}

badgesRouter.post("/nominations/:id/approve", async (req, res) => {
  const user = me(req);
  await decide(user.id, isHR(user), String(req.params.id), true, "", user.name);
  res.json({ ok: true });
});

badgesRouter.post("/nominations/:id/reject", async (req, res) => {
  const user = me(req);
  const { comment } = parse(rejectSchema, req.body);
  await decide(user.id, isHR(user), String(req.params.id), false, comment, user.name);
  res.json({ ok: true });
});

// HR: define badges ---------------------------------------------------------------------

hrBadgesRouter.post("/badges", async (req, res) => {
  const actor = me(req);
  const input = parse(badgeSchema, req.body);
  const taken = await one("SELECT 1 FROM badges WHERE lower(name) = lower($1)", [input.name]);
  if (taken) throw conflict("BADGE_TAKEN", "A badge with this name already exists.", { fields: { name: "Already used" } });
  const row = await one(
    "INSERT INTO badges (name, icon, description, created_by) VALUES ($1, $2, $3, $4) RETURNING id, name, icon, description, active",
    [input.name, input.icon, input.description, actor.id],
  );
  await audit(actor.id, "create", "badge", (row as any).id, null, input);
  res.status(201).json(row);
});

hrBadgesRouter.patch("/badges/:id", async (req, res) => {
  const actor = me(req);
  const input = parse(badgeUpdateSchema, req.body);
  if (input.name) {
    const taken = await one("SELECT 1 FROM badges WHERE lower(name) = lower($1) AND id <> $2", [input.name, req.params.id]);
    if (taken) throw conflict("BADGE_TAKEN", "A badge with this name already exists.", { fields: { name: "Already used" } });
  }
  const row = await one(
    `UPDATE badges SET name = coalesce($2, name), icon = coalesce($3, icon), description = coalesce($4, description),
            active = coalesce($5, active)
     WHERE id = $1 RETURNING id, name, icon, description, active`,
    [req.params.id, input.name ?? null, input.icon ?? null, input.description ?? null, input.active ?? null],
  );
  if (!row) throw notFound();
  await audit(actor.id, "update", "badge", String(req.params.id), null, input);
  res.json(row);
});
