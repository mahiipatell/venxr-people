// Venxr's official policy PDFs (from HR, Nov 2026), shipped with the app and put into the
// Policy centre on start-up as a new version of the matching policy. Runs once per file:
// a policy that already has this exact PDF in its history is left alone.
import fs from "node:fs";
import path from "node:path";
import { one, pool, tx } from "../db/pool";
import { pdfText } from "../lib/pdfText";

const DIR = path.resolve(process.cwd(), "assets/policies");

const OFFICIAL = [
  { file: "Employee Leave Policy Venxr.pdf", slug: "leave-policy", title: "Employee Leave Policy", category: "Time off", effectiveFrom: "2026-11-26" },
  { file: "WFH Policy Venxr.pdf", slug: "wfh-policy", title: "Work From Home (WFH) Policy", category: "Time off", effectiveFrom: "2026-12-01" },
];

export async function importOfficialPolicies(log: (m: string) => void = console.log): Promise<void> {
  const owner = await one<{ id: string }>("SELECT id FROM users WHERE role = 'superadmin' ORDER BY created_at LIMIT 1");
  if (!owner) return;
  for (const p of OFFICIAL) {
    const full = path.join(DIR, p.file);
    if (!fs.existsSync(full)) continue;
    const data = fs.readFileSync(full);
    const current = await one<{ id: string; version: number }>("SELECT id, version FROM policies WHERE slug = $1", [p.slug]);
    if (current) {
      const has = await one(
        `SELECT 1 FROM policy_versions v JOIN files f ON f.id = v.file_id
         WHERE v.policy_id = $1 AND f.size_bytes = $2 AND v.title = $3`,
        [current.id, data.length, p.title],
      );
      if (has) continue;
    }
    const text = await pdfText(data);
    await tx(async (client) => {
      const file = await one<{ id: string }>(
        "INSERT INTO files (owner_id, kind, mime_type, size_bytes, data) VALUES ($1, 'policy', 'application/pdf', $2, $3) RETURNING id",
        [owner.id, data.length, data],
        client,
      );
      if (current) {
        const version = current.version + 1;
        await client.query(
          `UPDATE policies SET title = $2, category = $3, effective_from = $4, version = $5, body = '', file_id = $6,
                  search_text = $7, active = true, updated_by = $8, updated_at = now() WHERE id = $1`,
          [current.id, p.title, p.category, p.effectiveFrom, version, file!.id, text, owner.id],
        );
        await client.query(
          `INSERT INTO policy_versions (policy_id, version, title, category, effective_from, body, file_id, created_by)
           VALUES ($1, $2, $3, $4, $5, '', $6, $7)`,
          [current.id, version, p.title, p.category, p.effectiveFrom, file!.id, owner.id],
        );
      } else {
        const row = await one<{ id: string }>(
          `INSERT INTO policies (slug, title, category, effective_from, version, body, file_id, search_text, updated_by)
           VALUES ($1, $2, $3, $4, 1, '', $5, $6, $7) RETURNING id`,
          [p.slug, p.title, p.category, p.effectiveFrom, file!.id, text, owner.id],
          client,
        );
        await client.query(
          `INSERT INTO policy_versions (policy_id, version, title, category, effective_from, body, file_id, created_by)
           VALUES ($1, 1, $2, $3, $4, '', $5, $6)`,
          [row!.id, p.title, p.category, p.effectiveFrom, file!.id, owner.id],
        );
      }
      await client.query(
        `INSERT INTO notifications (user_id, title, body, link) SELECT id, $1, $2, $3 FROM users WHERE status = 'active'`,
        [`Policy updated: ${p.title}`, `${p.category} · in effect from ${p.effectiveFrom}`, `/policies/${p.slug}`],
      );
    });
    log(`Policy centre: added ${p.title} (${Math.round(data.length / 1024)} KB, ${text.length} characters of searchable text)`);
  }
}
