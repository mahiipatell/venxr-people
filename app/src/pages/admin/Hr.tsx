// HR: onboarding tracker (H04), missed check-outs (H05), offboarding (H06) and leave policy (H07).
import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { addDays } from "@venxr/shared/src/dates";
import { api } from "../../lib/api";
import { useMe } from "../../lib/auth";
import { ago, clock, hoursMinutes, longYearDate, shortDay, todayIST } from "../../lib/format";
import { Avatar, ErrorText, Icon, Skeleton, Spinner, Status, cx, useToast } from "../../components/kit";
import { Head } from "./Admin";

const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

// Onboarding tracker ------------------------------------------------------------------------

export function OnboardingTracker() {
  const qc = useQueryClient();
  const toast = useToast();
  const [filter, setFilter] = useState("");
  const q = useQuery({ queryKey: ["hr-onboarding", filter], queryFn: () => api<{ counts: any; people: any[] }>(`/hr/onboarding?status=${filter}`) });
  const send = useMutation({
    mutationFn: (p: any) => api<{ kind: string; emailed: boolean }>(`/hr/employees/${p.id}/invite`, { body: {} }),
    onSuccess: (r, p) => {
      qc.invalidateQueries({ queryKey: ["hr-onboarding"] });
      toast({ text: `${r.kind === "reminder" ? "Reminder" : "Invite"} sent to ${p.name.split(" ")[0]}${r.emailed ? "" : " in the app (email failed)"}`, wide: true });
    },
    onError: (e) => toast({ text: e.message, tone: "info" }),
  });
  const STEP_NAMES = ["Job details", "About you", "Emergency contact"];
  const c = q.data?.counts;
  return (
    <>
      <Head title="Onboarding" sub="Who has finished setting up their profile. Invites go out when you add someone." />
      <div className="row wrap" style={{ gap: 16 }}>
        {([["invited", "Invited", "nav", c?.invited], ["in_progress", "In progress", "wait", c?.inProgress], ["complete", "Complete", "ok", c?.complete]] as const).map(([k, l, t, n]) => (
          <button key={k} className="panel" style={{ flex: "1 1 180px", cursor: "pointer", textAlign: "left", outline: filter === k ? "2px solid var(--navy)" : undefined }} aria-pressed={filter === k} onClick={() => setFilter(filter === k ? "" : k)}>
            <span className="t1">{n ?? "–"}</span>
            <Status tone={t}>{l}</Status>
          </button>
        ))}
      </div>
      {q.isPending ? <Skeleton h={360} /> : q.error ? <ErrorText error={q.error} /> : (
        <div className="tw">
          <table className="t">
            <thead><tr><th>Name</th><th>Joined</th><th>Status</th><th>Steps</th><th>Last activity</th><th><span className="sr">Action</span></th></tr></thead>
            <tbody>
              {q.data.people.map((p) => {
                const last =
                  p.status === "complete"
                    ? `Finished ${longYearDate(String(p.updatedAt).slice(0, 10))}`
                    : p.status === "invited"
                      ? p.remindedAt ?? p.invitedAt
                        ? `${p.remindedAt ? "Reminder" : "Invite"} sent ${ago(p.remindedAt ?? p.invitedAt)}`
                        : "Not invited yet"
                      : `Stopped at ${STEP_NAMES[Math.min(p.steps, 2)]} · ${ago(p.updatedAt)}`;
                return (
                  <tr key={p.id}>
                    <td><div className="cell"><Avatar name={p.name} photoUrl={p.photoUrl} /><div><span className="b">{p.name}</span><span className="s">{p.designation}</span></div></div></td>
                    <td className="nw">{longYearDate(p.joiningDate)}</td>
                    <td><Status tone={p.status === "complete" ? "ok" : p.status === "invited" ? "nav" : "wait"}>{p.status === "complete" ? "Complete" : p.status === "invited" ? "Invited" : "In progress"}</Status></td>
                    <td>
                      <div className="r8" aria-label={`${p.steps} of 3 steps`}>
                        {[0, 1, 2].map((i) => <span key={i} style={{ width: 32, height: 8, borderRadius: 999, background: i < p.steps ? "var(--navy)" : "var(--lavender)" }} />)}
                        <span className="s">{p.steps}/3</span>
                      </div>
                    </td>
                    <td className="s" style={{ fontSize: 14 }}>{last}</td>
                    <td>
                      {p.status === "complete" ? (
                        <Link className="lnk" to={`/admin/employees/${p.id}`}>View</Link>
                      ) : (
                        <button className="btn sm sec" style={{ width: "auto" }} disabled={send.isPending && send.variables?.id === p.id} onClick={() => send.mutate(p)}>
                          {send.isPending && send.variables?.id === p.id ? <Spinner /> : <Icon name="mail" size="s" />}{p.status === "invited" ? "Resend invite" : "Send reminder"}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
              {q.data.people.length === 0 && <tr><td colSpan={6} style={{ textAlign: "center", padding: 40 }} className="muted">No one here.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

// Missed check-outs -----------------------------------------------------------------------------

export function Corrections() {
  const me = useMe();
  const qc = useQueryClient();
  const toast = useToast();
  const [tab, setTab] = useState<"pending" | "done">("pending");
  const [editing, setEditing] = useState<{ id: string; time: string } | null>(null);
  const q = useQuery({ queryKey: ["hr-corrections", tab], queryFn: () => api<{ corrections: any[] }>(`/hr/corrections?status=${tab}`) });
  const other = useQuery({ queryKey: ["hr-corrections", tab === "pending" ? "done" : "pending"], queryFn: () => api<{ corrections: any[] }>(`/hr/corrections?status=${tab === "pending" ? "done" : "pending"}`) });
  const decide = useMutation({
    mutationFn: ({ c, approve, outTime }: { c: any; approve: boolean; outTime?: string }) => api(`/hr/corrections/${c.id}/decide`, { body: { approve, outTime, comment: "" } }),
    onSuccess: (_r, { c, approve, outTime }) => {
      setEditing(null);
      qc.invalidateQueries({ queryKey: ["hr-corrections"] });
      qc.invalidateQueries({ queryKey: ["hr-summary"] });
      toast({
        text: approve
          ? `Approved ${c.userName} · ${shortDay(c.workDate)}, ${outTime ? to12(outTime) : clock(c.requestedOutAt)}. The day now shows Corrected by HR.`
          : `Rejected ${c.userName}'s check-out time. The day stays Incomplete.`,
        wide: true,
      });
    },
    onError: (e) => toast({ text: e.message, tone: "info" }),
  });
  const pendingN = tab === "pending" ? q.data?.corrections.length : other.data?.corrections.length;
  const doneN = tab === "done" ? q.data?.corrections.length : other.data?.corrections.length;
  return (
    <>
      <Head title="Missed check-outs" sub="People who forgot to check out. Their day shows Incomplete until you act." />
      <nav className="tabs">
        <button className={tab === "pending" ? "on" : ""} onClick={() => setTab("pending")}>To review{pendingN !== undefined && <span className="n">{pendingN}</span>}</button>
        <button className={tab === "done" ? "on" : ""} onClick={() => setTab("done")}>Done{doneN !== undefined && <span className="n">{doneN}</span>}</button>
      </nav>
      {q.isPending ? <Skeleton h={300} /> : q.error ? <ErrorText error={q.error} /> : (
        <div className="tw">
          <table className="t">
            <thead><tr><th>Employee</th><th>Date</th><th>Check in</th><th>Says left at</th><th>Hours</th><th>Reason</th><th>{tab === "pending" ? "Action" : "Decision"}</th></tr></thead>
            <tbody>
              {q.data.corrections.map((c) => {
                const out = c.finalOutAt ?? c.requestedOutAt;
                const mins = Math.max(0, Math.round((Date.parse(out) - Date.parse(c.inAt)) / 60000));
                const isEditing = editing?.id === c.id;
                const own = c.userId === me.id && !me.isSuperadmin;
                return (
                  <tr key={c.id} className={isEditing ? "editing" : ""}>
                    <td className="b">{c.userName}</td>
                    <td className="nw">{shortDay(c.workDate)}</td>
                    <td className="nw">{clock(c.inAt)}</td>
                    <td className="b">
                      {isEditing ? <input type="time" className="in" style={{ minHeight: 40, width: 140 }} aria-label="Check-out time" value={editing!.time} onChange={(e) => setEditing({ id: c.id, time: e.target.value })} /> : clock(out)}
                    </td>
                    <td>{mins > 12 * 60 ? <Status tone="wait">{hoursMinutes(mins)}</Status> : hoursMinutes(mins)}</td>
                    <td style={{ maxWidth: 240 }}>{c.reason}</td>
                    <td>
                      {tab === "done" ? (
                        <span className="col" style={{ gap: 0 }}><Status tone={c.status === "approved" ? "ok" : "bad"}>{c.status === "approved" ? "Approved" : "Rejected"}</Status><span className="s">{c.decidedByName}</span></span>
                      ) : own ? (
                        <span className="s">Another HR admin reviews yours</span>
                      ) : isEditing ? (
                        <div className="r8">
                          <button className="btn sm ok" style={{ width: "auto" }} disabled={decide.isPending} onClick={() => decide.mutate({ c, approve: true, outTime: editing!.time })}>Save and approve</button>
                          <button className="btn sm sec" style={{ width: "auto" }} onClick={() => setEditing(null)}>Cancel</button>
                        </div>
                      ) : (
                        <div className="r8">
                          <button className="btn sm ok" style={{ width: "auto" }} disabled={decide.isPending} onClick={() => decide.mutate({ c, approve: true })}><Icon name="check" size="s" />Approve</button>
                          <button className="ib" style={{ border: "1px solid var(--navy)", color: "var(--navy)", width: 40, height: 40 }} aria-label="Edit the time" onClick={() => setEditing({ id: c.id, time: to24(out) })}><Icon name="edit" size="s" /></button>
                          <button className="btn sm no" style={{ width: "auto" }} disabled={decide.isPending} onClick={() => decide.mutate({ c, approve: false })}><Icon name="x" size="s" />Reject</button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
              {q.data.corrections.length === 0 && <tr><td colSpan={7} style={{ textAlign: "center", padding: 40 }} className="muted">{tab === "pending" ? "Nothing to review." : "Nothing decided yet."}</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      <p className="hint"><Icon name="info" size="s" />Over 12 hours is flagged in amber. Check with the manager before approving.</p>
    </>
  );
}

function to24(iso: string) {
  return new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" });
}
function to12(hhmm: string) {
  const [h, m] = hhmm.split(":").map(Number) as [number, number];
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
}

// Offboarding -----------------------------------------------------------------------------------

export function OffboardingList() {
  const navigate = useNavigate();
  const q = useQuery({ queryKey: ["hr-offboarding"], queryFn: () => api<{ people: any[] }>("/hr/offboarding") });
  const today = todayIST();
  return (
    <>
      <Head title="Offboarding" sub="People leaving. Start offboarding from an employee's page." />
      {q.isPending ? <Skeleton h={240} /> : q.error ? <ErrorText error={q.error} /> : (
        <div className="tw">
          <table className="t">
            <thead><tr><th>Name</th><th>Last working day</th><th>Clearances</th><th>Waiting for</th><th><span className="sr">Action</span></th></tr></thead>
            <tbody>
              {q.data.people.map((p) => {
                const waiting = [!p.hrClearedAt && "HR", !p.managerClearedAt && "Manager", !p.financeClearedAt && "Finance"].filter(Boolean);
                return (
                  <tr key={p.userId} style={{ cursor: "pointer" }} onClick={() => navigate(`/admin/offboarding/${p.userId}`)}>
                    <td><div className="cell"><Avatar name={p.name} photoUrl={p.photoUrl} /><div><span className="b">{p.name}</span><span className="s">{p.designation} · {p.employeeCode}</span></div></div></td>
                    <td>{longYearDate(p.lastWorkingDay)} <span className="s">{daysBetween(today, p.lastWorkingDay) >= 0 ? `in ${daysBetween(today, p.lastWorkingDay)} days` : "passed"}</span></td>
                    <td>{3 - waiting.length} of 3</td>
                    <td>{waiting.length ? waiting.join(", ") : <Status tone="ok">Ready to offboard</Status>}</td>
                    <td><Link className="lnk" to={`/admin/offboarding/${p.userId}`} onClick={(e) => e.stopPropagation()}>View</Link></td>
                  </tr>
                );
              })}
              {q.data.people.length === 0 && <tr><td colSpan={5} style={{ textAlign: "center", padding: 40 }} className="muted">No one is being offboarded.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

export function OffboardingDetail() {
  const { id } = useParams();
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const q = useQuery({ queryKey: ["hr-offboarding", id], queryFn: () => api<any>(`/hr/offboarding/${id}`) });
  const [lwd, setLwd] = useState<string | null>(null);
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["hr-offboarding"] });
    qc.invalidateQueries({ queryKey: ["hr-summary"] });
    qc.invalidateQueries({ queryKey: ["hr-employees"] });
  };
  const clear = useMutation({ mutationFn: (kind: string) => api(`/hr/offboarding/${id}/clear`, { body: { kind } }), onSuccess: refresh });
  const remind = useMutation({ mutationFn: () => api(`/hr/offboarding/${id}/remind`, { body: {} }), onSuccess: () => toast({ text: "Reminder sent" }) });
  const update = useMutation({ mutationFn: () => api(`/hr/offboarding/${id}`, { method: "PATCH", body: { lastWorkingDay: lwd } }), onSuccess: () => { setLwd(null); refresh(); toast({ text: "Last working day changed" }); } });
  const cancel = useMutation({ mutationFn: () => api(`/hr/offboarding/${id}/cancel`, { body: {} }), onSuccess: () => { refresh(); toast({ text: "Offboarding cancelled" }); navigate(`/admin/employees/${id}`); } });
  const complete = useMutation({ mutationFn: () => api(`/hr/offboarding/${id}/complete`, { body: {} }), onSuccess: () => { refresh(); toast({ text: `${q.data?.name} is offboarded` }); navigate("/admin/employees?tab=offboarded"); } });

  if (q.isPending) return <Skeleton h={480} />;
  if (q.error) return <ErrorText error={q.error} />;
  const o = q.data;
  const today = todayIST();
  const rows = [
    { kind: "hr", label: "HR clearance", at: o.hrClearedAt, by: o.hrClearedBy, who: "HR ticks this when the laptop, ID card and documents are back" },
    { kind: "manager", label: "Manager clearance", at: o.managerClearedAt, by: o.managerClearedBy, who: o.managerName ? `${o.managerName} confirms in Approvals that work is handed over` : "No manager, so HR ticks this" },
    { kind: "finance", label: "Finance clearance", at: o.financeClearedAt, by: o.financeClearedBy, who: o.financeUsers.length ? `${o.financeUsers.join(", ")} ${o.financeUsers.length === 1 ? "confirms" : "confirm"} in Approvals that no money is pending (final salary, advances, expense claims)` : "No one is marked as working in Finance yet. Tick “Works in Finance” on someone's page." },
  ];
  const done = rows.filter((r) => r.at).length;
  const waiting = rows.filter((r) => !r.at).map((r) => r.label.replace(" clearance", ""));
  const until = daysBetween(today, o.lastWorkingDay);

  return (
    <>
      <p className="crumb"><Link to="/admin/employees">Employees</Link> › <Link to="/admin/offboarding">Offboarding</Link> › {o.name}</p>
      <div className="row" style={{ gap: 16 }}>
        <Avatar name={o.name} photoUrl={o.photoUrl} size="lg" />
        <div className="col" style={{ gap: 4 }}>
          <div className="r8"><h1 className="t1">{o.name}</h1><Status tone="wait">Offboarding</Status></div>
          <p className="s" style={{ fontSize: 14 }}>{o.designation} · {o.department}{o.managerName ? ` · reports to ${o.managerName}` : ""} · {o.employeeCode}</p>
        </div>
      </div>
      <div className="grid2">
        <section className="panel">
          <h2 className="t3">Last working day</h2>
          {lwd === null ? (
            <>
              <p className="t1">{longYearDate(o.lastWorkingDay)}</p>
              <p className="hint">{until >= 0 ? `${until} days from today.` : `${-until} days ago.`} Check-in stops working after this date.</p>
              <button className="lnk" style={{ alignSelf: "flex-start" }} onClick={() => setLwd(o.lastWorkingDay)}>Change date</button>
            </>
          ) : (
            <>
              <input type="date" className="in" value={lwd} min={addDays(today, -30)} onChange={(e) => setLwd(e.target.value)} aria-label="Last working day" />
              <ErrorText error={update.error} />
              <div className="r8"><button className="btn sm" style={{ width: "auto" }} onClick={() => update.mutate()} disabled={update.isPending}>Save</button><button className="btn sm sec" style={{ width: "auto" }} onClick={() => setLwd(null)}>Cancel</button></div>
            </>
          )}
        </section>
        <section className="panel">
          <h2 className="t3">When you offboard</h2>
          <p className="r8 p"><Icon name="lock" />Their sign-in is removed on every device.</p>
          <p className="r8 p"><Icon name="cal" />Pending leave and WFH requests are cancelled.</p>
          <p className="r8 p"><Icon name="users" />{o.directReports ? `${o.directReports} ${o.directReports === 1 ? "person" : "people"} reporting to ${o.name.split(" ")[0]} move to ${o.managerName ?? "HR"}.` : `No one reports to ${o.name.split(" ")[0]}.`}</p>
        </section>
      </div>
      <section className="panel">
        <div className="r8 sp"><h2 className="t2">Clearances</h2><span className="s" style={{ fontSize: 14 }}>{done} of 3 done</span></div>
        {rows.map((r) => (
          <div key={r.kind} className="row" style={{ borderTop: "1px solid var(--lavender)", paddingTop: 16 }}>
            <span style={{ width: 32, height: 32, borderRadius: 8, flex: "none", display: "flex", alignItems: "center", justifyContent: "center", background: r.at ? "var(--green)" : "#fff", border: r.at ? 0 : "2px solid var(--periwinkle)", color: "var(--navy)" }}>{r.at && <Icon name="check" size="s" />}</span>
            <div className="col" style={{ gap: 0, flex: 1 }}>
              <span className="p b">{r.label}</span>
              <span className="s">{r.at ? `Ticked by ${r.by} · ${longYearDate(String(r.at).slice(0, 10))}` : r.who}</span>
            </div>
            {r.at ? <Status tone="ok">Cleared</Status> : (
              <div className="r8">
                <Status tone="wait">Waiting</Status>
                {(r.kind === "hr" || (r.kind === "manager" && !o.managerName)) ? (
                  <button className="btn sm ok" style={{ width: "auto" }} disabled={clear.isPending} onClick={() => clear.mutate(r.kind)}>Mark done</button>
                ) : (
                  <button className="btn sm sec" style={{ width: "auto" }} disabled={remind.isPending} onClick={() => remind.mutate()}>Send reminder</button>
                )}
              </div>
            )}
          </div>
        ))}
        <ErrorText error={clear.error ?? remind.error} />
      </section>
      <ErrorText error={complete.error ?? cancel.error} />
      <div className="r8" style={{ justifyContent: "flex-end" }}>
        {waiting.length > 0 && <p className="hint" style={{ marginRight: "auto" }}>Waiting for: {waiting.join(", ")} clearance</p>}
        <button className="btn sec" style={{ width: "auto" }} disabled={cancel.isPending} onClick={() => cancel.mutate()}>Cancel offboarding</button>
        <button className="btn danger" style={{ width: "auto" }} disabled={waiting.length > 0 || complete.isPending} onClick={() => complete.mutate()}>{complete.isPending ? <Spinner /> : null}Offboard</button>
      </div>
    </>
  );
}

// Leave policy ------------------------------------------------------------------------------------

export function LeavePolicy() {
  const qc = useQueryClient();
  const toast = useToast();
  const summary = useQuery({ queryKey: ["hr-summary"], queryFn: () => api<any>("/hr/summary") });
  const q = useQuery({ queryKey: ["hr-leave-types"], queryFn: () => api<{ types: any[]; settings: any }>("/hr/leave-types") });
  const holidays = useQuery({ queryKey: ["hr-holidays"], queryFn: () => api<{ holidays: any[] }>("/hr/holidays") });
  const [editing, setEditing] = useState<any | null>(null);
  const [settings, setSettings] = useState<any | null>(null);
  const [hol, setHol] = useState({ date: "", name: "" });
  const people = summary.data?.active ?? 0;
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["hr-leave-types"] });
    qc.invalidateQueries({ queryKey: ["leave-overview"] });
  };
  const saveType = useMutation({
    mutationFn: (body: any) => api(`/hr/leave-types/${body.id}`, { method: "PATCH", body: { noticeDays: body.noticeDays, maxDays: body.maxDays, halfDayAllowed: body.halfDayAllowed, documentAfterDays: body.documentAfterDays, backdateDays: body.backdateDays, active: body.active } }),
    onSuccess: () => { refresh(); setEditing(null); toast({ text: "Leave type saved. Applies from the next request." }); },
  });
  const saveSettings = useMutation({
    mutationFn: () => api("/hr/leave-settings", { method: "PATCH", body: { monthlyCredit: Number(settings.monthlyCredit), probationCredit: Number(settings.probationCredit), carryOverMax: Number(settings.carryOverMax) } }),
    onSuccess: () => { refresh(); setSettings(null); toast({ text: "Balance rules saved" }); },
  });
  const addHoliday = useMutation({ mutationFn: () => api("/hr/holidays", { body: hol }), onSuccess: () => { qc.invalidateQueries({ queryKey: ["hr-holidays"] }); refresh(); setHol({ date: "", name: "" }); } });
  const delHoliday = useMutation({ mutationFn: (date: string) => api(`/hr/holidays/${date}`, { method: "DELETE" }), onSuccess: () => { qc.invalidateQueries({ queryKey: ["hr-holidays"] }); refresh(); } });

  const original = editing ? q.data?.types.find((t) => t.id === editing.id) : null;
  const changes: string[] = [];
  if (editing && original) {
    if (editing.noticeDays !== original.noticeDays) changes.push(`${original.name} notice from ${original.noticeDays} to ${editing.noticeDays} days`);
    if (editing.maxDays !== original.maxDays) changes.push(`max per request from ${original.maxDays ?? "no limit"} to ${editing.maxDays ?? "no limit"}`);
    if (editing.documentAfterDays !== original.documentAfterDays) changes.push(`certificate after ${editing.documentAfterDays ?? "never"} days`);
    if (editing.halfDayAllowed !== original.halfDayAllowed) changes.push(`half days ${editing.halfDayAllowed ? "on" : "off"}`);
    if (editing.active !== original.active) changes.push(editing.active ? "turning it on" : "turning it off");
  }
  const num = (v: string, nullable: boolean) => (v === "" && nullable ? null : Math.max(0, Math.floor(Number(v) || 0)));
  const cell = (k: string, nullable = false, min = 0) => (
    <span className="col" style={{ gap: 0 }}>
      <input className="in" style={{ minHeight: 40, width: 88 }} inputMode="numeric" aria-label={k} value={editing[k] ?? ""} placeholder={nullable ? "None" : undefined} onChange={(e) => setEditing({ ...editing, [k]: e.target.value === "" && nullable ? null : Math.max(min, num(e.target.value, false) as number) })} />
      {original && editing[k] !== original[k] && <span className="s">was {original[k] ?? "none"}</span>}
    </span>
  );

  return (
    <>
      <Head title="Leave policy" sub={`Applies to all ${people} active employees. Changes apply from the next request.`} />
      {q.isPending ? <Skeleton h={300} /> : q.error ? <ErrorText error={q.error} /> : (
        <>
          <div className="tw">
            <table className="t">
              <thead><tr><th>Leave type</th><th>Notice days</th><th>Backdate days</th><th>Max per request</th><th>Half day</th><th>Certificate after</th><th>Active</th><th><span className="sr">Action</span></th></tr></thead>
              <tbody>
                {q.data.types.map((t) => {
                  const row = editing?.id === t.id ? editing : t;
                  const on = editing?.id === t.id;
                  return (
                    <tr key={t.id} className={on ? "editing" : ""}>
                      <td className="b">{t.name}</td>
                      <td>{on ? cell("noticeDays") : t.noticeDays || "None"}</td>
                      <td>{on ? cell("backdateDays") : t.backdateDays || "None"}</td>
                      <td>{on ? cell("maxDays", true, 1) : t.maxDays ?? "No limit"}</td>
                      <td><button className={cx("tog", !row.halfDayAllowed && "offt")} aria-label="Half day allowed" aria-pressed={row.halfDayAllowed} disabled={!on} onClick={() => setEditing({ ...editing, halfDayAllowed: !editing.halfDayAllowed })} /></td>
                      <td>{on ? cell("documentAfterDays", true, 1) : t.documentAfterDays ? `${t.documentAfterDays} days` : "Never"}</td>
                      <td><button className={cx("tog", !row.active && "offt")} aria-label="Active" aria-pressed={row.active} disabled={!on} onClick={() => setEditing({ ...editing, active: !editing.active })} /></td>
                      <td>{on ? <Status tone="wait">Editing</Status> : <button className="ib" style={{ color: "var(--navy)" }} aria-label={`Edit ${t.name}`} disabled={Boolean(editing)} onClick={() => setEditing({ ...t })}><Icon name="edit" /></button>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="hint"><Icon name="info" size="s" />Turn a leave type off instead of deleting it. Past requests keep their type.</p>
          {editing && (
            <section className="panel" style={{ background: "var(--amber-bg)", borderColor: "var(--amber)" }}>
              <h2 className="t3 r8"><Icon name="warn" />Check before you save</h2>
              <p className="p">{changes.length ? `Changing ${changes.join(", ")} affects the leave form for ${people} employees.` : "No changes yet."} Existing requests don't change.</p>
              <ErrorText error={saveType.error} />
              <div className="r8"><button className="btn sm" style={{ width: "auto" }} disabled={!changes.length || saveType.isPending} onClick={() => saveType.mutate(editing)}>Save change</button><button className="btn sm sec" style={{ width: "auto" }} onClick={() => setEditing(null)}>Discard</button></div>
            </section>
          )}

          <div className="grid2">
            <section className="panel">
              <div className="r8 sp"><h2 className="t2">Balance rules</h2>{!settings && <button className="ib" style={{ color: "var(--navy)" }} aria-label="Edit balance rules" onClick={() => setSettings({ ...q.data.settings })}><Icon name="edit" /></button>}</div>
              <p className="s" style={{ fontSize: 14 }}>Casual and sick share one balance of {Number(q.data.settings.monthlyCredit) * 12} days a year, given upfront on 1 April. People who join mid-year get {q.data.settings.monthlyCredit} for each month left, counting the joining month.</p>
              {([["monthlyCredit", "Days per month of the year (2 = 24 a year)"], ["probationCredit", "Days per month on probation"], ["carryOverMax", "Most days carried into April"]] as const).map(([k, l]) => (
                <div key={k} className="r8 sp" style={{ borderTop: "1px solid var(--lavender)", paddingTop: 8 }}>
                  <span className="p">{l}</span>
                  {settings ? <input className="in" style={{ width: 88, minHeight: 40 }} inputMode="decimal" aria-label={l} value={settings[k]} onChange={(e) => setSettings({ ...settings, [k]: e.target.value })} /> : <span className="p b">{q.data.settings[k]}</span>}
                </div>
              ))}
              {settings && (
                <>
                  <ErrorText error={saveSettings.error} />
                  <div className="r8"><button className="btn sm" style={{ width: "auto" }} disabled={saveSettings.isPending} onClick={() => saveSettings.mutate()}>Save rules</button><button className="btn sm sec" style={{ width: "auto" }} onClick={() => setSettings(null)}>Discard</button></div>
                </>
              )}
            </section>
            <section className="panel">
              <h2 className="t2">Holidays</h2>
              <p className="s" style={{ fontSize: 14 }}>Not counted as leave, and no check-in is expected.</p>
              <div className="col" style={{ gap: 4, maxHeight: 280, overflow: "auto" }}>
                {(holidays.data?.holidays ?? []).filter((h) => h.date >= addDays(todayIST(), -60)).map((h) => (
                  <div key={h.date} className="r8 sp" style={{ borderTop: "1px solid var(--lavender)", paddingTop: 4 }}>
                    <span className="p"><span className="b">{shortDay(h.date)}</span> · {h.name}</span>
                    <button className="ib" style={{ color: "var(--coral-ink)", width: 40, height: 40 }} aria-label={`Remove ${h.name}`} onClick={() => delHoliday.mutate(h.date)}><Icon name="x" size="s" /></button>
                  </div>
                ))}
              </div>
              <form className="row wrap" style={{ gap: 8 }} onSubmit={(e) => { e.preventDefault(); addHoliday.mutate(); }}>
                <input type="date" className="in" style={{ width: 170, flex: "none" }} aria-label="Holiday date" value={hol.date} onChange={(e) => setHol({ ...hol, date: e.target.value })} />
                <input className="in" style={{ flex: "1 1 160px" }} placeholder="Holiday name" aria-label="Holiday name" value={hol.name} onChange={(e) => setHol({ ...hol, name: e.target.value })} />
                <button className="btn sm" style={{ width: "auto" }} disabled={!hol.date || hol.name.trim().length < 2 || addHoliday.isPending}><Icon name="plus" size="s" />Add</button>
              </form>
              <ErrorText error={addHoliday.error ?? delHoliday.error} />
            </section>
          </div>
        </>
      )}
    </>
  );
}

