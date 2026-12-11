// Team (design: M03, M04): who's where today, attendance by day with CSV export, and the leave calendar.
import { leaveName } from "@venxr/shared/src/leave";
import { useState } from "react";
import { Link, NavLink, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { addDays, firstOfMonth } from "@venxr/shared/src/dates";
import { api, downloadCsv } from "../lib/api";
import { useMe } from "../lib/auth";
import { DEFAULT_SHIFT, clock, dayRange, dayTitle, days, hoursMinutes, shiftTime, shortDay, todayIST } from "../lib/format";
import { Avatar, EmptyState, ErrorState, Field, Icon, MonthGrid, Sheet, Skeleton, Spinner, Status, TopBar, cx, useToast } from "../components/kit";

export default function Team() {
  const { tab = "today" } = useParams();
  const today = useQuery({ queryKey: ["team-today"], queryFn: () => api<{ date: string; people: any[]; shift?: { start: string; end: string } }>("/team/today"), refetchInterval: 30_000 });
  return (
    <>
      <TopBar title="Team" sub={today.data ? `${shortDay(today.data.date).replace(/ (\d+)/, ", $1")} · ${today.data.people.length} people` : " "} />
      <main className="bd pb">
        <nav className="seg" aria-label="Team views">
          <NavLink to="/team" end className={({ isActive }) => (isActive ? "on" : "")}>Today</NavLink>
          <NavLink to="/team/attendance" className={({ isActive }) => (isActive ? "on" : "")}>Attendance</NavLink>
          <NavLink to="/team/calendar" className={({ isActive }) => (isActive ? "on" : "")}>Calendar</NavLink>
        </nav>
        {tab === "attendance" ? <AttendanceView /> : tab === "calendar" ? <CalendarView /> : <TodayView q={today} />}
        <Link to="/team/reviews" className="li" style={{ padding: 16, gap: 16 }}>
          <span className="sq ok"><Icon name="target" /></span>
          <span className="col" style={{ gap: 0, flex: 1 }}><span className="p b">Goals and reviews</span><span className="s">Agree goals, rate your reports</span></span>
          <Icon name="next" />
        </Link>
      </main>
    </>
  );
}

const SECTIONS = [
  { key: "not_in", label: "Not checked in" },
  { key: "in_office", label: "In office" },
  { key: "wfh", label: "Working from home" },
  { key: "on_duty", label: "On duty" },
  { key: "on_leave", label: "On leave" },
] as const;

const GROUP_CHIP: Record<string, { t: string; tone: "ok" | "nav" | "lil" | "wait" }> = {
  in_office: { t: "Office", tone: "ok" },
  wfh: { t: "WFH", tone: "nav" },
  on_duty: { t: "On duty", tone: "nav" },
  on_leave: { t: "Leave", tone: "lil" },
  not_in: { t: "Not in", tone: "wait" },
};

function TodayView({ q }: { q: ReturnType<typeof useQuery<{ date: string; people: any[]; shift?: { start: string; end: string } }>> }) {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [by, setBy] = useState<"status" | "lead">("status");
  if (q.isPending) return <><Skeleton h={88} /><Skeleton h={240} /></>;
  if (q.error) return <ErrorState title="Couldn't load your team" onRetry={() => q.refetch()} />;
  const people = q.data!.people;
  if (people.length === 0) return <EmptyState icon="users" title="No one reports to you yet" body="When HR adds people under you, they show up here." />;
  const n = (k: string) => people.filter((p) => p.group === k).length;
  const tiles: [string, number, "ok" | "nav" | "lil" | "wait"][] = [
    ["Office", n("in_office"), "ok"],
    ["WFH", n("wfh") + n("on_duty"), "nav"],
    ["Leave", n("on_leave"), "lil"],
    ["Not in", n("not_in"), "wait"],
  ];
  // A senior manager sees people under several leads; let them group by lead (design M03).
  const leads = [...new Map(people.map((p) => [p.managerId ?? "none", p.managerName ?? "No manager"])).entries()];
  return (
    <>
      <div className="row" style={{ gap: 8 }}>
        {tiles.map(([l, c, t]) => (
          <div key={l} className="col" style={{ flex: 1, gap: 4, background: "var(--card)", border: "1px solid var(--lavender)", borderRadius: 16, padding: 8, alignItems: "center" }}>
            <span className="t2" style={{ fontSize: 20 }}>{c}</span>
            <Status tone={t}>{l}</Status>
          </div>
        ))}
      </div>
      {leads.length > 1 && (
        <div className="r8" role="radiogroup" aria-label="Group by">
          {(["status", "lead"] as const).map((v) => (
            <button key={v} role="radio" aria-checked={by === v} className={cx("chip", by === v && "sel")} onClick={() => setBy(v)}>{v === "status" ? "By status" : "By lead"}</button>
          ))}
        </div>
      )}
      {by === "lead" && leads.length > 1 && leads.map(([id, name]) => {
        const list = people.filter((p) => (p.managerId ?? "none") === id);
        return (
          <section key={id} className="card" style={{ padding: 16, gap: 8 }}>
            <h2 className="s b" style={{ color: "var(--navy)" }}>{name}'s team · {list.length}</h2>
            {list.map((p) => (
              <div key={p.id} className="row" style={{ gap: 8 }}>
                <div style={{ flex: 1, minWidth: 0 }}><PersonRow p={p} group={p.group} shiftStart={q.data!.shift?.start ?? DEFAULT_SHIFT.start} /></div>
                {p.group !== "on_leave" && <Status tone={GROUP_CHIP[p.group]?.tone ?? "wait"}>{GROUP_CHIP[p.group]?.t ?? p.group}</Status>}
              </div>
            ))}
          </section>
        );
      })}
      {(by === "status" || leads.length < 2) && SECTIONS.map((s) => {
        const list = people.filter((p) => p.group === s.key);
        if (!list.length) return null;
        const limit = open[s.key] ? list.length : 4;
        return (
          <section key={s.key} className="card" style={{ padding: 16, gap: 8 }}>
            <h2 className="s b" style={{ color: "var(--navy)" }}>{s.label} · {list.length}</h2>
            {list.slice(0, limit).map((p) => <PersonRow key={p.id} p={p} group={s.key} shiftStart={q.data!.shift?.start ?? DEFAULT_SHIFT.start} />)}
            {list.length > limit && <button className="lnk" style={{ alignSelf: "flex-start" }} onClick={() => setOpen({ ...open, [s.key]: true })}>Show {list.length - limit} more</button>}
          </section>
        );
      })}
    </>
  );
}

function PersonRow({ p, group, shiftStart }: { p: any; group: string; shiftStart: string }) {
  const toast = useToast();
  const nudge = useMutation({
    mutationFn: () => api<{ alreadySent: boolean }>(`/team/nudge/${p.id}`, { body: {} }),
    onSuccess: (r) => toast({ text: r.alreadySent ? `${p.name.split(" ")[0]} was already reminded today` : `Reminder sent to ${p.name.split(" ")[0]}`, tone: r.alreadySent ? "info" : "ok" }),
    onError: (e) => toast({ text: e.message, tone: "info" }),
  });
  const sub =
    group === "not_in"
      ? `Shift started ${shiftTime(shiftStart)}`
      : group === "on_leave"
        ? p.backOn
          ? `Back ${shortDay(p.backOn).replace(/ (\d+)/, ", $1")}`
          : "On leave"
        : p.checkedIn
          ? `${group === "in_office" ? clock(p.checkedInAt) : `Checked in ${clock(p.checkedInAt)}`}${p.locationName && group === "in_office" ? ` · ${p.locationName}` : ""}`
          : "Not checked in yet";
  return (
    <div className="row" style={{ gap: 8, minHeight: 48 }}>
      <Avatar name={p.name} photoUrl={p.photoUrl} size="sm" />
      <Link to={`/people/${p.id}`} className="col" style={{ gap: 0, flex: 1, minWidth: 0, textDecoration: "none", color: "inherit" }}>
        <span className="p b" style={{ lineHeight: "20px" }}>{p.name}</span>
        <span className="s">{sub}{p.halfDayLeave ? ` · half-day leave` : ""}</span>
      </Link>
      {group === "not_in" && (
        <button className="btn sm sec" style={{ width: "auto" }} disabled={nudge.isPending} onClick={() => nudge.mutate()}>
          {nudge.isPending ? <Spinner /> : null}Nudge
        </button>
      )}
      {group === "on_leave" && <Status tone="lil">On leave</Status>}
      {p.workingNow && group !== "not_in" && <span aria-label="Working now" style={{ width: 8, height: 8, borderRadius: 999, background: "var(--green)", flex: "none" }} />}
    </div>
  );
}

function AttendanceView() {
  const me = useMe();
  const toast = useToast();
  const [date, setDate] = useState(todayIST());
  const [exporting, setExporting] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const q = useQuery({ queryKey: ["team-attendance", date], queryFn: () => api<{ rows: any[] }>(`/team/attendance?date=${date}`) });
  const rows = q.data?.rows ?? [];
  const limit = showAll ? rows.length : 10;

  return (
    <>
      <div className="row" style={{ gap: 8 }}>
        <button className="ib" style={{ width: 40, height: 40, border: "1px solid var(--periwinkle)", background: "var(--card)", color: "var(--navy)" }} aria-label="Previous day" onClick={() => setDate(addDays(date, -1))}><Icon name="back" /></button>
        <label className="in" style={{ flex: 1, position: "relative" }}>
          {dayTitle(date)}
          <Icon name="cal" />
          <input type="date" value={date} max={todayIST()} onChange={(e) => e.target.value && setDate(e.target.value)} style={{ position: "absolute", inset: 0, opacity: 0 }} aria-label="Pick a day" />
        </label>
        <button className="ib" style={{ width: 40, height: 40, border: "1px solid var(--periwinkle)", background: "var(--card)", color: "var(--navy)" }} aria-label="Next day" disabled={date >= todayIST()} onClick={() => setDate(addDays(date, 1))}><Icon name="next" /></button>
      </div>
      {q.isPending ? (
        <Skeleton h={320} />
      ) : q.error ? (
        <ErrorState title="Couldn't load attendance" onRetry={() => q.refetch()} />
      ) : (
        <section className="card" style={{ padding: 16, gap: 8 }}>
          <div className="r8 sp">
            <h2 className="t3">{rows.length} people</h2>
            <button className="btn sm sec" style={{ width: "auto" }} onClick={() => setExporting(true)}><Icon name="download" size="s" />Export CSV</button>
          </div>
          {rows.slice(0, limit).map((r) => {
            const onLeave = r.leaveType && (!r.firstIn || (r.leaveHalf && r.leaveHalf !== "none"));
            const where = onLeave
              ? (r.leaveHalf && r.leaveHalf !== "none" ? "Half-day leave" : "On leave")
              : r.modes.includes("wfh") || (!r.modes.length && r.approvedDay === "wfh") ? "WFH"
              : r.modes.includes("on_duty") || (!r.modes.length && r.approvedDay === "on_duty") ? "On duty"
              : r.modes.includes("client") ? "Client site" : r.modes.length ? "Office" : null;
            return (
              <div key={r.id} className="row" style={{ gap: 8, minHeight: 56, borderTop: "1px solid var(--lavender)", paddingTop: 8 }}>
                <div className="col" style={{ gap: 0, flex: 1, minWidth: 0 }}>
                  <span className="p b">{r.name}</span>
                  <span className="s">
                    {r.firstIn ? `${clock(r.firstIn)} to ${r.openNow ? "now" : r.incomplete ? "no check-out" : clock(r.lastOut)} · ${r.incomplete ? "0 min" : hoursMinutes(r.minutes)}` : r.leaveType ? leaveName(r.leaveType, true) : r.approvedDay ? "No check-in yet" : "No check-in"}
                  </span>
                </div>
                {r.incomplete ? <Status tone="bad">Incomplete</Status> : r.corrected ? <Status tone="ok">Corrected</Status> : where ? <Status tone={where === "WFH" || where === "On duty" ? "nav" : where.includes("leave") ? "lil" : "ok"}>{where}</Status> : null}
              </div>
            );
          })}
          {rows.length > limit && <button className="lnk" style={{ alignSelf: "flex-start" }} onClick={() => setShowAll(true)}>Show {rows.length - limit} more</button>}
          {rows.some((r) => r.incomplete) && <p className="hint">Incomplete days update once the person reports a check-out time and HR approves.</p>}
        </section>
      )}
      {exporting && <ExportSheet hr={me.isHR} people={rows.length} onClose={() => setExporting(false)} onError={(m) => toast({ text: m, tone: "info" })} />}
    </>
  );
}

function ExportSheet({ hr, people, onClose, onError }: { hr: boolean; people: number; onClose: () => void; onError: (m: string) => void }) {
  const today = todayIST();
  const [from, setFrom] = useState(firstOfMonth(today));
  const [to, setTo] = useState(today);
  const [busy, setBusy] = useState(false);
  let workdays = 0;
  for (let d = from; d <= to && workdays < 200; d = addDays(d, 1)) if (![0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay())) workdays++;
  return (
    <Sheet title="Export attendance" onClose={onClose}>
      <div className="row" style={{ gap: 16 }}>
        <Field label="From" htmlFor="ef"><input id="ef" className="in" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="To" htmlFor="et"><input id="et" className="in" type="date" value={to} min={from} max={today} onChange={(e) => setTo(e.target.value)} /></Field>
      </div>
      <p className="hint">One row per person per day: check-in, check-out, minutes, location. {hr ? "Everyone you can see." : "Your reporting line only."} Up to 3 months at a time.</p>
      <button
        className="btn busy"
        disabled={busy || !from || !to}
        onClick={async () => {
          setBusy(true);
          try {
            await downloadCsv(`/team/attendance.csv?from=${from}&to=${to}`, `venxr-attendance-${from}-to-${to}.csv`);
            onClose();
          } catch (e: any) {
            onError(e.message);
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? <Spinner white /> : <Icon name="download" />}Export CSV · {people} people, {workdays} workdays
      </button>
      <button className="btn sec" onClick={onClose}>Cancel</button>
    </Sheet>
  );
}

function CalendarView() {
  const navigate = useNavigate();
  const today = todayIST();
  const [month, setMonth] = useState(today.slice(0, 7));
  const [selected, setSelected] = useState<string | null>(today);
  const q = useQuery({ queryKey: ["team-calendar", month], queryFn: () => api<{ leave: any[]; holidays: any[]; isHR: boolean }>(`/team/calendar?month=${month}`) });
  const onDay = (d: string) => (q.data?.leave ?? []).filter((l) => l.startDate <= d && l.endDate >= d && ![0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay()));
  const holiday = (d: string) => q.data?.holidays.find((h) => h.date === d);
  const list = selected ? onDay(selected) : [];

  return (
    <>
      <section className="card" style={{ padding: 16, gap: 8 }}>
        {q.isPending ? <Skeleton h={320} /> : q.error ? <ErrorState title="Couldn't load the calendar" onRetry={() => q.refetch()} /> : (
          <MonthGrid
            month={month}
            onMonth={(m) => { setMonth(m); setSelected(null); }}
            cell={(d, n) => {
              const l = onDay(d);
              const pending = l.filter((x) => x.status === "pending").length;
              const approved = l.length - pending;
              return (
                <button
                  className={cx("d tall", (holiday(d) || [0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay())) && "off")}
                  style={{ background: d === today ? "var(--lavender)" : undefined, boxShadow: d === selected ? "inset 0 0 0 2px var(--navy)" : undefined }}
                  aria-pressed={d === selected}
                  aria-label={`${dayTitle(d)}${l.length ? `, ${l.length} on leave` : ""}${holiday(d) ? `, ${holiday(d)!.name}` : ""}`}
                  onClick={() => setSelected(d)}
                >
                  {n}
                  {l.length > 0 && (
                    <span className="badges">
                      {pending > 0 && <span className="mini" style={{ background: "var(--amber)" }}>{pending}</span>}
                      {approved > 0 && <span className="mini" style={{ background: "var(--green)" }}>{approved}</span>}
                    </span>
                  )}
                </button>
              );
            }}
            footer={
              <p className="hint">
                <span className="mini" style={{ background: "var(--amber)" }}>1</span> Pending
                <span className="mini" style={{ background: "var(--green)", marginLeft: 8 }}>1</span> Approved · Tap a day to see who.
              </p>
            }
          />
        )}
      </section>
      {selected && q.data && (
        <section className="card" style={{ padding: 16, gap: 8 }} aria-live="polite">
          <h2 className="t3">{dayTitle(selected)} · {list.length} on leave</h2>
          {holiday(selected) && <p className="s"><Icon name="sun" size="s" /> {holiday(selected)!.name}</p>}
          {list.length === 0 && <p className="p muted">No one is on leave.</p>}
          {list.map((l) => (
            <div key={l.id} className="col" style={{ gap: 4, borderTop: "1px solid var(--lavender)", paddingTop: 8 }}>
              <div className="row" style={{ gap: 8 }}>
                <Avatar name={l.name} size="sm" />
                <div className="col" style={{ gap: 0, flex: 1, minWidth: 0 }}>
                  <span className="p b">{l.name}</span>
                  <span className="s">{l.typeName} · {dayRange(l.startDate, l.endDate)} · {l.half !== "none" ? "half day" : days(l.days)}</span>
                </div>
                <Status tone={l.status === "pending" ? "wait" : "ok"}>{l.status === "pending" ? "Pending" : "On leave"}</Status>
              </div>
              {l.status === "pending" && <button className="lnk" style={{ alignSelf: "flex-start" }} onClick={() => navigate("/approvals")}>Review {l.name.split(" ")[0]}'s request</button>}
            </div>
          ))}
        </section>
      )}
    </>
  );
}
