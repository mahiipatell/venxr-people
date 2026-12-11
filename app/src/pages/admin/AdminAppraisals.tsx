// HR admin › Appraisals (design: H14): create a cycle (period, who's in, scale 1 to 5, due
// dates), open it, remind people, watch progress by department, and close it once everyone
// is rated. Each person only ever sees their own review.
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { addDays } from "@venxr/shared/src/dates";
import { api } from "../../lib/api";
import { longYearDate, todayIST } from "../../lib/format";
import { EmptyState, ErrorText, Field, Icon, Skeleton, Spinner, Status, useToast } from "../../components/kit";
import { Head } from "./Admin";

export function AdminAppraisals() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["cycles"], queryFn: () => api<{ cycles: any[]; eligible: number }>("/performance/cycles") });
  const refresh = () => qc.invalidateQueries({ queryKey: ["cycles"] });
  const act = useMutation({
    mutationFn: ({ id, action }: { id: string; action: "open" | "remind" | "close" | "delete" }) =>
      action === "delete" ? api(`/performance/cycles/${id}`, { method: "DELETE" }) : api<any>(`/performance/cycles/${id}/${action}`, { body: {} }),
    onSuccess: (r: any, { action }) => {
      refresh();
      toast({
        text:
          action === "open" ? `Cycle opened for ${r.participants} people. They've been told.`
          : action === "remind" ? `Reminders sent: ${r.selfReminded} self-reviews, ${r.managersReminded} managers`
          : action === "close" ? "Cycle closed. Everyone can see their rating."
          : "Draft deleted",
        wide: true,
      });
    },
    onError: (e: Error) => toast({ text: e.message, tone: "info", wide: true }),
  });

  const cycles = q.data?.cycles ?? [];
  const open = cycles.find((c) => c.status === "open");
  const drafts = cycles.filter((c) => c.status === "draft");
  const closed = cycles.filter((c) => c.status === "closed");

  return (
    <>
      <Head title="Appraisals" sub="Run the review cycle: self-review, then the manager's rating, then HR closes it." />
      {q.isPending ? (
        <Skeleton h={320} />
      ) : q.error ? (
        <ErrorText error={q.error} />
      ) : (
        <div className="grid2" style={{ alignItems: "start" }}>
          <div className="col" style={{ gap: 24 }}>
            {open ? (
              <CyclePanel c={open} busy={act.isPending} onAct={(action) => act.mutate({ id: open.id, action })} />
            ) : (
              <section className="panel"><EmptyState icon="target" title="No cycle open" body="Create a cycle below, then open it. Everyone with a manager who joined before the cut-off takes part." /></section>
            )}
            {drafts.map((d) => (
              <section key={d.id} className="panel" aria-label={`Draft ${d.name}`}>
                <div className="row sp"><h2 className="t3" style={{ fontWeight: 700 }}>{d.name}</h2><Status tone="gry">Draft</Status></div>
                <p className="s">{longYearDate(d.periodStart)} to {longYearDate(d.periodEnd)} · joined before {longYearDate(d.joinedBefore)}</p>
                <div className="r8">
                  <button className="btn sm" style={{ width: "auto" }} disabled={act.isPending || Boolean(open)} title={open ? "Close the open cycle first" : undefined} onClick={() => act.mutate({ id: d.id, action: "open" })}>Open cycle</button>
                  <button className="btn sm sec" style={{ width: "auto" }} disabled={act.isPending} onClick={() => act.mutate({ id: d.id, action: "delete" })}><Icon name="trash" size="s" />Delete draft</button>
                </div>
              </section>
            ))}
            <NewCycle onDone={refresh} />
          </div>
          <div className="col" style={{ gap: 24 }}>
            {open && (
              <section className="panel" aria-labelledby="pg">
                <h2 className="t3" id="pg" style={{ fontWeight: 700 }}>Progress by department</h2>
                {open.byDepartment.map((d: any) => (
                  <div key={d.department} className="col" style={{ gap: 8 }}>
                    <div className="row sp"><span className="b">{d.department}</span><span className="s">{d.rated} of {d.total} rated</span></div>
                    <div className="bar" style={{ height: 8, background: "var(--lavender)" }}><span style={{ display: "block", height: "100%", width: `${d.total ? Math.round((d.rated / d.total) * 100) : 0}%`, background: "var(--emerald)" }} /></div>
                  </div>
                ))}
              </section>
            )}
            {closed.length > 0 && (
              <section className="panel" aria-labelledby="past">
                <h2 className="t3" id="past" style={{ fontWeight: 700 }}>Past cycles</h2>
                {closed.map((c) => (
                  <div key={c.id} className="row sp"><span><span className="b">{c.name}</span><br /><span className="s">{c.participants} people · closed {longYearDate(c.closedAt?.slice(0, 10))}</span></span><Status tone="ok">Closed</Status></div>
                ))}
              </section>
            )}
          </div>
        </div>
      )}
    </>
  );
}

function CyclePanel({ c, busy, onAct }: { c: any; busy: boolean; onAct: (a: "remind" | "close") => void }) {
  const today = todayIST();
  const step = (from: string | null, to: string) => (today > to ? "Done" : !from || today >= from ? "Now" : "Next");
  const allRated = c.rated === c.participants;
  const steps = [
    { n: 1, label: "Self-review", dates: `to ${longYearDate(c.selfDue)}`, state: c.selfPending === 0 ? "Done" : step(null, c.selfDue) },
    { n: 2, label: "Manager rating", dates: `to ${longYearDate(c.managerDue)}`, state: allRated ? "Done" : step(c.selfDue, c.managerDue) },
    { n: 3, label: "HR closes cycle", dates: longYearDate(c.closeDue), state: allRated ? "Now" : "Later" },
  ];
  return (
    <section className="panel" aria-labelledby="cy">
      <div className="row sp"><h2 className="t3" id="cy" style={{ fontWeight: 700 }}>{c.name} · {longYearDate(c.periodStart)} to {longYearDate(c.periodEnd)}</h2><Status tone="ok">Open</Status></div>
      <p className="s">{c.participants} people · rating scale 1 to {c.scaleMax} · {c.rated} rated, {c.selfPending} self-reviews to go</p>
      <ol className="col" style={{ margin: 0, padding: 0, listStyle: "none", gap: 16 }}>
        {steps.map((s) => (
          <li key={s.n} className="row" style={{ gap: 16 }}>
            <span className="sq" style={{ width: 32, height: 32, borderRadius: 999 }}>{s.n}</span>
            <span className="col" style={{ gap: 0, flex: 1 }}><span className="b">{s.label}</span><span className="s">{s.dates}</span></span>
            <Status tone={s.state === "Done" ? "ok" : s.state === "Now" ? "wait" : "gry"}>{s.state}</Status>
          </li>
        ))}
      </ol>
      <div className="r8">
        <button className="btn sm sec" style={{ width: "auto" }} disabled={busy} onClick={() => onAct("remind")}><Icon name="bell" size="s" />Send reminder</button>
        <button className="btn sm" style={{ width: "auto" }} disabled={busy || !allRated} title={allRated ? undefined : "Unlocks when every manager has rated"} onClick={() => onAct("close")}>Close cycle</button>
      </div>
      <p className="hint"><Icon name="lock" size="s" />Close unlocks when all {c.participants} are rated. Each person only sees their own review.</p>
    </section>
  );
}

function NewCycle({ onDone }: { onDone: () => void }) {
  const toast = useToast();
  const today = todayIST();
  const [f, setF] = useState({
    name: "",
    periodStart: today.slice(0, 8) + "01",
    periodEnd: addDays(today, 180),
    joinedBefore: today,
    selfDue: addDays(today, 7),
    managerDue: addDays(today, 14),
    closeDue: addDays(today, 21),
  });
  const up = (k: keyof typeof f, v: string) => setF((x) => ({ ...x, [k]: v }));
  const eligible = useQuery({ queryKey: ["cycles", "eligible", f.joinedBefore], queryFn: () => api<{ eligible: number }>(`/performance/cycles?joinedBefore=${f.joinedBefore}`) });
  const save = useMutation({
    mutationFn: () => api("/performance/cycles", { body: f }),
    onSuccess: () => { toast({ text: `${f.name} saved as a draft. Open it when you're ready.`, wide: true }); setF((x) => ({ ...x, name: "" })); onDone(); },
  });
  const date = (k: keyof typeof f, label: string) => (
    <Field label={label} required htmlFor={`c-${k}`}>
      <input id={`c-${k}`} type="date" className="in" value={f[k]} onChange={(e) => up(k, e.target.value)} />
    </Field>
  );
  return (
    <section className="panel" aria-labelledby="nc">
      <h2 className="t3" id="nc" style={{ fontWeight: 700 }}>New cycle</h2>
      <Field label="Name" required htmlFor="c-name"><input id="c-name" className="in" value={f.name} placeholder="H1 2027" onChange={(e) => up("name", e.target.value)} /></Field>
      <div className="grid2">{date("periodStart", "Period from")}{date("periodEnd", "Period to")}</div>
      <Field label="Who's in" required htmlFor="c-joinedBefore" hint={`Everyone with a manager who joined before this date · ${eligible.data?.eligible ?? "…"} people`}>
        <input id="c-joinedBefore" type="date" className="in" value={f.joinedBefore} onChange={(e) => up("joinedBefore", e.target.value)} />
      </Field>
      <div className="grid2">{date("selfDue", "Self-review due")}{date("managerDue", "Manager rating due")}</div>
      {date("closeDue", "HR closes by")}
      <div className="f"><p className="fl">Rating scale</p><div className="r8 wrap" style={{ gap: 16 }}><span className="r8"><Status tone="nav">1</Status>Far below</span><span className="r8"><Status tone="nav">3</Status>Met</span><span className="r8"><Status tone="nav">5</Status>Far above</span></div></div>
      <ErrorText error={save.error} />
      <button className="btn sm sec" style={{ width: "auto" }} disabled={f.name.trim().length < 2 || save.isPending} onClick={() => save.mutate()}>{save.isPending ? <Spinner /> : null}Create as draft</button>
    </section>
  );
}
