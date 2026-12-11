import { one } from "../db/pool";

/** Office hours from the database, as "HH:MM" (24-hour). Falls back to 10:00–19:00. */
export async function shiftHours(): Promise<{ start: string; end: string }> {
  const row = await one<{ start: string; end: string }>(
    `SELECT to_char(shift_start, 'HH24:MI') AS start, to_char(shift_end, 'HH24:MI') AS "end" FROM work_settings WHERE id = 1`,
  );
  return row ?? { start: "10:00", end: "19:00" };
}
