// Photos and documents are stored privately and only ever reached through a
// signed link that expires after 10 minutes. There are no public file URLs.
import { Router } from "express";
import { one } from "../db/pool";
import { badRequest, notFound } from "../lib/errors";
import { verifyFileLink } from "../lib/tokens";

export const filesRouter = Router();

filesRouter.get("/:id", async (req, res) => {
  const token = typeof req.query.t === "string" ? req.query.t : "";
  if (!verifyFileLink(req.params.id, token)) throw notFound("This link has expired. Refresh the page.");
  const file = await one<{ mimeType: string; data: Buffer }>(
    `SELECT mime_type AS "mimeType", data FROM files WHERE id = $1`,
    [req.params.id],
  );
  if (!file) throw notFound();
  res.setHeader("Content-Type", file.mimeType);
  res.setHeader("Cache-Control", "private, max-age=600");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.send(file.data);
});

export async function saveUpload(
  ownerId: string,
  kind: "photo" | "document" | "receipt",
  file: Express.Multer.File,
  allowed: string[],
): Promise<string> {
  if (!allowed.includes(file.mimetype)) {
    throw badRequest("BAD_FILE_TYPE", kind === "photo" ? "Use a JPG, PNG or WebP photo." : "Use a photo or a PDF.");
  }
  const row = await one<{ id: string }>(
    "INSERT INTO files (owner_id, kind, mime_type, size_bytes, data) VALUES ($1, $2, $3, $4, $5) RETURNING id",
    [ownerId, kind, file.mimetype, file.size, file.buffer],
  );
  return row!.id;
}
