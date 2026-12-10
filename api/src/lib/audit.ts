// Records every HR and admin change: who did what, to what, and the before/after values.
import type { Db } from "../db/pool";
import { pool } from "../db/pool";

export async function audit(
  actorId: string | null,
  action: string,
  entity: string,
  entityId: string | null,
  before: unknown,
  after: unknown,
  db: Db = pool,
): Promise<void> {
  await db.query(
    "INSERT INTO audit_log (actor_id, action, entity, entity_id, before, after) VALUES ($1, $2, $3, $4, $5, $6)",
    [actorId, action, entity, entityId, before === null ? null : JSON.stringify(before), after === null ? null : JSON.stringify(after)],
  );
}
