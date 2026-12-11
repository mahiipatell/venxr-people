// Leave and approval rules on the server side: balances, request checks and who approves.
import {
  DEFAULT_LEAVE_SETTINGS,
  addDays,
  balanceForYear,
  countLeaveDays,
  leaveYearOf,
  leaveYearRange,
  shortDate,
  workingDates,
  type HalfDay,
  type LeaveSettings,
  type YearActivity,
  leaveName,
} from "@venxr/shared";
import type { Db } from "../db/pool";
import { one, pool, query } from "../db/pool";
import { badRequest, conflict } from "../lib/errors";
import { todayIST } from "../lib/clock";

export interface LeaveType {
  id: string;
  code: string;
  name: string;
  noticeDays: number;
  maxDays: number | null;
  halfDayAllowed: boolean;
  documentAfterDays: number | null;
  backdateDays: number;
  active: boolean;
  /** null: uses the shared yearly balance. Otherwise its own allowance per `frequency`. */
  quotaDays: number | null;
  frequency: Frequency | null;
  employmentTypes: string[];
  genders: string[] | null;
  afterProbation: boolean;
  /** Notice applies only to requests of at least this many days. */
  noticeFromDays: number;
  minServiceDays: number | null;
  /** Unpaid leave: no balance; only once earned leave is used up, or on probation. */
  unpaid: boolean;
}

export type Frequency = "monthly" | "quarterly" | "half_yearly" | "yearly";
export const FREQUENCY_MONTHS: Record<Frequency, number> = { monthly: 1, quarterly: 3, half_yearly: 6, yearly: 12 };
export const FREQUENCY_WORD: Record<Frequency, string> = { monthly: "this month", quarterly: "this quarter", half_yearly: "this half-year", yearly: "this year" };

const LEAVE_TYPE_COLUMNS = `id, code, name, notice_days AS "noticeDays", max_days AS "maxDays",
  half_day_allowed AS "halfDayAllowed", document_after_days AS "documentAfterDays",
  backdate_days AS "backdateDays", active, quota_days::float AS "quotaDays", frequency,
  employment_types AS "employmentTypes", genders, after_probation AS "afterProbation",
  notice_from_days AS "noticeFromDays", min_service_days AS "minServiceDays", unpaid`;

export async function leaveTypes(db: Db = pool, activeOnly = true): Promise<LeaveType[]> {
  return query<LeaveType>(
    `SELECT ${LEAVE_TYPE_COLUMNS} FROM leave_types WHERE deleted_at IS NULL ${activeOnly ? "AND active" : ""} ORDER BY sort_order, name`,
    [],
    db,
  );
}

/** Whether this person may take this type: employment type, gender, and (if set) probation over. */
export function eligibleFor(person: PersonForLeave, type: LeaveType, today = todayIST()): boolean {
  if (person.employmentType && !type.employmentTypes.includes(person.employmentType)) return false;
  if (type.genders && type.genders.length && !(person.gender && type.genders.includes(person.gender))) return false;
  if (type.afterProbation && person.probationEndDate && person.probationEndDate >= today) return false;
  return true;
}

/** The allowance period (month, quarter, half-year or year, aligned to the April leave year) containing `date`. */
export function periodOf(date: string, frequency: Frequency, yearStartMonth: number): { start: string; end: string } {
  const { start: yearStart } = leaveYearRange(leaveYearOf(date, yearStartMonth), yearStartMonth);
  const len = FREQUENCY_MONTHS[frequency];
  const monthsIn = (Number(date.slice(0, 4)) - Number(yearStart.slice(0, 4))) * 12 + (Number(date.slice(5, 7)) - Number(yearStart.slice(5, 7)));
  const start = addMonthsISO(yearStart, Math.floor(monthsIn / len) * len);
  return { start, end: addDays(addMonthsISO(start, len), -1) };
}

function addMonthsISO(first: string, n: number): string {
  const y = Number(first.slice(0, 4));
  const m = Number(first.slice(5, 7)) - 1 + n;
  const yy = y + Math.floor(m / 12);
  const mm = ((m % 12) + 12) % 12 + 1;
  return `${yy}-${String(mm).padStart(2, "0")}-01`;
}

/** What's left of a type's own allowance in the period containing `date`. */
export async function quotaLeft(person: PersonForLeave, type: LeaveType, date: string, db: Db = pool, ignoreRequestId?: string) {
  const settings = await leaveSettings(db);
  const period = periodOf(date, type.frequency ?? "yearly", settings.yearStartMonth);
  const row = await one<{ used: number }>(
    `SELECT coalesce(sum(days), 0)::float AS used FROM leave_requests
     WHERE user_id = $1 AND leave_type_id = $2 AND status IN ('pending', 'approved')
       AND start_date BETWEEN $3 AND $4 AND ($5::uuid IS NULL OR id <> $5)`,
    [person.id, type.id, period.start, period.end, ignoreRequestId ?? null],
    db,
  );
  const used = row?.used ?? 0;
  return { ...period, used, left: Math.max(0, (type.quotaDays ?? 0) - used), word: FREQUENCY_WORD[type.frequency ?? "yearly"] };
}

export async function leaveSettings(db: Db = pool): Promise<LeaveSettings> {
  const row = await one<LeaveSettings>(
    `SELECT monthly_credit AS "monthlyCredit", probation_credit AS "probationCredit",
            carry_over_max AS "carryOverMax", year_start_month AS "yearStartMonth"
     FROM leave_settings WHERE id = 1`,
    [],
    db,
  );
  return row ?? DEFAULT_LEAVE_SETTINGS;
}

export async function holidaySet(from: string, to: string, db: Db = pool): Promise<Set<string>> {
  const rows = await query<{ date: string }>("SELECT date FROM holidays WHERE date BETWEEN $1 AND $2", [from, to], db);
  return new Set(rows.map((r) => r.date));
}

interface PersonForLeave {
  id: string;
  joiningDate: string;
  probationEndDate: string | null;
  employmentType?: string | null;
  gender?: string | null;
}

export interface BalanceSummary {
  leaveYear: number;
  yearStart: string;
  yearEnd: string;
  credited: number;
  carriedOver: number;
  used: number;
  adjustments: number;
  balance: number;
  held: number;
  available: number;
}

/** A person's balance for a leave year (the current one by default). */
export async function balanceFor(person: PersonForLeave, leaveYear?: number, db: Db = pool): Promise<BalanceSummary> {
  const settings = await leaveSettings(db);
  const today = todayIST();
  const year = leaveYear ?? leaveYearOf(today, settings.yearStartMonth);
  const { start, end } = leaveYearRange(year, settings.yearStartMonth);
  // Credits so far: up to today in the current year, the whole year for past ones,
  // and only the first month for a future year.
  const asOf = today < start ? start : today > end ? end : today;

  const rows = await query<{ leaveYear: number; used: number; held: number; adjustments: number }>(
    `SELECT leave_year AS "leaveYear",
            sum(days) FILTER (WHERE status = 'approved') AS used,
            sum(days) FILTER (WHERE status = 'pending') AS held,
            0 AS adjustments
     FROM leave_requests WHERE user_id = $1 AND status IN ('approved', 'pending')
       AND leave_type_id IN (SELECT id FROM leave_types WHERE quota_days IS NULL AND NOT unpaid) GROUP BY leave_year
     UNION ALL
     SELECT leave_year, 0, 0, sum(delta) FROM leave_adjustments WHERE user_id = $1 GROUP BY leave_year`,
    [person.id],
    db,
  );
  const activity = new Map<number, YearActivity>();
  let held = 0;
  for (const r of rows) {
    const a = activity.get(r.leaveYear) ?? { used: 0, adjustments: 0 };
    a.used += Number(r.used ?? 0);
    a.adjustments += Number(r.adjustments ?? 0);
    activity.set(r.leaveYear, a);
    if (r.leaveYear === year) held += Number(r.held ?? 0);
  }
  // Interns get 1 a month throughout (Leave Policy: Internship Leaves).
  const employmentType =
    person.employmentType !== undefined
      ? person.employmentType
      : (await one<{ t: string | null }>("SELECT employment_type AS t FROM users WHERE id = $1", [person.id], db))?.t ?? null;
  const b = balanceForYear({
    joiningDate: person.joiningDate,
    probationEndDate: person.probationEndDate,
    leaveYear: year,
    asOf,
    intern: employmentType === "intern",
    activity,
    settings,
  });
  return {
    leaveYear: year,
    yearStart: start,
    yearEnd: end,
    ...b,
    held,
    available: Math.round((b.balance - held) * 100) / 100,
  };
}

export interface LeaveQuote {
  days: number;
  available: number;
  after: number;
  documentRequired: boolean;
  leaveYear: number;
}

/**
 * Checks a leave request against every rule and returns what it costs.
 * Throws a clear, human message for the first rule it breaks.
 */
export async function checkLeaveRequest(
  person: PersonForLeave,
  input: { leaveTypeId: string; startDate: string; endDate: string; half: HalfDay },
  db: Db = pool,
  ignoreRequestId?: string,
): Promise<LeaveQuote> {
  const type = (await leaveTypes(db)).find((t) => t.id === input.leaveTypeId);
  if (!type) throw badRequest("BAD_TYPE", "Pick a leave type.");
  if (!eligibleFor(person, type)) throw badRequest("NOT_ELIGIBLE", `${leaveName(type.name, true)} isn't available to you.`);
  const settings = await leaveSettings(db);
  const today = todayIST();
  const { startDate, endDate, half } = input;

  if (endDate < startDate) throw badRequest("BAD_DATES", "The end date can't be before the start date.");
  const year = leaveYearOf(startDate, settings.yearStartMonth);
  if (leaveYearOf(endDate, settings.yearStartMonth) !== year) {
    throw badRequest("CROSSES_YEAR_END", "A request can't cross 31 March. Split it into two requests.");
  }
  if (startDate < person.joiningDate) throw badRequest("BEFORE_JOINING", "That date is before your joining date.");
  if (half !== "none" && !type.halfDayAllowed) throw badRequest("NO_HALF_DAY", `${leaveName(type.name, true)} can't be a half day. Half days are only for earned leave.`);

  const holidays = await holidaySet(startDate, endDate, db);
  const days = countLeaveDays(startDate, endDate, half, holidays);
  if (days <= 0) throw badRequest("NO_WORKING_DAYS", "Those dates are all weekends or holidays.");
  if (type.maxDays !== null && days > type.maxDays) {
    throw badRequest("TOO_LONG", `${leaveName(type.name, true)} allows at most ${type.maxDays} days in one request.`);
  }

  // Notice applies from a length on (Leave Policy: 3 or more days need 1 week's notice).
  const noticeApplies = type.noticeDays > 0 && days >= (type.noticeFromDays ?? 1);
  if (noticeApplies) {
    const earliest = addDays(today, type.noticeDays);
    if (startDate < earliest) {
      throw badRequest(
        "NOTICE",
        (type.noticeFromDays ?? 1) > 1
          ? `${type.name} of ${type.noticeFromDays} or more days needs ${type.noticeDays} days' notice. The earliest start is ${shortDate(earliest)}.`
          : `${type.name} needs ${type.noticeDays} days' notice. The earliest date is ${shortDate(earliest)}.`,
        { earliest },
      );
    }
  }
  const latestPast = addDays(today, -type.backdateDays);
  if (startDate < today && startDate < latestPast) {
    throw badRequest(
      "TOO_LATE",
      type.backdateDays > 0
        ? `${type.name} can be applied for up to ${type.backdateDays} days after. The earliest date is ${shortDate(latestPast)}.`
        : `${type.name} can't be for a past date.`,
    );
  }
  if (type.minServiceDays && addDays(person.joiningDate, type.minServiceDays) > startDate) {
    throw badRequest("TOO_SOON", `${type.name} needs at least ${type.minServiceDays} days with Venxr before it starts.`);
  }

  // No overlap with other leave. Two half days on the same date are fine if they're different halves.
  const overlap = await one<{ startDate: string; endDate: string; half: HalfDay }>(
    `SELECT start_date AS "startDate", end_date AS "endDate", half FROM leave_requests
     WHERE user_id = $1 AND status IN ('pending', 'approved') AND start_date <= $3 AND end_date >= $2
       AND ($4::uuid IS NULL OR id <> $4)
       AND NOT (half <> 'none' AND $5 <> 'none' AND half <> $5 AND start_date = end_date AND start_date = $2::date AND $2 = $3)
     ORDER BY start_date LIMIT 1`,
    [person.id, startDate, endDate, ignoreRequestId ?? null, half],
    db,
  );
  if (overlap) {
    const clash = overlap.startDate > startDate ? overlap.startDate : startDate;
    throw conflict("OVERLAP", `You already have leave on ${shortDate(clash)}.`);
  }
  const dates = workingDates(startDate, endDate, holidays);
  const dayClash = await one<{ date: string; kind: string }>(
    `SELECT date, kind FROM day_requests WHERE user_id = $1 AND status IN ('pending', 'approved') AND date = ANY($2::date[])
     ORDER BY date LIMIT 1`,
    [person.id, dates],
    db,
  );
  if (dayClash) {
    const what = dayClash.kind === "on_duty" ? "On duty" : "WFH";
    throw conflict("DAY_CLASH", `You have ${what} on ${shortDate(dayClash.date)}. Only one request per day.`);
  }

  if (type.unpaid) {
    const earned = await balanceFor(person, year, db);
    const onProbation = person.probationEndDate !== null && person.probationEndDate >= today;
    if (!onProbation && earned.available >= days) {
      throw badRequest("USE_EARNED_FIRST", `Unpaid leave is only for when your earned leave is used up. You have ${earned.available} days of earned leave left.`);
    }
    return { days, available: 0, after: 0, documentRequired: type.documentAfterDays !== null && days > type.documentAfterDays, leaveYear: year };
  }
  if (type.quotaDays !== null) {
    const q = await quotaLeft(person, type, startDate, db, ignoreRequestId);
    if (days > q.left) {
      throw badRequest(
        "NO_BALANCE",
        q.left > 0 ? `This needs ${days} days, but you have ${q.left} ${type.name} left ${q.word}.` : `You've used your ${leaveName(type.name)} ${q.word}.`,
        { available: q.left },
      );
    }
    return {
      days,
      available: q.left,
      after: Math.round((q.left - days) * 100) / 100,
      documentRequired: type.documentAfterDays !== null && days > type.documentAfterDays,
      leaveYear: year,
    };
  }

  const balance = await balanceFor(person, year, db);
  if (days > balance.available) {
    throw badRequest(
      "NO_BALANCE",
      balance.available > 0
        ? `This needs ${days} days, but you have ${balance.available} available.`
        : "You have no leave balance available.",
      { available: balance.available },
    );
  }
  return {
    days,
    available: balance.available,
    after: Math.round((balance.available - days) * 100) / 100,
    documentRequired: type.documentAfterDays !== null && days > type.documentAfterDays,
    leaveYear: year,
  };
}

/**
 * Who approves a request: the direct manager, or, if they are on leave today,
 * the next manager up. `null` means the shared HR queue.
 */
export async function resolveApprover(userId: string, db: Db = pool): Promise<string | null> {
  const next = await resolveApproverFrom(userId, db);
  return next === userId ? null : next;
}

/**
 * The approver for someone whose chain starts at `startId`'s manager: the first active manager
 * not on full-day leave today; a manager who is away and picked a cover sends it to the cover
 * (or HR, null). With no one above, HR (null).
 */
export async function resolveApproverFrom(startId: string, db: Db = pool): Promise<string | null> {
  const today = todayIST();
  let current = await one<{ managerId: string | null }>(`SELECT manager_id AS "managerId" FROM users WHERE id = $1`, [startId], db);
  const seen = new Set<string>([startId]);
  while (current?.managerId && !seen.has(current.managerId)) {
    const managerId = current.managerId;
    seen.add(managerId);
    const m = await one<{ active: boolean; onLeave: boolean; managerId: string | null }>(
      `SELECT u.status = 'active' AS active, u.manager_id AS "managerId",
              EXISTS (SELECT 1 FROM leave_requests l WHERE l.user_id = u.id AND l.status = 'approved'
                      AND l.half = 'none' AND $2 BETWEEN l.start_date AND l.end_date) AS "onLeave"
       FROM users u WHERE u.id = $1`,
      [managerId, today],
      db,
    );
    if (m && m.active && !m.onLeave) return managerId;
    if (m && m.active && m.onLeave) {
      const { coverFor } = await import("../lib/routing");
      const cover = await coverFor(managerId, today, db);
      if (cover !== undefined) return cover;
    }
    current = m ? { managerId: m.managerId } : undefined;
  }
  return null;
}
