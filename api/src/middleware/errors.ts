// The last stop for every request that went wrong. Known errors become clean JSON;
// anything unexpected is reported to Sentry and answered with a generic message,
// so the server keeps running and never leaks internals.
import type { NextFunction, Request, Response } from "express";
import * as Sentry from "@sentry/node";
import { AppError } from "../lib/errors";

export function notFoundHandler(_req: Request, res: Response) {
  res.status(404).json({ code: "NOT_FOUND", message: "That address doesn't exist." });
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof AppError) {
    res.status(err.status).json({ code: err.code, message: err.message, details: err.details });
    return;
  }
  const e = err as { type?: string; status?: number; code?: string; message?: string };
  // Malformed JSON body or a body that is too large.
  if (e.type === "entity.parse.failed") {
    res.status(400).json({ code: "INVALID_JSON", message: "The request couldn't be read." });
    return;
  }
  if (e.type === "entity.too.large" || e.code === "LIMIT_FILE_SIZE") {
    res.status(413).json({ code: "TOO_LARGE", message: "That file is too large. The limit is 5 MB." });
    return;
  }
  // A database uniqueness rule caught a duplicate (e.g. two taps at once).
  if (e.code === "23505") {
    res.status(409).json({ code: "DUPLICATE", message: "That already exists." });
    return;
  }
  Sentry.captureException(err);
  console.error(err);
  res.status(500).json({ code: "SERVER_ERROR", message: "Something went wrong on our side. Try again." });
}
