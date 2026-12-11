// HR / super-admin: one employee's attendance, day by day — check-in, check-out, time in the
// office, time paused outside the boundary, and every time they went out and came back.
import { Fragment, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../lib/api";
import { clock, dayTitle, hoursMinutes, todayIST } from "../../lib/format";
import { ErrorState, Icon, Skeleton, Status } from "../../components/kit";
import { Head } from "./Admin";

const shiftMonth = (m: string, by: number) => {
  const d = new Date(`${m}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + by);
  return d.toISOString().slice(0, 7);
};

export default function AttendanceLog() {
  const { userId } = useParams();
  const [month, setMonth] = useState(todayIST().slice(0, 7));
  const [open, setOpen] = useState<string | null>(null);
  const q = useQuery({ queryKey: ["att-log", userId, month], queryFn: () => api<any>(`/attendance/of/${userId}?month=${month}`) });
  const sessions: any[] = q.data?.sessions ?? [];
  // One row per day (a day can have more than one check-in).
  const days = [...new Set(sessions.map((s) => s.workDate))].map((d) => {
    const list = sessions.filter((s) => s.workDate === d);
    return {
      date: d,
      list,
      inAt: list[0].inAt,
      outAt: list[list.length - 1].outAt,
      open: list.some((s) => s.status === "open"),
      worked: list.reduce((a, s) => a + (s.minutes ?? 0), 0),
      paused: list.reduce((a, s) => a + (s.pausedMinutes ?? 0), 0),
      pauses: list.flatMap((s) => s.pauses ?? []),
      where: [...new Set(list.map((s) => s.locationName ?? (s.mode === "wfh" ? "Home" : s.mode)))].join(", "),
    };
  });
  const total = days.reduce((a, d) => ({ worked: a.worked + d.worked, paused: a.paused + d.paused, outs: a.outs + d.pauses.length }), { worked: 0, paused: 0, outs: 0 });
  const monthName = new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
  const p = q.data?.person;

  return (
    <>
      <Head
        title={p ? `${p.name} · attendance` : "Attendance log"}
        sub={p ? `${p.employeeCode} · ${p.designation} · ${p.department}` : undefined}
        actions={<Link to="/admin/attendance" className="btn sm sec"><Icon name="back" size="s" />All employees</Link>}
      />
      <div className="row sp" style={{ marginBottom: 16 }}>
        <div className="r8">
          <button className="ib" aria-label="Previous month" onClick={() => setMonth(shiftMonth(month, -1))}><Icon name="back" /></button>
          <p className="t3" style={{ fontWeight: 700, minWidth: 140, textAlign: "center" }}>{monthName}</p>
          <button className="ib" aria-label="Next month" disabled={month >= todayIST().slice(0, 7)} onClick={() => setMonth(shiftMonth(month, 1))}><Icon name="next" /></button>
        </div>
      </div>
      {q.isPending ? <Skeleton h={240} /> : q.error ? <ErrorState title="Couldn't load attendance" onRetry={() => q.refetch()} /> : (
        <>
          <div className="row" style={{ gap: 16, marginBottom: 16, flexWrap: "wrap" }}>
            {[["Days attended", String(days.length)], ["Time in office", hoursMinutes(total.worked)], ["Time outside (paused)", hoursMinutes(total.paused)], ["Times went out", String(total.outs)]].map(([k, v]) => (
              <div key={k} className="card" style={{ flex: "1 1 160px", gap: 0 }}><p className="s">{k}</p><p className="t2">{v}</p></div>
            ))}
          </div>
          <div className="card" style={{ padding: 0, overflow: "auto" }}>
            <table className="tbl">
              <thead><tr><th>Day</th><th>Check in</th><th>Check out</th><th>In office</th><th>Outside (paused)</th><th>Went out</th><th>Where</th></tr></thead>
              <tbody>
                {days.length === 0 && <tr><td colSpan={7} style={{ textAlign: "center", padding: 40 }} className="muted">No check-ins in {monthName}.</td></tr>}
                {days.map((d) => (
                  <Fragment key={d.date}>
                    <tr>
                      <td className="nw b">{dayTitle(d.date)}</td>
                      <td className="nw">{clock(d.inAt)}</td>
                      <td className="nw">{d.open ? <Status tone="ok">Still in</Status> : d.outAt ? `${clock(d.outAt)}${d.list.some((s) => s.autoOut) ? " (auto)" : ""}` : <Status tone="bad">Missed</Status>}</td>
                      <td className="nw">{d.open ? "–" : hoursMinutes(d.worked)}</td>
                      <td className="nw">{d.paused || d.pauses.some((x: any) => !x.endedAt) ? hoursMinutes(d.paused) : "–"}</td>
                      <td className="nw">
                        {d.pauses.length ? (
                          <button className="lnk" aria-expanded={open === d.date} onClick={() => setOpen(open === d.date ? null : d.date)}>
                            {d.pauses.length} {d.pauses.length === 1 ? "time" : "times"}
                          </button>
                        ) : "–"}
                      </td>
                      <td>{d.where}</td>
                    </tr>
                    {open === d.date && (
                      <tr>
                        <td colSpan={7} style={{ background: "var(--arctic)" }}>
                          <div className="col" style={{ gap: 4 }}>
                            {d.pauses.map((x: any, i: number) => (
                              <p key={i} className="s r8">
                                <Icon name="pin" size="s" />
                                Went out {clock(x.startedAt)} → {x.endedAt ? `came back ${clock(x.endedAt)} · ${hoursMinutes(x.minutes)} outside` : "still outside"}
                              </p>
                            ))}
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}
