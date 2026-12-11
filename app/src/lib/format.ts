import { shortDate } from "@venxr/shared/src/dates";

const IST = "Asia/Kolkata";

export function time(iso: string | Date | null | undefined): string {
  if (!iso) return "–";
  return new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: IST });
}

/** 495 → "8h 15m" */
export function hoursMinutes(minutes: number): string {
  const m = Math.max(0, Math.floor(minutes));
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

/** 495 → "08:15", for the live counter */
export function hhmm(minutes: number): string {
  const m = Math.max(0, Math.floor(minutes));
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

export function dateRange(start: string, end: string): string {
  return start === end ? shortDate(start) : `${shortDate(start)} – ${shortDate(end)}`;
}

export function weekday(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", timeZone: "UTC" });
}

export function longDate(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
}

export function ago(iso: string): string {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: IST });
}

export function days(n: number): string {
  return `${n} ${n === 1 ? "day" : "days"}`;
}

export function greeting(): string {
  const h = Number(new Date().toLocaleTimeString("en-GB", { hour: "2-digit", hour12: false, timeZone: IST }));
  return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}

export { shortDate };

/** "2025-12-01" → "1 Dec 2025" */
export function longYearDate(date: string | null | undefined): string {
  if (!date) return "–";
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

/** "2026-12-10" → "Thursday, 10 Dec" */
export function dayTitle(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short", timeZone: "UTC" });
}

/** "2026-12-10" → "Thu 10 Dec" */
export function shortDay(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).replace(",", "");
}

/** Dates as the design writes them: "Thu 17 to Fri 18 Dec", "Tue 22, Wed 23, Tue 29 Dec". */
export function dayList(dates: string[]): string {
  if (dates.length === 0) return "";
  const parts = dates.map((d) => shortDay(d));
  if (dates.length === 1) return parts[0]!;
  const sameMonth = dates.every((d) => d.slice(0, 7) === dates[0]!.slice(0, 7));
  const strip = (p: string) => (sameMonth ? p.replace(/ \w+$/, "") : p);
  return parts.map((p, i) => (i === parts.length - 1 ? p : strip(p))).join(", ");
}

export function dayRange(start: string, end: string): string {
  if (start === end) return shortDay(start);
  const a = shortDay(start);
  const b = shortDay(end);
  return start.slice(0, 7) === end.slice(0, 7) ? `${a.replace(/ \w+$/, "")} to ${b}` : `${a} to ${b}`;
}

/** Today's date in India, YYYY-MM-DD. */
export function todayIST(): string {
  return new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
}

/** "9:42 AM" style, but "9:42" without the period when `bare`. */
export function clock(iso: string | Date | null | undefined, bare = false): string {
  if (!iso) return "–";
  const t = new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: IST });
  return bare ? t.replace(/ [AP]M$/, "") : t;
}

/** "10:00" → "10 AM", "09:30" → "9:30 AM", "19:00" → "7 PM". */
export function shiftTime(hm: string): string {
  const [h, m] = hm.split(":").map(Number);
  const h12 = h % 12 || 12;
  return `${h12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "AM" : "PM"}`;
}

export const DEFAULT_SHIFT = { start: "10:00", end: "19:00" };

/** Length of the shift in minutes. */
export function shiftMinutes(s: { start: string; end: string }): number {
  const toMin = (hm: string) => { const [h, m] = hm.split(":").map(Number); return h * 60 + m; };
  return Math.max(60, toMin(s.end) - toMin(s.start));
}

/** 234000 paise → "₹2,340". */
export function rupees(paise: number | null | undefined): string {
  return `₹${Math.round((paise ?? 0) / 100).toLocaleString("en-IN")}`;
}
