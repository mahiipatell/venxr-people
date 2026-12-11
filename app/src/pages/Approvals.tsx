// Approvals (design: M01, M02). Approve shows an Undo toast; the decision is sent when the
// toast closes (5 s), or straight away if the manager leaves the screen.
import { leaveName } from "@venxr/shared/src/leave";
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMe } from "../lib/auth";
import { api, fileUrl } from "../lib/api";
import { dayList, dayRange, days, longYearDate } from "../lib/format";
import { Avatar, Banner, EmptyState, Field, Icon, Sheet, Skeleton, Spinner, TopBar, cx, useToast } from "../components/kit";

type Filter = "all" | "leave" | "wfh";
const UNDO_MS = 5000;

const path = (item: any, action: "approve" | "reject") => `/approvals/${item.kind === "leave" ? "leave" : "day"}/${item.id}/${action}`;
import { ExpenseCard } from "./Expenses";

const firstName = (n: string) => n.split(" ")[0];
const what = (item: any) => (item.kind === "leave" ? leaveName(item.typeName) : item.label);

export default function Approvals() {
  const qc = useQueryClient();
  const toast = useToast();
  const me = useMe();
  const q = useQuery({ queryKey: ["approvals"], queryFn: () => api<{ items: any[] }>("/approvals"), refetchInterval: 30_000 });
  const tasks = useQuery({ queryKey: ["offboarding-tasks"], queryFn: () => api<{ tasks: any[] }>("/offboarding/tasks") });
  const noms = useQuery({ queryKey: ["nominations"], queryFn: () => api<{ items: any[] }>("/badges/nominations") });
  const claims = useQuery({ queryKey: ["expenses", "inbox"], queryFn: () => api<{ claims: any[] }>("/expenses/inbox") });
  const [filter, setFilter] = useState<Filter>("all");
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [failed, setFailed] = useState<{ item: any; message: string } | null>(null);
  const [rejecting, setRejecting] = useState<any | null>(null);
  const timers = useRef(new Map<string, { timer: number; send: () => void }>());

  const keyOf = (i: any) => `${i.kind}-${i.id}`;
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["approvals"] });
    qc.invalidateQueries({ queryKey: ["team-calendar"] });
  };

  // Leaving the screen, switching apps, locking the phone or closing the tab sends anything
  // still waiting out its undo window, so an approval is never lost.
  useEffect(() => {
    const pending = timers.current;
    const flush = () => {
      for (const { timer, send } of [...pending.values()]) {
        window.clearTimeout(timer);
        send();
      }
      pending.clear();
    };
    const onHide = () => document.visibilityState === "hidden" && flush();
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", flush);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, []);

  function approve(item: any) {
    const key = keyOf(item);
    setFailed(null);
    setHidden((h) => new Set(h).add(key));
    const send = () => {
      timers.current.delete(key);
      api(path(item, "approve"), { body: { comment: "" } })
        .then(refresh)
        .catch((e) => {
          setHidden((h) => {
            const n = new Set(h);
            n.delete(key);
            return n;
          });
          setFailed({ item, message: e.message });
        });
    };
    const timer = window.setTimeout(send, UNDO_MS);
    timers.current.set(key, { timer, send });
    toast({
      text: `Approved ${firstName(item.userName)}'s ${what(item)}`,
      ms: UNDO_MS,
      wide: true,
      undo: () => {
        window.clearTimeout(timer);
        timers.current.delete(key);
        setHidden((h) => {
          const n = new Set(h);
          n.delete(key);
          return n;
        });
      },
    });
  }

  const reject = useMutation({
    mutationFn: ({ item, comment }: { item: any; comment: string }) => api(path(item, "reject"), { body: { comment } }),
    onSuccess: (_d, { item }) => {
      setRejecting(null);
      toast({ text: `Rejected ${firstName(item.userName)}'s ${what(item)}` });
      refresh();
    },
  });

  const items = (q.data?.items ?? []).filter((i) => !hidden.has(keyOf(i)));
  const extra = (tasks.data?.tasks.length ?? 0) + (noms.data?.items.length ?? 0) + (claims.data?.claims.length ?? 0);
  const leaveCount = items.filter((i) => i.kind === "leave").length;
  const shown = items.filter((i) => filter === "all" || (filter === "leave" ? i.kind === "leave" : i.kind !== "leave"));

  return (
    <>
      <TopBar title="Approvals" sub={q.data ? (items.length + extra ? `${items.length + extra} waiting for you` : "Nothing waiting") : q.error ? "Couldn't refresh" : "Loading…"} />
      <main className="bd pb">
        {failed && (
          <Banner tone="bad" icon="warn" role="alert">
            <p className="p"><span className="b">Approve didn't go through.</span> {firstName(failed.item.userName)}'s {what(failed.item)} is still pending. {failed.message}</p>
            <button className="btn sm" style={{ alignSelf: "flex-start" }} onClick={() => approve(failed.item)}><Icon name="retry" size="s" />Retry approve</button>
          </Banner>
        )}
        {(tasks.data?.tasks ?? []).map((t) => <ClearanceCard key={`${t.userId}-${t.kind}`} task={t} />)}
        {(noms.data?.items ?? []).map((n) => <NominationCard key={n.id} n={n} />)}
        {(claims.data?.claims ?? []).map((c) => <ExpenseCard key={c.id} c={c} />)}

        {q.isPending ? (
          <div className="col" aria-busy="true" style={{ gap: 16 }}>
            {[0, 1].map((k) => (
              <div key={k} className="card" style={{ gap: 16 }}>
                <div className="row"><Skeleton w={40} h={40} round /><div className="col" style={{ gap: 8, flex: 1 }}><Skeleton h={16} w="60%" /><Skeleton h={16} w="40%" /></div></div>
                <Skeleton h={40} />
                <div className="row" style={{ gap: 8 }}><Skeleton h={40} round /><Skeleton h={40} round /></div>
              </div>
            ))}
          </div>
        ) : q.error ? (
          <EmptyState icon="warn" tone="bad" title="Couldn't load approvals" body="Check your internet connection and try again. Nothing you did is lost.">
            <button className="btn" style={{ width: "auto" }} onClick={() => q.refetch()}><Icon name="retry" />Try again</button>
          </EmptyState>
        ) : items.length === 0 && extra > 0 ? null : items.length === 0 ? (
          <EmptyState icon="check" tone="ok" title="You're all caught up" body="Leave, WFH, expense claims and badge nominations from your team land here. We'll notify you.">
            <Link to="/team" className="btn sec" style={{ width: "auto" }}>See team today</Link>
          </EmptyState>
        ) : (
          <>
            <div className="r8 wrap" role="radiogroup" aria-label="Filter">
              {([["all", `All ${items.length}`], ["leave", `Leave ${leaveCount}`], ["wfh", `WFH ${items.length - leaveCount}`]] as [Filter, string][]).map(([f, l]) => (
                <button key={f} role="radio" aria-checked={filter === f} className={cx("chip", filter === f && "sel")} onClick={() => setFilter(f)}>{l}</button>
              ))}
            </div>
            {shown.map((item) => (
              <article key={keyOf(item)} className="card" style={{ padding: 16, gap: 16 }}>
                <div className="row">
                  <Avatar name={item.userName} photoUrl={item.photoUrl} />
                  <div className="col" style={{ gap: 0, flex: 1, minWidth: 0 }}>
                    <p className="p b">{item.userName}</p>
                    <p className="s">{item.designation}</p>
                  </div>
                  {item.userId === me?.id ? <span className="st lil">Your request</span> : item.hrQueue && <span className="st lil">HR queue</span>}
                </div>
                <div className="col" style={{ gap: 0 }}>
                  <p className="p b r8">
                    <Icon name={item.kind === "leave" ? "cal" : item.kind === "on_duty" ? "briefcase" : item.womensHealth ? "heart" : "home"} size="s" />
                    {item.kind === "leave" ? `${item.typeName} leave · ${item.half !== "none" ? "half day" : days(item.days)}` : `${item.label} · ${days(item.dates.length)}`}
                  </p>
                  <p className="s">{item.kind === "leave" ? dayRange(item.startDate, item.endDate) : dayList(item.dates)}</p>
                  {item.kind === "leave" && <p className="s">{item.balanceWord ? `${item.balanceWord}: ` : "Balance "}{item.balance} left · {Math.round((item.balance - item.days) * 10) / 10} after this</p>}
                </div>
                {item.reason && <blockquote className="quote">“{item.reason}”</blockquote>}
                {item.reasonHidden && <p className="s r8"><Icon name="shield" size="s" />The reason stays private.</p>}
                {item.documentUrl && <a className="lnk" href={fileUrl(item.documentUrl)!} target="_blank" rel="noreferrer"><Icon name="file" size="s" /> Medical certificate</a>}
                {item.documentNeeded && (
                  <p className={item.documentOverdue ? "errt" : "hint"}>
                    <Icon name={item.documentOverdue ? "warn" : "info"} size="s" />
                    {item.documentOverdue ? "Medical certificate overdue (2-day window passed)." : `Certificate not added yet. Due ${longYearDate(item.documentDueDate)}.`}
                  </p>
                )}
                <div className="row" style={{ gap: 8 }}>
                  <button className="btn sm no" style={{ flex: 1 }} onClick={() => { reject.reset(); setRejecting(item); }}><Icon name="x" size="s" />Reject</button>
                  <button className="btn sm ok" style={{ flex: 1 }} onClick={() => approve(item)}><Icon name="check" size="s" />Approve</button>
                </div>
              </article>
            ))}
          </>
        )}
      </main>
      {rejecting && <RejectSheet item={rejecting} busy={reject.isPending} error={reject.error} onClose={() => setRejecting(null)} onReject={(comment) => reject.mutate({ item: rejecting, comment })} />}
    </>
  );
}

function RejectSheet({ item, busy, error, onClose, onReject }: { item: any; busy: boolean; error: Error | null; onClose: () => void; onReject: (c: string) => void }) {
  const [comment, setComment] = useState("");
  return (
    <Sheet title={`Reject ${firstName(item.userName)}'s ${what(item)}?`} onClose={onClose}>
      <p className="s" style={{ marginTop: -8 }}>{item.kind === "leave" ? dayRange(item.startDate, item.endDate) : dayList(item.dates)}</p>
      <form className="col" style={{ gap: 16 }} onSubmit={(e) => { e.preventDefault(); onReject(comment.trim()); }}>
        <Field label="Why?" required htmlFor="why" hint={`${firstName(item.userName)} sees this comment.`}>
          <textarea id="why" className="in" autoFocus maxLength={500} placeholder="Overlaps the client launch. Can you move it a week?" value={comment} onChange={(e) => setComment(e.target.value)} />
        </Field>
        {error && <p className="errt" role="alert"><Icon name="warn" size="s" />{error.message}</p>}
        <button className="btn danger" disabled={comment.trim().length < 3 || busy}>{busy ? <Spinner /> : null}Reject request</button>
        <button type="button" className="btn sec" onClick={onClose}>Keep it pending</button>
      </form>
    </Sheet>
  );
}

function ClearanceCard({ task }: { task: any }) {
  const qc = useQueryClient();
  const toast = useToast();
  const clear = useMutation({
    mutationFn: () => api(`/offboarding/${task.userId}/clear`, { body: { kind: task.kind } }),
    onSuccess: () => {
      toast({ text: `${task.kind === "manager" ? "Handover" : "Money"} check done for ${firstName(task.name)}` });
      qc.invalidateQueries({ queryKey: ["offboarding-tasks"] });
    },
  });
  return (
    <article className="card" style={{ padding: 16, gap: 8 }}>
      <div className="row">
        <span className="ico m wait"><Icon name="flag" /></span>
        <div className="col" style={{ gap: 0, flex: 1 }}>
          <p className="p b">{task.kind === "manager" ? "Handover check" : "Money check"} · {task.name} is leaving</p>
          <p className="s">{task.designation} · last day {longYearDate(task.lastWorkingDay)}</p>
        </div>
      </div>
      <p className="s">{task.kind === "manager" ? "Tick this when they've handed over their work and nothing is pending with you." : "Tick this when no money is pending either way: final salary, any advance they took, and expense claims are all settled."}</p>
      {clear.error && <p className="errt"><Icon name="warn" size="s" />{clear.error.message}</p>}
      <button className="btn sm ok" disabled={clear.isPending} onClick={() => clear.mutate()}>{clear.isPending ? <Spinner /> : <Icon name="check" size="s" />}{task.kind === "manager" ? "Handover is done" : "All money is settled"}</button>
    </article>
  );
}

function NominationCard({ n }: { n: any }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [rejecting, setRejecting] = useState(false);
  const [comment, setComment] = useState("");
  const decide = useMutation({
    mutationFn: (approve: boolean) => api(`/badges/nominations/${n.id}/${approve ? "approve" : "reject"}`, { body: approve ? {} : { comment: comment.trim() } }),
    onSuccess: (_r, approve) => {
      qc.invalidateQueries({ queryKey: ["nominations"] });
      qc.invalidateQueries({ queryKey: ["badge-feed"] });
      toast({ text: approve ? `${firstName(n.userName)} got the ${n.badgeName} badge` : "Nomination declined. They've been told." });
    },
  });
  return (
    <article className="card" style={{ gap: 12, padding: 16 }}>
      <div className="row" style={{ alignItems: "flex-start" }}>
        <span className="badge-ico" style={{ width: 40, height: 40 }}><Icon name={n.icon} /></span>
        <div className="col" style={{ gap: 0, flex: 1 }}>
          <h3 className="t3" style={{ fontWeight: 700 }}>{n.userName} · {n.badgeName}</h3>
          <p className="s">Nominated by {n.nominatedByName ?? "a colleague"}{n.hrQueue ? " · HR decides" : ""}</p>
        </div>
      </div>
      <blockquote className="quote">“{n.citation}”</blockquote>
      {rejecting ? (
        <div className="col" style={{ gap: 8 }}>
          <textarea className="in" value={comment} onChange={(e) => setComment(e.target.value)} placeholder={`Tell ${firstName(n.nominatedByName ?? "them")} why`} />
          <div className="row" style={{ gap: 8 }}>
            <button className="btn sm sec" style={{ flex: 1 }} onClick={() => setRejecting(false)}>Back</button>
            <button className="btn sm danger" style={{ flex: 1 }} disabled={comment.trim().length < 3 || decide.isPending} onClick={() => decide.mutate(false)}>Decline</button>
          </div>
        </div>
      ) : (
        <div className="row" style={{ gap: 8 }}>
          <button className="btn sm no" style={{ flex: 1 }} onClick={() => setRejecting(true)}><Icon name="x" size="s" />Decline</button>
          <button className="btn sm ok" style={{ flex: 1 }} disabled={decide.isPending} onClick={() => decide.mutate(true)}><Icon name="check" size="s" />Give badge</button>
        </div>
      )}
      {decide.error && <p className="errt"><Icon name="warn" size="s" />{decide.error.message}</p>}
    </article>
  );
}
