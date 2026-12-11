// HR admin › Attendance: everyone for any day, with check-in, check-out, hours worked,
// and whether they're on leave or approved WFH / On duty. Women's health days show as WFH.
import { leaveName } from "@venxr/shared/src/leave";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { addDays } from "@venxr/shared/src/dates";
import { api, downloadCsv } from "../../lib/api";
import { clock, dayTitle, hoursMinutes, todayIST } from "../../lib/format";
import { ErrorText, Icon, Skeleton, Spinner, Status, useToast } from "../../components/kit";
import { Head } from "./Admin";

type Row = {
  id: string; name: string; designation: string; department: string; employeeCode: string;
  firstIn: string | null; lastOut: string | null; minutes: number; openNow: boolean; incomplete: boolean; corrected: boolean;
  modes: string[]; locations: string[]; approvedDay: "wfh" | "on_duty" | null; leaveType: string | null; leaveHalf: string | null;
};

type Kind = "office" | "wfh" | "on_duty" | "leave" | "half" | "absent";

function statusOf(r: Row): { kind: Kind; label: string; tone: "ok" | "nav" | "lil" | "wait" | "bad" } {
  if (r.leaveType && r.leaveHalf && r.leaveHalf !== "none") return { kind: "half", label: `Half-day ${leaveName(r.leaveType)}`, tone: "lil" };
  if (r.leaveType && !r.firstIn) return { kind: "leave", label: leaveName(r.leaveType, true), tone: "lil" };
  if (r.modes.includes("office") || r.modes.includes("client")) return { kind: "office", label: r.modes.includes("client") ? "Client site" : "Office", tone: "ok" };
  if (r.modes.includes("on_duty") || r.approvedDay === "on_duty") return { kind: "on_duty", label: "On duty", tone: "nav" };
  if (r.modes.includes("wfh") || r.approvedDay === "wfh") return { kind: "wfh", label: "WFH", tone: "nav" };
  return { kind: "absent", label: "Not checked in", tone: "wait" };
}

const FILTERS: [Kind | "all", string][] = [["all", "Everyone"], ["office", "In office"], ["wfh", "WFH"], ["on_duty", "On duty"], ["leave", "On leave"], ["absent", "Not checked in"]];

export function AttendanceAdmin() {
  const toast = useToast();
  const today = todayIST();
  const [date, setDate] = useState(today);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Kind | "all">("all");
  const [busy, setBusy] = useState(false);
  const q = useQuery({ queryKey: ["admin-attendance", date], queryFn: () => api<{ rows: Row[] }>(`/team/attendance?date=${date}&all=1`), refetchInterval: date === today ? 60_000 : false });

  const all = q.data?.rows ?? [];
  const withStatus = useMemo(() => all.map((r) => ({ r, s: statusOf(r) })), [all]);
  const counts = useMemo(() => {
    const c: Record<string, number> = { all: withStatus.length };
    for (const { s } of withStatus) { const k = s.kind === "half" ? "leave" : s.kind; c[k] = (c[k] ?? 0) + 1; }
    return c;
  }, [withStatus]);
  const term = search.trim().toLowerCase();
  const shown = withStatus.filter(({ r, s }) =>
    (filter === "all" || s.kind === filter || (filter === "leave" && s.kind === "half")) &&
    (!term || `${r.name} ${r.employeeCode} ${r.department} ${r.designation}`.toLowerCase().includes(term)));

  const times = (r: Row) => (r.firstIn ? clock(r.firstIn) : "–");
  const outTime = (r: Row) => (!r.firstIn ? "–" : r.openNow ? "Still in" : r.incomplete ? "No check-out" : r.lastOut ? clock(r.lastOut) : "–");
  const worked = (r: Row) => (!r.firstIn ? "–" : r.incomplete ? "0 min" : hoursMinutes(r.minutes));

  return (
    <>
      <Head
        title="Attendance"
        sub="Everyone's check-in and check-out for the day, and who's on leave, WFH or On duty."
        actions={
          <button className="btn sec sm" style={{ width: "auto" }} disabled={busy} onClick={async () => {
            setBusy(true);
            try { await downloadCsv(`/team/attendance.csv?from=${date}&to=${date}`, `venxr-attendance-${date}.csv`); }
            catch (e: any) { toast({ text: e.message, tone: "info" }); }
            finally { setBusy(false); }
          }}>{busy ? <Spinner /> : <Icon name="download" size="s" />}Export CSV</button>
        }
      />
      <div className="r8 wrap" style={{ gap: 8 }}>
        <button className="ib" style={{ width: 40, height: 40, border: "1px solid var(--periwinkle)", background: "var(--card)", color: "var(--navy)" }} aria-label="Previous day" onClick={() => setDate(addDays(date, -1))}><Icon name="back" /></button>
        <label className="in" style={{ width: 220, position: "relative" }}>
          {dayTitle(date)}
          <Icon name="cal" />
          <input type="date" value={date} max={today} onChange={(e) => e.target.value && setDate(e.target.value)} style={{ position: "absolute", inset: 0, opacity: 0 }} aria-label="Pick a day" />
        </label>
        <button className="ib" style={{ width: 40, height: 40, border: "1px solid var(--periwinkle)", background: "var(--card)", color: "var(--navy)" }} aria-label="Next day" disabled={date >= today} onClick={() => setDate(addDays(date, 1))}><Icon name="next" /></button>
        {date !== today && <button className="lnk" onClick={() => setDate(today)}>Today</button>}
        <label className="in search" style={{ flex: "1 1 220px", minWidth: 200 }}>
          <Icon name="search" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, ID or department" aria-label="Search" />
        </label>
      </div>
      <div className="r8 wrap" role="radiogroup" aria-label="Show">
        {FILTERS.map(([k, l]) => (
          <button key={k} role="radio" aria-checked={filter === k} className={`chip${filter === k ? " sel" : ""}`} onClick={() => setFilter(k)}>{l} {counts[k] ?? 0}</button>
        ))}
      </div>
      {q.isPending ? (
        <Skeleton h={400} />
      ) : q.error ? (
        <ErrorText error={q.error} />
      ) : (
        <>
          <div className="mcards">
            {shown.map(({ r, s }) => (
              <div key={r.id} className="li" style={{ padding: "12px 16px", alignItems: "flex-start" }}>
                <span className="col" style={{ gap: 2, flex: 1, minWidth: 0 }}>
                  <Link to={`/admin/attendance/${r.id}`} className="p b lnk">{r.name}</Link>
                  <span className="s">{r.employeeCode} · {r.department}</span>
                  <span className="s">In {times(r)} · Out {outTime(r)} · {worked(r)}</span>
                  <Link to={`/admin/attendance/${r.id}`} className="btn sm sec" style={{ alignSelf: "flex-start", marginTop: 4 }}>View more<Icon name="next" size="s" /></Link>
                </span>
                <Status tone={r.incomplete ? "bad" : s.tone}>{r.incomplete ? "Incomplete" : s.label}</Status>
              </div>
            ))}
            {shown.length === 0 && <p className="p muted" style={{ textAlign: "center", padding: 24 }}>No one matches.</p>}
          </div>
          <div className="tw emp">
            <table className="t">
              <thead>
                <tr><th>Name</th><th>Department</th><th>Status</th><th>Check in</th><th>Check out</th><th>Worked</th><th>Where</th><th>Time log</th></tr>
              </thead>
              <tbody>
                {shown.map(({ r, s }) => (
                  <tr key={r.id}>
                    <td><div><Link to={`/admin/attendance/${r.id}`} className="b lnk" title="Day-by-day log with time outside">{r.name}</Link><span className="s" style={{ display: "block" }}>{r.employeeCode} · {r.designation}</span></div></td>
                    <td>{r.department}</td>
                    <td><Status tone={r.incomplete ? "bad" : s.tone}>{r.incomplete ? "Incomplete" : s.label}</Status></td>
                    <td className="nw">{times(r)}</td>
                    <td className="nw">{outTime(r)}</td>
                    <td className="nw">{worked(r)}</td>
                    <td>{r.locations.join(", ") || (r.modes.includes("wfh") ? "Home" : "–")}</td>
                    <td className="nw"><Link to={`/admin/attendance/${r.id}`} className="btn sm sec">View more<Icon name="next" size="s" /></Link></td>
                  </tr>
                ))}
                {shown.length === 0 && <tr><td colSpan={8} style={{ textAlign: "center", padding: 40 }} className="muted">No one matches.</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}
