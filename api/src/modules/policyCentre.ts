// Policy document centre (brief M6).
// Everyone: browse, search (title, category and the text inside PDFs), read, see older
// versions and tick "I have read this". HR: upload a PDF as a new policy or as a new version
// of one (the old version is kept), hide a policy, and see who has read the current version.
import { Router } from "express";
import multer from "multer";
import { policyUploadSchema } from "@venxr/shared";
import { one, pool, query, tx } from "../db/pool";
import { badRequest, notFound } from "../lib/errors";
import { parse } from "../lib/validate";
import { audit } from "../lib/audit";
import { signFileLink } from "../lib/tokens";
import { isHR, me } from "../middleware/auth";
import { looksLikePdf, pdfText } from "../lib/pdfText";

export const policiesRouter = Router();
export const hrPoliciesRouter = Router();

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });
const fileUrl = (id: string | null) => (id ? signFileLink(id) : null);

policiesRouter.get("/", async (req, res) => {
  const user = me(req);
  const q = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 100) : "";
  const rows = await query(
    `SELECT p.slug, p.title, p.category, p.effective_from AS "effectiveFrom", p.version, p.updated_at AS "updatedAt",
            p.file_id IS NOT NULL AS "hasPdf",
            EXISTS (SELECT 1 FROM policy_acks a WHERE a.policy_id = p.id AND a.version = p.version AND a.user_id = $2) AS acked,
            CASE WHEN $1 = '' THEN NULL
                 WHEN position(lower($1) IN lower(p.body)) > 0
                   THEN substring(p.body FROM greatest(1, position(lower($1) IN lower(p.body)) - 60) FOR 160)
                 WHEN position(lower($1) IN lower(p.search_text)) > 0
                   THEN substring(p.search_text FROM greatest(1, position(lower($1) IN lower(p.search_text)) - 60) FOR 160)
            END AS snippet
     FROM policies p
     WHERE p.active
       AND ($1 = '' OR p.title ILIKE '%' || $1 || '%' OR p.category ILIKE '%' || $1 || '%'
            OR p.body ILIKE '%' || $1 || '%' OR p.search_text ILIKE '%' || $1 || '%')
     ORDER BY p.category, p.title`,
    [q, user.id],
  );
  res.json({ policies: rows });
});

async function loadPolicy(slug: string, viewerId: string, includeHidden: boolean) {
  const p = await one<any>(
    `SELECT p.id, p.slug, p.title, p.category, p.effective_from AS "effectiveFrom", p.version, p.body, p.file_id AS "fileId",
            p.active, p.updated_at AS "updatedAt", u.name AS "updatedByName",
            (SELECT a.acked_at FROM policy_acks a WHERE a.policy_id = p.id AND a.version = p.version AND a.user_id = $2) AS "ackedAt"
     FROM policies p LEFT JOIN users u ON u.id = p.updated_by
     WHERE p.slug = $1`,
    [slug, viewerId],
  );
  if (!p || (!p.active && !includeHidden)) throw notFound("That policy doesn't exist.");
  const versions = await query(
    `SELECT v.version, v.title, v.effective_from AS "effectiveFrom", v.created_at AS "createdAt", v.file_id IS NOT NULL AS "hasPdf",
            v.change_note AS "changeNote", u.name AS "byName"
     FROM policy_versions v LEFT JOIN users u ON u.id = v.created_by
     WHERE v.policy_id = $1 ORDER BY v.version DESC`,
    [p.id],
  );
  const { fileId, id, ...rest } = p;
  const changeNote = (versions as any[]).find((v) => v.version === rest.version)?.changeNote ?? "";
  return { id, ...rest, fileUrl: fileUrl(fileId), versions, changeNote };
}

policiesRouter.get("/:slug", async (req, res) => {
  const user = me(req);
  const { id: _id, ...p } = await loadPolicy(req.params.slug, user.id, isHR(user));
  res.json(p);
});

policiesRouter.get("/:slug/versions/:version", async (req, res) => {
  const user = me(req);
  const version = Number(req.params.version);
  if (!Number.isInteger(version) || version < 1) throw notFound();
  const v = await one<any>(
    `SELECT v.version, v.title, v.category, v.effective_from AS "effectiveFrom", v.body, v.file_id AS "fileId", v.created_at AS "createdAt"
     FROM policy_versions v JOIN policies p ON p.id = v.policy_id
     WHERE p.slug = $1 AND v.version = $2 AND (p.active OR $3)`,
    [req.params.slug, version, isHR(user)],
  );
  if (!v) throw notFound("That version doesn't exist.");
  const { fileId, ...rest } = v;
  res.json({ ...rest, fileUrl: fileUrl(fileId) });
});

policiesRouter.post("/:slug/ack", async (req, res) => {
  const user = me(req);
  const p = await one<{ id: string; version: number }>("SELECT id, version FROM policies WHERE slug = $1 AND active", [req.params.slug]);
  if (!p) throw notFound("That policy doesn't exist.");
  await pool.query(
    "INSERT INTO policy_acks (policy_id, version, user_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
    [p.id, p.version, user.id],
  );
  res.json({ ok: true, version: p.version });
});

// HR ------------------------------------------------------------------------------------

hrPoliciesRouter.get("/policies", async (_req, res) => {
  const rows = await query(
    `SELECT p.slug, p.title, p.category, p.effective_from AS "effectiveFrom", p.version, p.active, p.updated_at AS "updatedAt",
            p.file_id IS NOT NULL AS "hasPdf",
            (SELECT count(*)::int FROM policy_acks a JOIN users u ON u.id = a.user_id AND u.status = 'active'
              WHERE a.policy_id = p.id AND a.version = p.version) AS "readBy",
            (SELECT count(*)::int FROM users WHERE status = 'active') AS "people"
     FROM policies p ORDER BY p.active DESC, p.category, p.title`,
  );
  res.json({ policies: rows });
});

hrPoliciesRouter.get("/policies/:slug/reads", async (req, res) => {
  const p = await one<{ id: string; version: number }>("SELECT id, version FROM policies WHERE slug = $1", [req.params.slug]);
  if (!p) throw notFound();
  const people = await query(
    `SELECT u.id, u.name, u.department, a.acked_at AS "ackedAt"
     FROM users u LEFT JOIN policy_acks a ON a.user_id = u.id AND a.policy_id = $1 AND a.version = $2
     WHERE u.status = 'active' ORDER BY a.acked_at IS NULL DESC, lower(u.name)`,
    [p.id, p.version],
  );
  res.json({ version: p.version, people });
});

/** Saves the uploaded PDF (if any) and returns its file id and searchable text. */
async function storePdf(ownerId: string, file: Express.Multer.File | undefined, client = pool) {
  if (!file) return { fileId: null as string | null, text: "" };
  if (file.mimetype !== "application/pdf" || !looksLikePdf(file.buffer)) {
    throw badRequest("BAD_FILE_TYPE", "Upload the policy as a PDF.");
  }
  const text = await pdfText(file.buffer);
  const row = await one<{ id: string }>(
    "INSERT INTO files (owner_id, kind, mime_type, size_bytes, data) VALUES ($1, 'policy', 'application/pdf', $2, $3) RETURNING id",
    [ownerId, file.size, file.buffer],
    client,
  );
  return { fileId: row!.id, text };
}

const slugify = (s: string) =>
  s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "policy";

async function notifyEveryone(title: string, body: string, link: string) {
  await pool.query(
    `INSERT INTO notifications (user_id, title, body, link) SELECT id, $1, $2, $3 FROM users WHERE status = 'active'`,
    [title, body, link],
  );
}

hrPoliciesRouter.post("/policies", upload.single("file"), async (req, res) => {
  const actor = me(req);
  const input = parse(policyUploadSchema, req.body);
  if (!req.file && !input.body) throw badRequest("NO_CONTENT", "Upload a PDF or write the policy text.");
  const pdf = await storePdf(actor.id, req.file);
  const created = await tx(async (client) => {
    let slug = slugify(input.title);
    for (let n = 2; await one("SELECT 1 FROM policies WHERE slug = $1", [slug], client); n++) slug = `${slugify(input.title)}-${n}`;
    const row = await one<{ id: string }>(
      `INSERT INTO policies (slug, title, category, effective_from, version, body, file_id, search_text, updated_by)
       VALUES ($1, $2, $3, $4, 1, $5, $6, $7, $8) RETURNING id`,
      [slug, input.title, input.category, input.effectiveFrom, input.body, pdf.fileId, pdf.text, actor.id],
      client,
    );
    await client.query(
      `INSERT INTO policy_versions (policy_id, version, title, category, effective_from, body, file_id, created_by)
       VALUES ($1, 1, $2, $3, $4, $5, $6, $7)`,
      [row!.id, input.title, input.category, input.effectiveFrom, input.body, pdf.fileId, actor.id],
    );
    await audit(actor.id, "create", "policy", row!.id, null, { title: input.title, category: input.category, effectiveFrom: input.effectiveFrom, pdf: Boolean(pdf.fileId) }, client);
    return { id: row!.id, slug };
  });
  await notifyEveryone(`New policy: ${input.title}`, `${input.category} · in effect from ${input.effectiveFrom}`, `/policies/${created.slug}`);
  res.status(201).json(await loadPolicy(created.slug, actor.id, true));
});

hrPoliciesRouter.post("/policies/:slug/versions", upload.single("file"), async (req, res) => {
  const actor = me(req);
  const current = await one<{ id: string; version: number; title: string; category: string; body: string; fileId: string | null; searchText: string }>(
    `SELECT id, version, title, category, body, file_id AS "fileId", search_text AS "searchText" FROM policies WHERE slug = $1`,
    [req.params.slug],
  );
  if (!current) throw notFound("That policy doesn't exist.");
  const input = parse(policyUploadSchema, { title: current.title, category: current.category, ...req.body });
  if (!req.file && !input.body) throw badRequest("NO_CONTENT", "Upload the new PDF or write the new text.");
  const pdf = await storePdf(actor.id, req.file);
  const version = current.version + 1;
  await tx(async (client) => {
    // The new upload becomes current; the old one stays in policy_versions.
    await client.query(
      `UPDATE policies SET title = $2, category = $3, effective_from = $4, version = $5, body = $6, file_id = $7,
              search_text = $8, active = true, updated_by = $9, updated_at = now()
       WHERE id = $1`,
      [current.id, input.title, input.category, input.effectiveFrom, version, input.body, pdf.fileId, pdf.text, actor.id],
    );
    await client.query(
      `INSERT INTO policy_versions (policy_id, version, title, category, effective_from, body, file_id, created_by, change_note)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [current.id, version, input.title, input.category, input.effectiveFrom, input.body, pdf.fileId, actor.id, input.note ?? ""],
    );
    await audit(actor.id, "new_version", "policy", current.id, { version: current.version }, { version, note: input.note }, client);
  });
  await notifyEveryone(`Updated policy: ${input.title}`, input.note || `Version ${version}, in effect from ${input.effectiveFrom}`, `/policies/${req.params.slug}`);
  res.status(201).json(await loadPolicy(String(req.params.slug), actor.id, true));
});

hrPoliciesRouter.post("/policies/:slug/visibility", async (req, res) => {
  const actor = me(req);
  const active = req.body?.active === true;
  const row = await one<{ id: string }>("UPDATE policies SET active = $2, updated_at = now() WHERE slug = $1 RETURNING id", [req.params.slug, active]);
  if (!row) throw notFound();
  await audit(actor.id, active ? "show" : "hide", "policy", row.id, null, { active });
  res.json({ ok: true, active });
});
