// Leave rules confirmed by Venxr HR (10 Dec 2026). Pure functions, shared by the
// API (which decides) and the app (which previews), so both always agree.
//
// - Leave year: 1 April to 31 March.
// - One shared casual/sick balance, credited monthly: 2 days a month, 1 during probation.
// - Credit starts from the joining month. Unused days keep adding up.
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
 * Days credited in one leave year up to and including `asOf`.
 * Each month from the joining month (or the year start) is credited on its 1st:
 * `probationCredit` while that 1st is on or before the probation end date, else `monthlyCredit`.
 */
export function creditsForYear(opts: {
  joiningDate: string;
  probationEndDate: string | null;
  leaveYear: number;
  asOf: string;
  settings?: LeaveSettings;
}): number {
  const s = opts.settings ?? DEFAULT_LEAVE_SETTINGS;
  const { start, end } = leaveYearRange(opts.leaveYear, s.yearStartMonth);
  const last = opts.asOf < end ? opts.asOf : end;
  if (last < start || opts.joiningDate > last) return 0;
  let month = firstOfMonth(opts.joiningDate > start ? opts.joiningDate : start);
  let total = 0;
  while (month <= last) {
    const onProbation = opts.probationEndDate !== null && month <= opts.probationEndDate;
    total += onProbation ? s.probationCredit : s.monthlyCredit;
    month = addMonths(month, 1);
  }
  return total;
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
