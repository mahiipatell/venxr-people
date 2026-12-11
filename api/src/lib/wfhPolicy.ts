// Rules from the Venxr WFH Policy (effective 1 December 2026, last updated 24 Nov 2026).
//
// - Fixed Wednesday WFH: every Wednesday is WFH for everyone, no request. If a Wednesday is a
//   holiday it isn't moved. A Wednesday can be swapped for another day in the same week, with the
//   reporting manager's approval, when the person must be in office that Wednesday.
// - Women Wellness WFH: 2 days a month for women, same day, no approval; HR is told. The manager
//   is told only that she's working from home, never the reason. Unused days lapse at month end.
// - Extended WFH (full-time): 20 working days a financial year in at most 2 stretches, 1 week's
//   notice, reporting manager approves stretches up to 2 weeks (14 calendar days). For the first
//   year (1 Dec 2026 to 31 Mar 2027) it is 7 working days in 1 stretch, and longer stretches
//   aren't available.
// - Extended WFH (interns): 5 working days in 1 stretch for the internship; interns already here
//   on 1 Dec 2026 get 3.
import { addDays, isWeekend } from "@venxr/shared";
import { one, pool, query, type Db } from "../db/pool";

export const WELLNESS_PER_MONTH = 2;
export const EXTENDED_NOTICE_DAYS = 7;
export const POLICY_START = "2026-12-01";
export const FIRST_YEAR_END = "2027-03-31";

/** Day of week, 0 = Sunday. */
export function dayOfWeek(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}
export const isWednesday = (date: string) => dayOfWeek(date) === 3;

/** Monday and Friday of the week holding `date`. */
export function weekOf(date: string): { monday: string; friday: string; wednesday: string } {
  const dow = dayOfWeek(date) || 7;
  const monday = addDays(date, 1 - dow);
  return { monday, wednesday: addDays(monday, 2), friday: addDays(monday, 4) };
}

/** The financial year (April to March) holding `date`, as its first and last day. */
export function financialYear(date: string): { start: string; end: string } {
  const y = Number(date.slice(0, 4));
  const startYear = Number(date.slice(5, 7)) >= 4 ? y : y - 1;
  return { start: `${startYear}-04-01`, end: `${startYear + 1}-03-31` };
}

/** Extended WFH allowance for this person in the financial year holding `date`. */
export function extendedAllowance(person: { employmentType?: string | null; joiningDate: string }, date: string) {
  if (person.employmentType === "intern") {
    const existing = person.joiningDate < POLICY_START;
    return { days: existing ? 3 : 5, stretches: 1, maxCalendarDays: 14, scope: "internship" as const };
  }
  if (date <= FIRST_YEAR_END) return { days: 7, stretches: 1, maxCalendarDays: 14, scope: "year" as const };
  return { days: 20, stretches: 2, maxCalendarDays: 14, scope: "year" as const };
}

/**
 * Why this person may check in from anywhere on `date`, or null if they may not:
 * an approved WFH / Women Wellness / swapped day, or a Wednesday that isn't a holiday and
 * hasn't been swapped away.
 */
export async function remoteReason(userId: string, date: string, db: Db = pool): Promise<"request" | "wednesday" | null> {
  const approved = await one(
    "SELECT 1 FROM day_requests WHERE user_id = $1 AND date = $2 AND status = 'approved' AND kind IN ('wfh', 'wh_wfh', 'wed_swap')",
    [userId, date],
    db,
  );
  if (approved) return "request";
  if (!isWednesday(date)) return null;
  const holiday = await one("SELECT 1 FROM holidays WHERE date = $1", [date], db);
  if (holiday) return null;
  const { monday, friday } = weekOf(date);
  const swapped = await one(
    "SELECT 1 FROM day_requests WHERE user_id = $1 AND kind = 'wed_swap' AND status = 'approved' AND date BETWEEN $2 AND $3",
    [userId, monday, friday],
    db,
  );
  return swapped ? null : "wednesday";
}

/** Working days between two dates, skipping weekends and holidays. */
export async function workingDaysBetween(start: string, end: string, db: Db = pool): Promise<string[]> {
  const holidays = new Set((await query<{ date: string }>("SELECT date FROM holidays WHERE date BETWEEN $1 AND $2", [start, end], db)).map((r) => r.date));
  const out: string[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) if (!isWeekend(d) && !holidays.has(d)) out.push(d);
  return out;
}
