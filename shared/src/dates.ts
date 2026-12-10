// Date helpers. Venxr works in India Standard Time (UTC+05:30, no daylight saving),
// so a "work date" is always the calendar date in IST, written as YYYY-MM-DD.
// Date-only values are handled as strings to avoid time-zone surprises.

export const IST_OFFSET_MS = 330 * 60 * 1000;

/** The IST calendar date (YYYY-MM-DD) of an instant. */
export function toISTDate(instant: Date): string {
  return new Date(instant.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** "HH:mm" in IST for an instant. */
export function toISTTime(instant: Date): string {
  return new Date(instant.getTime() + IST_OFFSET_MS).toISOString().slice(11, 16);
}

/** The UTC instant for a work date and an IST clock time ("HH:mm"). */
export function istDateTime(workDate: string, time: string): Date {
  return new Date(Date.parse(`${workDate}T${time}:00.000Z`) - IST_OFFSET_MS);
}

export function addDays(date: string, days: number): string {
  const t = Date.parse(`${date}T00:00:00.000Z`) + days * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}

/** 0 = Sunday … 6 = Saturday */
export function dayOfWeek(date: string): number {
  return new Date(`${date}T00:00:00.000Z`).getUTCDay();
}

export function isWeekend(date: string): boolean {
  const d = dayOfWeek(date);
  return d === 0 || d === 6;
}

/** Every date from start to end, inclusive. */
export function eachDate(start: string, end: string): string[] {
  const out: string[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) out.push(d);
  return out;
}

export function firstOfMonth(date: string): string {
  return `${date.slice(0, 7)}-01`;
}

export function addMonths(monthStart: string, months: number): string {
  const y = Number(monthStart.slice(0, 4));
  const m = Number(monthStart.slice(5, 7)) - 1 + months;
  const year = y + Math.floor(m / 12);
  const month = ((m % 12) + 12) % 12;
  return `${year}-${String(month + 1).padStart(2, "0")}-01`;
}

export function lastOfMonth(date: string): string {
  return addDays(addMonths(firstOfMonth(date), 1), -1);
}

/**
 * Leave year number for a date. With an April start, leave year 2026
 * runs from 2026-04-01 to 2027-03-31.
 */
export function leaveYearOf(date: string, startMonth = 4): number {
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(5, 7));
  return m >= startMonth ? y : y - 1;
}

export function leaveYearRange(year: number, startMonth = 4): { start: string; end: string } {
  const start = `${year}-${String(startMonth).padStart(2, "0")}-01`;
  const end = addDays(addMonths(start, 12), -1);
  return { start, end };
}

/** "12 Dec" style label, for messages. */
export function shortDate(date: string): string {
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return `${Number(date.slice(8, 10))} ${months[Number(date.slice(5, 7)) - 1]}`;
}

export function monthName(date: string): string {
  const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  return months[Number(date.slice(5, 7)) - 1];
}
