// Leave rules confirmed by Venxr HR (10 Dec 2026). Pure functions, shared by the
// API (which decides) and the app (which previews), so both always agree.
//
// - Leave year: 1 April to 31 March.
// - Venxr Employee Leave Policy (26 Nov 2026): 24 earned leaves a financial year (April to
//   March), credited 2 at the start of each month, pro rata from the date of joining.
// - On probation: 1 a month. Interns: 1 a month throughout the internship.
// - Up to 3 unused days carry into the next financial year.
// - On 1 April, at most 3 unused days carry into the new year.
// - Saturdays, Sundays and public holidays are not counted.

import { addMonths, eachDate, firstOfMonth, isWeekend, leaveYearRange } from "./dates";

export interface LeaveSettings {
  monthlyCredit: number; // 2
  probationCredit: number; // 1
  carryOverMax: number; // 3
  yearStartMonth: number; // 4 = April
}

export const DEFAULT_LEAVE_SETTINGS: LeaveSettings = {
  monthlyCredit: 2,
  probationCredit: 1,
  carryOverMax: 3,
  yearStartMonth: 4,
};

export type HalfDay = "none" | "first" | "second";

/**
 * Days a request uses: working days only (no weekends or holidays).
 * A half day must be a single working day and counts as 0.5.
 */
export function countLeaveDays(
  start: string,
  end: string,
  half: HalfDay,
  holidays: ReadonlySet<string>,
): number {
  if (end < start) return 0;
  const working = eachDate(start, end).filter((d) => !isWeekend(d) && !holidays.has(d));
  if (half !== "none") return start === end && working.length === 1 ? 0.5 : 0;
  return working.length;
}

/** Working dates a request covers, for overlap checks and calendars. */
export function workingDates(start: string, end: string, holidays: ReadonlySet<string>): string[] {
  return eachDate(start, end).filter((d) => !isWeekend(d) && !holidays.has(d));
}

/**
 * Days granted for one leave year, all available up front (24 a year: use them however you
 * like across the year). Counted per month from the joining month to the end of the leave
 * year, so mid-year joiners get a pro-rata share. A month counts `probationCredit` while its
 * 1st is on or before the probation end date, and for interns every month does.
 * `asOf` only matters for a leave year that hasn't started: nothing is granted before it.
 */
export function creditsForYear(opts: {
  joiningDate: string;
  probationEndDate: string | null;
  leaveYear: number;
  asOf: string;
  intern?: boolean;
  settings?: LeaveSettings;
}): number {
  const s = opts.settings ?? DEFAULT_LEAVE_SETTINGS;
  const { start, end } = leaveYearRange(opts.leaveYear, s.yearStartMonth);
  const last = end;
  if (opts.joiningDate > last || opts.asOf < start || opts.asOf < opts.joiningDate) return 0;
  let month = firstOfMonth(opts.joiningDate > start ? opts.joiningDate : start);
  let total = 0;
  while (month <= last) {
    const onProbation = opts.intern === true || (opts.probationEndDate !== null && month <= opts.probationEndDate);
    total += onProbation ? s.probationCredit : s.monthlyCredit;
    month = addMonths(month, 1);
  }
  return total;
}

/**
 * The balance the app works out by itself for someone with no leave history yet:
 * this year's upfront credit plus, for people who joined in an earlier year, the most
 * that can carry over. HR may set a lower opening balance, never a higher one.
 */
export function autoOpeningBalance(opts: {
  joiningDate: string;
  probationEndDate: string | null;
  today: string;
  intern?: boolean;
  settings?: LeaveSettings;
}): { leaveYear: number; balance: number; credited: number; carriedOver: number; months: number } {
  const s = opts.settings ?? DEFAULT_LEAVE_SETTINGS;
  const leaveYear = leaveYearOfJoining(opts.today > opts.joiningDate ? opts.today : opts.joiningDate, s.yearStartMonth);
  const b = balanceForYear({ joiningDate: opts.joiningDate, probationEndDate: opts.probationEndDate, leaveYear, asOf: opts.today > opts.joiningDate ? opts.today : opts.joiningDate, intern: opts.intern, activity: new Map(), settings: s });
  const { start, end } = leaveYearRange(leaveYear, s.yearStartMonth);
  let months = 0;
  for (let m = firstOfMonth(opts.joiningDate > start ? opts.joiningDate : start); m <= end; m = addMonths(m, 1)) months++;
  return { leaveYear, balance: b.balance, credited: b.credited, carriedOver: b.carriedOver, months };
}

export interface YearActivity {
  /** Approved leave days taken in that leave year. */
  used: number;
  /** HR adjustments in that leave year (positive or negative). */
  adjustments: number;
}

/**
 * Balance in a leave year, including carry-over from earlier years.
 * `activity` maps leave year to what happened in it.
 */
export function balanceForYear(opts: {
  joiningDate: string;
  probationEndDate: string | null;
  leaveYear: number;
  asOf: string;
  intern?: boolean;
  activity: ReadonlyMap<number, YearActivity>;
  settings?: LeaveSettings;
}): { credited: number; carriedOver: number; used: number; adjustments: number; balance: number } {
  const s = opts.settings ?? DEFAULT_LEAVE_SETTINGS;
  const joinYear = leaveYearOfJoining(opts.joiningDate, s.yearStartMonth);
  let carried = 0;
  // Walk forward from the joining year so each year's carry-over is exact.
  for (let y = Math.max(joinYear, opts.leaveYear - 10); y < opts.leaveYear; y++) {
    const { end } = leaveYearRange(y, s.yearStartMonth);
    const a = opts.activity.get(y) ?? { used: 0, adjustments: 0 };
    const closing =
      carried +
      creditsForYear({ ...opts, leaveYear: y, asOf: end, settings: s }) +
      a.adjustments -
      a.used;
    carried = Math.min(s.carryOverMax, Math.max(0, closing));
  }
  const credited = creditsForYear({ ...opts, settings: s });
  const a = opts.activity.get(opts.leaveYear) ?? { used: 0, adjustments: 0 };
  return {
    credited,
    carriedOver: carried,
    used: a.used,
    adjustments: a.adjustments,
    balance: round2(carried + credited + a.adjustments - a.used),
  };
}

function leaveYearOfJoining(joiningDate: string, startMonth: number): number {
  const y = Number(joiningDate.slice(0, 4));
  const m = Number(joiningDate.slice(5, 7));
  return m >= startMonth ? y : y - 1;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** "Earned leave" → "earned leave"; "Casual" → "casual leave". `cap` keeps the first letter. */
export function leaveName(typeName: string, cap = false): string {
  const n = /leave$/i.test(typeName.trim()) ? typeName.trim() : `${typeName.trim()} leave`;
  return cap ? n.charAt(0).toUpperCase() + n.slice(1) : n.charAt(0).toLowerCase() + n.slice(1);
}
