// My attendance (design: E08): month calendar coloured by day, and the selected day's detail.
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { eachDate, isWeekend } from "@venxr/shared/src/dates";
import { api } from "../lib/api";
import { clock, dayTitle, hoursMinutes, todayIST } from "../lib/format";
import { ErrorState, Icon, MonthGrid, Skeleton, Status, TopBar, cx } from "../components/kit";

type DayState = "present" | "wfh" | "leave" | "incomplete" | "corrected" | "holiday" | "off" | "absent" | "future";

const STYLE: Record<string, React.CSSProperties> = {
  present: { background: "var(--green-bg)", color: "var(--green-ink)" },
  wfh: { background: "var(--periwinkle)", color: "var(--navy)" },
  leave: { background: "var(--lilac)", color: "var(--navy)" },
  incomplete: { background: "var(--amber-bg)", color: "var(--amber-ink)", boxShadow: "inset 0 0 0 2px var(--amber)" },
  corrected: { background: "var(--green-bg)", color: "var(--green-ink)", boxShadow: "inset 0 0 0 2px var(--green-ink)" },
};
const LEGEND: [DayState, string][] = [
  ["present", "Office"],
  ["wfh", "WFH or On duty"],
  ["leave", "Leave"],
  ["incomplete", "Incomplete"],
  ["corrected", "Corrected by HR"],
];

export default function MyAttendance() {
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
      <TopBar title="My attendance" />
      <main className="bd pb">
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
                  return (
                    <button
                      className={cx("d tile", (v?.state === "off" || v?.state === "holiday") && "off", d === today && "today", d === selected && !STYLE[v?.state ?? ""] && "sel")}
                      style={{ ...(STYLE[v?.state ?? ""] ?? {}), ...(d === selected && STYLE[v?.state ?? ""] ? { boxShadow: "inset 0 0 0 2px var(--navy)", fontWeight: 700 } : {}) }}
                      aria-pressed={d === selected}
                      aria-label={`${dayTitle(d)}: ${labelFor(v?.state)}`}
                      onClick={() => setSelected(d)}
                    >
                      {n}
                    </button>
                  );
                }}
              />
              <div className="col" style={{ gap: 8 }}>
                {LEGEND.map(([k, l]) => (
                  <div key={k} className="r8 sp">
                    <span className="r8 s"><span className="legend" style={STYLE[k]} />{l}</span>
                    <span className="s b">{counts[k] ?? 0}</span>
                  </div>
                ))}
              </div>
            </section>

            {day && (
              <section className="card" style={{ padding: 16, gap: 16 }} aria-live="polite">
                <div className="r8 sp">
                  <h2 className="t3">{dayTitle(selected)}</h2>
                  <DayStatus state={day.state} />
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
                    <p className="s"><Icon name={first.mode === "wfh" ? "home" : first.mode === "on_duty" ? "briefcase" : "pin"} size="s" /> {[...new Set(day.sessions.map((s: any) => s.locationName ?? (s.mode === "wfh" ? "Work from home" : "On duty")))].join(", ")}{day.sessions.length > 1 ? ` · ${day.sessions.length} sessions` : ""}</p>
                    {day.state === "incomplete" && <p className="hint">No check-out was recorded. Report your check-out time from Home within 3 days.</p>}
                  </>
                ) : (
                  <p className="p muted">{day.state === "leave" ? `On leave${day.leaveHalf && day.leaveHalf !== "none" ? ` (${day.leaveHalf} half)` : ""}.` : day.state === "future" ? "Not yet." : day.state === "off" ? "Weekly off." : day.state === "holiday" ? "Holiday." : "No check-in."}</p>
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
  return { present: "Office", wfh: "WFH", leave: "Leave", incomplete: "Incomplete", corrected: "Corrected by HR", holiday: "Holiday", off: "Weekly off", absent: "No check-in", future: "Upcoming" }[s ?? "future"];
}

function DayStatus({ state }: { state: DayState }) {
  const tone = ({ present: "ok", corrected: "ok", wfh: "nav", leave: "lil", incomplete: "wait", absent: "bad", holiday: "gry", off: "gry", future: "gry" } as const)[state];
  return <Status tone={tone}>{labelFor(state)}</Status>;
}
