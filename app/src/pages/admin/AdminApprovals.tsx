// HR admin › Approvals (design: H09): every open request, who it's with and how long it has
// waited. HR acts on behalf of the approver once a request is Stuck (3 working days), or
// straight away when there's no manager above. The employee and manager both see
// "Decided by HR on behalf of the manager", with HR's reason.
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../lib/api";
import { dayRange, rupees } from "../../lib/format";
import { Avatar, EmptyState, ErrorText, Icon, Skeleton, Status } from "../../components/kit";
import { StepInSheet, type StepInTarget } from "../../components/StepIn";
import { Head } from "./Admin";

type Tab = "needs" | "stuck" | "open" | "done";
const STATE: Record<string, { label: string; tone: "wait" | "bad" | "lil" | "nav" | "ok" | "gry" }> = {
  waiting: { label: "Waiting", tone: "wait" },
  stuck: { label: "Stuck", tone: "bad" },
  rerouted: { label: "Rerouted", tone: "lil" },
  to_hr: { label: "To HR", tone: "nav" },
  approved: { label: "Approved", tone: "ok" },
  paid: { label: "Paid", tone: "ok" },
  rejected: { label: "Rejected", tone: "bad" },
};

export function AdminApprovals() {
  const [tab, setTab] = useState<Tab>("needs");
  const [stepIn, setStepIn] = useState<StepInTarget | null>(null);
  const q = useQuery({ queryKey: ["hr-approvals", tab], queryFn: () => api<{ counts: any; items: any[] }>(`/hr/approvals?tab=${tab}`), refetchInterval: 60_000 });
  const counts = useQuery({ queryKey: ["hr-approvals", "open"], queryFn: () => api<{ counts: any; items: any[] }>("/hr/approvals?tab=open") });
  const c = counts.data?.counts ?? {};
  const when = (i: any) => (i.kind === "expense" ? `${rupees(i.amountPaise)} · spent ${dayRange(i.startDate, i.endDate)}` : `${i.days ? `${i.days} ${i.days === 1 ? "day" : "days"} · ` : ""}${dayRange(i.startDate, i.endDate)}`);

  return (
    <>
      <Head title="Approvals" sub="Every open request. HR steps in when a request is stuck 3 working days, or when there's no manager above." />
      <nav className="tabs" aria-label="Filter">
        {([["needs", "Needs you", c.needs], ["stuck", "Stuck", c.stuck], ["open", "All open", c.open], ["done", "Done this month", undefined]] as [Tab, string, number | undefined][]).map(([k, l, n]) => (
          <a key={k} href="#" className={tab === k ? "on" : ""} aria-current={tab === k ? "page" : undefined} onClick={(e) => { e.preventDefault(); setTab(k); }}>
            {l}{n !== undefined && <span className="n">{n}</span>}
          </a>
        ))}
      </nav>
      {q.isPending ? (
        <Skeleton h={320} />
      ) : q.error ? (
        <ErrorText error={q.error} />
      ) : q.data.items.length === 0 ? (
        <EmptyState icon="check" tone="ok" title={tab === "needs" ? "Nothing needs HR" : tab === "stuck" ? "Nothing is stuck" : tab === "done" ? "Nothing decided yet this month" : "No open requests"} body="Requests waiting with managers show under All open." />
      ) : (
        <>
          <div className="mcards">
            {q.data.items.map((i) => (
              <div key={`${i.kind}-${i.id}`} className="card" style={{ padding: 16, gap: 8 }}>
                <div className="row sp"><span className="p b">{i.userName}</span><Status tone={STATE[i.state]?.tone ?? "gry"}>{STATE[i.state]?.label ?? i.state}</Status></div>
                <p className="p">{i.what}</p>
                <p className="s">{when(i)}</p>
                <p className="s">{tab === "done" ? `By ${i.decidedByName ?? "—"}${i.onBehalfOfName ? ` for ${i.onBehalfOfName}` : ""}` : i.approverName ? `With ${i.approverName}${i.routedFromName ? `, covering for ${i.routedFromName}` : ""} · ${i.waitingDays} ${i.waitingDays === 1 ? "day" : "days"}` : "With HR · no manager above"}</p>
                {i.canAct && <button className="btn sm" onClick={() => setStepIn({ kind: i.kind, id: i.id, userName: i.userName, what: i.what.toLowerCase(), approverName: i.approverName })}>Decide</button>}
              </div>
            ))}
          </div>
          <div className="tw emp">
            <table className="t" style={{ minWidth: 900 }}>
              <thead><tr><th>Employee</th><th>Request</th><th>{tab === "done" ? "Decided by" : "With"}</th><th>{tab === "done" ? "Comment" : "Waiting"}</th><th>Status</th><th><span className="sr">Action</span></th></tr></thead>
              <tbody>
                {q.data.items.map((i) => (
                  <tr key={`${i.kind}-${i.id}`}>
                    <td><div className="cell"><Avatar name={i.userName} /><span><span className="b" style={{ display: "block", whiteSpace: "nowrap" }}>{i.userName}</span><span className="s">{i.department}</span></span></div></td>
                    <td>{i.what}<br /><span className="s">{when(i)}</span></td>
                    <td>
                      {tab === "done" ? (
                        <><span className="b">{i.decidedByName ?? "—"}</span>{i.onBehalfOfName && <><br /><span className="s">for {i.onBehalfOfName}</span></>}</>
                      ) : i.approverName ? (
                        <><span className="b">{i.approverName}</span><br /><span className="s">{i.routedFromName ? `covering for ${i.routedFromName}` : i.approverTitle}</span></>
                      ) : (
                        <><span className="b">HR</span><br /><span className="s">no manager above</span></>
                      )}
                    </td>
                    <td>{tab === "done" ? <span className="s">{i.comment || "—"}</span> : <Status tone={i.waitingDays >= 3 ? "bad" : i.waitingDays >= 2 ? "wait" : "gry"}>{i.waitingDays} {i.waitingDays === 1 ? "day" : "days"}</Status>}</td>
                    <td><Status tone={STATE[i.state]?.tone ?? "gry"}>{STATE[i.state]?.label ?? i.state}</Status></td>
                    <td>{i.canAct ? <button className="btn sm" style={{ width: "auto" }} onClick={() => setStepIn({ kind: i.kind, id: i.id, userName: i.userName, what: i.what.toLowerCase(), approverName: i.approverName })}>Decide</button> : tab !== "done" && <span className="s">With manager</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <p className="hint"><Icon name="info" size="s" />When HR approves or rejects, the employee and manager see "Decided by HR on behalf of the manager", with your reason.</p>
      <section className="panel" aria-labelledby="rr">
        <h2 className="t3" id="rr" style={{ fontWeight: 700 }}>How routing works</h2>
        <ol className="p" style={{ margin: 0, paddingLeft: 24, display: "flex", flexDirection: "column", gap: 8 }}>
          <li>Every request goes to the person's <span className="b">direct manager</span>.</li>
          <li>Manager on leave: it goes to <span className="b">whoever they picked</span> (their manager or HR), or their manager.</li>
          <li>No answer in <span className="b">2 working days</span>: a reminder, and their senior manager can step in. In 3: it shows here as Stuck.</li>
          <li>No one above (the founder): it comes to <span className="b">HR</span>.</li>
        </ol>
      </section>
      {stepIn && <StepInSheet target={stepIn} as="hr" onClose={() => setStepIn(null)} />}
    </>
  );
}
