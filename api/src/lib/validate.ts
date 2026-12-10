// Checks request data against a Zod schema. Invalid data never reaches the logic:
// the person gets a 400 with a readable message for the first problem found.
import type { ZodTypeAny, z } from "zod";
import { badRequest } from "./errors";

export function parse<S extends ZodTypeAny>(schema: S, data: unknown): z.infer<S> {
  const result = schema.safeParse(data ?? {});
  if (!result.success) {
    const first = result.error.issues[0];
    const field = first.path.join(".");
    throw badRequest("INVALID_INPUT", first.message, {
      field,
      issues: result.error.issues.map((i) => ({ field: i.path.join("."), message: i.message })),
    });
  }
  return result.data;
}
