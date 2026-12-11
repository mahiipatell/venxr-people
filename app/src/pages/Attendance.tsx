// My attendance (design: E08): month calendar coloured by day, and the selected day's detail.
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { eachDate, isWeekend } from "@venxr/shared/src/dates";
import { api } from "../lib/api";
import { clock, dayTitle, hoursMinutes, todayIST } from "../lib/format";
import { ErrorState, Icon, MonthGrid, Skeleton, Status, TopBar, cx } from "../components/kit";
import { useMe } from "../lib/auth";

type DayState = "present" | "wfh" | "leave" | "incomplete" | "corrected" | "holiday" | "off" | "absent" | "future";

const STYLE: Record<string, React.CSSProperties> = {
  present: { background: "var(--green-bg)", color: "var(--green-ink)" },
  wfh: { background: "var(--wfh-day)", color: "#050545" },
  leave: { background: "var(--lilac)", color: "#050545" },
  incomplete: { background: "var(--amber-bg)", color: "var(--amber-ink)", boxShadow: "inset 0 0 0 2px var(--amber)" },
  corrected: { background: "var(--green-bg)", color: "var(--green-ink)", boxShadow: "inset 0 0 0 2px var(--green-ink)" },
};
// Same order as the design (E08).
const LEGEND: [DayState, string][] = [
  ["present", "Present"],
  ["corrected", "Corrected by HR"],
  ["wfh", "WFH"],
  ["leave", "Leave"],
  ["incomplete", "Incomplete"],
];
const RING: Partial<Record<DayState, string>> = { corrected: "var(--green-ink)", incomplete: "var(--amber)" };

export default function MyAttendance() {
  const me = useMe();
  // Attendance is a bottom-bar tab for employees (no back button); managers reach it from Home.
  const lead = me.isManager || me.isHR;
  const today = todayIST();
  const [month, setMonth] = useState(today.slice(0, 7));
  const [selected, setSelected] = useState(today);
  const q = useQuery({ queryKey: ["history", month], queryFn: () => api<any>(`/attendance/history?month=${month}`) });

  const byDay = useMemo(() => {
    const m = new Map<string, { state: DayState; sessions: any[]; holiday?: string; leaveHalf?: string }>();
    if (!q.data) return m;
    const holidays = new Map<string, string>(q.data.holidays.map((h: any) => [h.date, h.name]));
    const leave = new Map<string, string>();
    for (const l of q.data.leave) for (const d of eachDate(l.startDate, l.endDate)) leave.set(d, l.half);
    const remote = new Set<string>(q.data.days.map((d: any) => d.date));
    for (const d of eachDate(`${month}-01`, `${month}-${new Date(Date.UTC(+month.slice(0, 4), +month.slice(5), 0)).getUTCDate()}`)) {
      const sessions = q.data.sessions.filter((s: any) => s.workDate === d).reverse();
      let state: DayState;
      if (sessions.some((s: any) => s.status === "incomplete")) state = "incomplete";
      else if (sessions.some((s: any) => s.status === "corrected")) state = "corrected";
      else if (sessions.length) state = sessions.every((s: any) => s.mode === "wfh" || s.mode === "on_duty") ? "wfh" : "present";
      else if (leave.has(d)) state = "leave";
      else if (holidays.has(d)) state = "holiday";
      else if (isWeekend(d)) state = "off";
      else if (d > today) state = remote.has(d) ? "wfh" : "future";
      else state = remote.has(d) ? "wfh" : "absent";
      m.set(d, { state, sessions, holiday: holidays.get(d), leaveHalf: leave.get(d) });
    }
    return m;
  }, [q.data, month, today]);

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const [d, v] of byDay) if (d <= today) c[v.state] = (c[v.state] ?? 0) + 1;
    return c;
  }, [byDay, today]);

  const day = byDay.get(selected);
  const first = day?.sessions[0];
  const last = day?.sessions[day.sessions.length - 1];
  const minutes = (day?.sessions ?? []).reduce((a: number, s: any) => a + (s.minutes ?? 0), 0);

  return (
    <>
      <TopBar title="Attendance" back={lead ? true : undefined} />
      <main className="bd pb">
        <WeekCard />
        {q.isPending ? (
          <Skeleton h={360} />
        ) : q.error ? (
          <ErrorState title="Couldn't load your attendance" onRetry={() => q.refetch()} />
        ) : (
          <>
            <section className="card" style={{ padding: 16, gap: 16 }}>
              <MonthGrid
                month={month}
                onMonth={(m) => {
                  setMonth(m);
                  setSelected(m === today.slice(0, 7) ? today : `${m}-01`);
                }}
                maxMonth={today.slice(0, 7)}
                cell={(d, n) => {
                  const v = byDay.get(d);
                  const coloured = Boolean(STYLE[v?.state ?? ""]);
                  // Selected: a navy ring outside the tile. Today: a navy ring inside (a circle when the day has no colour).
                  const inner = v && RING[v.state] ? `inset 0 0 0 2px ${RING[v.state]}` : d === today ? "inset 0 0 0 2px var(--navy)" : "";
                  const outer = d === selected ? "0 0 0 3px var(--navy)" : "";
                  return (
                    <button
                      className={cx("d", coloured && "tile", (v?.state === "off" || v?.state === "holiday") && "off")}
                      style={{
                        ...(STYLE[v?.state ?? ""] ?? {}),
                        boxShadow: [inner, outer].filter(Boolean).join(", ") || "none",
                        ...(d === selected || d === today ? { fontWeight: 700 } : {}),
                        ...(!coloured && d === selected && d !== today ? { background: "var(--lavender)" } : {}),
                      }}
                      aria-pressed={d === selected}
                      aria-label={`${dayTitle(d)}: ${labelFor(v?.state)}`}
                      onClick={() => setSelected(d)}
                    >
                      {n}
                    </button>
                  );
                }}
              />
              <div className="r8 wrap" style={{ gap: "8px 16px" }}>
                {LEGEND.map(([k, l]) => (
                  <span key={k} className="r8" style={{ font: "500 12px/16px var(--poppins)", color: "var(--ink)" }}>
                    <span className="legend" style={STYLE[k]} />{l} {counts[k] ?? 0}
                  </span>
                ))}
              </div>
            </section>

            {day && (
              <section className="card" style={{ padding: 16, gap: 16 }} aria-live="polite">
                <div className="r8 sp">
                  <h2 className="t3" style={{ fontWeight: 700 }}>{longDay(selected)}</h2>
                  <DayStatus state={day.state === "absent" && selected === today ? "future" : day.state} today={selected === today} />
                </div>
                {day.holiday && <p className="p muted"><Icon name="sun" size="s" /> {day.holiday}</p>}
                {day.sessions.length > 0 ? (
                  <>
                    <div className="row" style={{ gap: 8 }}>
                      {[["Check in", clock(first.inAt)], ["Check out", last.outAt ? clock(last.outAt) : last.status === "open" ? "Now" : "None"], ["Worked", hoursMinutes(minutes)]].map(([k, v]) => (
                        <div key={k} className="col" style={{ gap: 0, flex: 1 }}>
                          <span className="s">{k}</span>
                          <span className="p b">{v}</span>
                        </div>
                      ))}
                    </div>
                    <PauseLine sessions={day.sessions} />
                    <p className="s r8"><Icon name={first.mode === "wfh" ? "home" : first.mode === "on_duty" ? "briefcase" : "pin"} size="s" />
                      <span>
                        {[...new Set(day.sessions.map((s: any) => s.locationName ?? (s.mode === "wfh" ? "Work from home" : "On duty")))].join(", ")}
                        {day.sessions.length > 1 ? ` · ${day.sessions.length} sessions` : ""}
                        {day.state === "corrected" && last.correctedAt ? ` · check-out added by HR on ${shortDayMonth(last.correctedAt)}` : ""}
                      </span>
                    </p>
                    {day.state === "incomplete" && <p className="hint">No check-out was recorded. Report your check-out time from Home within 3 days.</p>}
                  </>
                ) : (
                  <p className="p muted">{day.state === "leave" ? `On leave${day.leaveHalf && day.leaveHalf !== "none" ? ` (${day.leaveHalf} half)` : ""}.` : day.state === "future" ? "Not yet." : day.state === "off" ? "Weekly off." : day.state === "holiday" ? "Holiday." : selected === today ? "You haven't checked in today." : "No check-in."}</p>
                )}
              </section>
            )}
          </>
        )}
      </main>
    </>
  );
}

function labelFor(s: DayState | undefined) {
  return { present: "Present", wfh: "WFH", leave: "Leave", incomplete: "Incomplete", corrected: "Corrected by HR", holiday: "Holiday", off: "Weekly off", absent: "No check-in", future: "Upcoming" }[s ?? "future"];
}

/** Paused time for a day, and every pause when tapped (time outside the office boundary). */
function PauseLine({ sessions }: { sessions: any[] }) {
  const [open, setOpen] = useState(false);
  const paused = sessions.reduce((a, x) => a + (x.pausedMinutes ?? 0), 0);
  const count = sessions.reduce((a, x) => a + (x.pauses ?? 0), 0);
  const ids = sessions.filter((x) => x.pauses > 0).map((x) => x.id);
  const q = useQuery({
    queryKey: ["pauses", ids.join(",")],
    queryFn: async () => (await Promise.all(ids.map((id) => api<{ pauses: any[] }>(`/attendance/sessions/${id}/pauses`)))).flatMap((r) => r.pauses),
    enabled: open && ids.length > 0,
  });
  if (!count) return null;
  return (
    <div className="col" style={{ gap: 4 }}>
      <button className="lnk" style={{ fontSize: 12, alignSelf: "flex-start" }} aria-expanded={open} onClick={() => setOpen(!open)}>
        Paused {hoursMinutes(paused)} · {count} {count === 1 ? "pause" : "pauses"} outside the office
      </button>
      {open && (q.data ?? []).map((p, i) => (
        <p key={i} className="s">{clock(p.startedAt)} to {p.endedAt ? clock(p.endedAt) : "now"} · {p.endedAt ? hoursMinutes(p.minutes) : "ongoing"}</p>
      ))}
    </div>
  );
}

function WeekCard() {
  const q = useQuery({ queryKey: ["attendance-week"], queryFn: () => api<{ onSiteMinutes: number; pausedMinutes: number; days: number }>("/attendance/week"), refetchInterval: 60_000 });
  if (!q.data) return null;
  const h = (m: number) => `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
  return (
    <section className="card" style={{ gap: 8 }} aria-label="This week">
      <h2 className="t3" style={{ fontWeight: 700 }}>This week</h2>
      <div className="row">
        <div className="col" style={{ gap: 0, flex: 1 }}><p className="s">On site</p><p className="p b">{h(q.data.onSiteMinutes)}</p></div>
        <div className="col" style={{ gap: 0, flex: 1 }}><p className="s">Paused</p><p className="p b">{h(q.data.pausedMinutes)}</p></div>
        <div className="col" style={{ gap: 0, flex: 1 }}><p className="s">Days</p><p className="p b">{q.data.days}</p></div>
      </div>
    </section>
  );
}

function DayStatus({ state, today }: { state: DayState; today?: boolean }) {
  const tone = ({ present: "ok", corrected: "ok", wfh: "nav", leave: "lil", incomplete: "wait", absent: "bad", holiday: "gry", off: "gry", future: "gry" } as const)[state];
  return <Status tone={tone}>{today && state === "future" ? "Not checked in yet" : labelFor(state)}</Status>;
}

const longDay = (d: string) => {
  const t = new Date(`${d}T00:00:00Z`);
  return `${t.toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" })}, ${t.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })}`;
};
const shortDayMonth = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
