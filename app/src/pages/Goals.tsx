// Goals and reviews (design: E12 employee, M07 manager rating, M09 skip-level; PRD FR-8, FR-9).
// - /goals: my goals with weights and progress, update progress with a note, self-review.
// - /goals/:userId: a manager adds and agrees a report's goals (weights must make 100%).
// - /team/reviews: a manager's reports to rate, and (senior managers) leads' ratings to review.
// - /reviews/:id: one review; what you can do depends on whether it's yours, your report's,
//   or your lead's report's.
import { useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { longYearDate } from "../lib/format";

const weekdayDate = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
import { Avatar, Banner, EmptyState, ErrorState, ErrorText, Field, Icon, Sheet, Skeleton, Spinner, Status, TopBar, cx, useToast } from "../components/kit";

type Goal = { id: string; ownerId: string; title: string; description: string; weight: number; progress: number; status: "draft" | "agreed"; lastUpdate: string | null; updatedAt: string };
type GoalsData = { goals: Goal[]; totalWeight: number; allAgreed: boolean };

function GoalCard({ g, onOpen }: { g: Goal; onOpen?: () => void }) {
  const body = (
    <>
      <div className="row sp" style={{ alignItems: "flex-start", width: "100%" }}>
        <h3 className="t3" style={{ fontWeight: 700, flex: 1, textAlign: "left" }}>{g.title}</h3>
        <span className="st nv">{g.weight}%</span>
      </div>
      <div className="bar" role="progressbar" aria-valuenow={g.progress} aria-valuemin={0} aria-valuemax={100} aria-label="Progress" style={{ height: 8, background: "var(--wash)", width: "100%" }}>
        <span style={{ width: `${g.progress}%`, background: "var(--navy)" }} />
      </div>
      <p className="s" style={{ textAlign: "left", width: "100%" }}>
        {g.progress}% · {g.lastUpdate ? `updated ${dayMonth(g.lastUpdate)}` : "no updates yet"}{g.status === "draft" ? " · waiting to be agreed" : ""}
      </p>
    </>
  );
  return onOpen ? (
    <button className="card goal" style={{ gap: 8 }} onClick={onOpen} aria-label={`${g.title}, ${g.weight}%, ${g.progress}% done. Update progress`}>{body}</button>
  ) : (
    <article className="card" style={{ gap: 8 }}>{body}</article>
  );
}

const dayMonth = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
const monthSpan = (from: string, to: string) => {
  const m = (d: string, y: boolean) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { month: "short", ...(y ? { year: "numeric" } : {}), timeZone: "UTC" });
  return `${m(from, false)} to ${m(to, true)}`;
};

function GoalSheet({ ownerId, goal, left, onClose }: { ownerId?: string; goal?: Goal; left: number; onClose: () => void }) {
  const qc = useQueryClient();
  const [title, setTitle] = useState(goal?.title ?? "");
  const [weight, setWeight] = useState(goal ? String(goal.weight) : left > 0 ? String(left) : "");
  const [description, setDescription] = useState(goal?.description ?? "");
  const save = useMutation({
    mutationFn: () =>
      goal
        ? api(`/performance/goals/${goal.id}`, { method: "PATCH", body: { title: title.trim(), weight: Number(weight), description: description.trim() } })
        : api("/performance/goals", { body: { ownerId, title: title.trim(), weight: Number(weight), description: description.trim() } }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["goals"] }); onClose(); },
  });
  const del = useMutation({
    mutationFn: () => api(`/performance/goals/${goal!.id}`, { method: "DELETE" }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["goals"] }); onClose(); },
  });
  const w = Number(weight);
  const problem = title.trim().length < 3 ? "Add the goal" : !(w >= 1 && w <= 100) ? "Weight is 1 to 100%" : null;
  return (
    <Sheet title={goal ? "Edit goal" : "Add a goal"} onClose={onClose}>
      <Field label="Goal or KRA" required htmlFor="g-t"><input id="g-t" className="in" maxLength={160} autoFocus value={title} placeholder="Ship the new onboarding flow" onChange={(e) => setTitle(e.target.value)} /></Field>
      <Field label="How it's measured" htmlFor="g-d"><textarea id="g-d" className="in" maxLength={1000} value={description} placeholder="Drop-off under 15% by December" onChange={(e) => setDescription(e.target.value)} /></Field>
      <Field label="Weight (%)" required htmlFor="g-w" hint={`All goals together make 100%. ${left}% is left.`}>
        <input id="g-w" className="in" inputMode="numeric" value={weight} onChange={(e) => setWeight(e.target.value.replace(/\D/g, "").slice(0, 3))} style={{ maxWidth: 160 }} />
      </Field>
      <ErrorText error={save.error ?? del.error} />
      <button className="btn" disabled={Boolean(problem) || save.isPending} onClick={() => save.mutate()}>{save.isPending ? <Spinner white /> : <Icon name="check" />}{goal ? "Save goal" : "Add goal"}</button>
      {goal && <button className="btn sec" style={{ color: "var(--coral-ink)" }} disabled={del.isPending} onClick={() => del.mutate()}><Icon name="trash" />Delete goal</button>}
    </Sheet>
  );
}

function ProgressSheet({ g, onClose, onEdit }: { g: Goal; onClose: () => void; onEdit?: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [p, setP] = useState(g.progress);
  const [note, setNote] = useState("");
  const save = useMutation({
    mutationFn: () => api(`/performance/goals/${g.id}/progress`, { body: { progress: p, note: note.trim() } }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["goals"] }); toast({ text: `Progress saved: ${p}%` }); onClose(); },
  });
  const steps = [0, 10, 20, 25, 30, 40, 50, 60, 75, 80, 90, 100];
  const below = steps.filter((x) => x < g.progress).pop();
  const choices = steps.filter((x) => x > g.progress).slice(0, 4).concat(below !== undefined ? [below] : []).concat(g.progress === 100 ? [100] : []);
  const shownChoices = [...new Set(choices.length >= 4 ? choices : steps.slice(-5))].sort((a, b) => a - b);
  return (
    <Sheet title="Update progress" onClose={onClose}>
      <p className="p b">{g.title}</p>
      <div className="f">
        <p className="fl">How far along?</p>
        <div className="r8 wrap" role="radiogroup">
          {shownChoices.map((c) => <button key={c} role="radio" aria-checked={p === c} className={cx("chip", p === c && "sel")} onClick={() => setP(c)}>{c}%</button>)}
        </div>
        <p className="hint">Was {g.progress}%</p>
      </div>
      <Field label="What changed?" htmlFor="pg-n"><textarea id="pg-n" className="in" maxLength={500} value={note} placeholder="Buttons, chips and cards done. Tables next." onChange={(e) => setNote(e.target.value)} /></Field>
      <ErrorText error={save.error} />
      <button className="btn" disabled={save.isPending || (p === g.progress && !note.trim())} onClick={() => save.mutate()}>{save.isPending ? <Spinner white /> : null}Save progress</button>
      {onEdit && <button className="lnk" style={{ alignSelf: "center" }} onClick={onEdit}>Edit goal or weight</button>}
    </Sheet>
  );
}

/** /goals: my goals (E12). */
export function MyGoals() {
  const q = useQuery({ queryKey: ["goals", "mine"], queryFn: () => api<GoalsData & { appraisal: any; managerName: string | null }>("/performance/goals/mine") });
  const subParts = q.data ? [q.data.allAgreed && q.data.managerName ? `Agreed with ${q.data.managerName.split(" ")[0]}` : q.data.managerName ? `With ${q.data.managerName.split(" ")[0]}` : null, q.data.appraisal?.periodStart ? monthSpan(q.data.appraisal.periodStart, q.data.appraisal.periodEnd) : null].filter(Boolean) : [];
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Goal | null>(null);
  const [updating, setUpdating] = useState<Goal | null>(null);
  const d = q.data;
  const left = d ? 100 - d.totalWeight : 0;
  return (
    <>
      <TopBar title="My goals" sub={subParts.length ? subParts.join(" · ") : "Goals and reviews"} back />
      <main className="bd pb">
        {q.isPending ? <Skeleton h={240} /> : q.error ? <ErrorState title="Couldn't load your goals" onRetry={() => q.refetch()} /> : (
          <>
            {d!.appraisal && (
              <div className="card" style={{ flexDirection: "row", alignItems: "center", gap: 16, background: "var(--lil-bg)", boxShadow: "none" }}>
                <span className="sq" style={{ background: "#fff" }}><Icon name="star" /></span>
                <p className="p" style={{ flex: 1 }}>
                  <span className="b">{d!.appraisal.cycleName} review {d!.appraisal.cycleStatus === "closed" ? "is complete" : "is open"}.</span>{" "}
                  {d!.appraisal.status === "self" ? `Self-review due ${weekdayDate(d!.appraisal.selfDue)}.` : d!.appraisal.status === "manager" ? "Sent. Waiting for your manager." : d!.appraisal.cycleStatus === "closed" ? "Your rating is ready." : "Rated. HR closes the cycle next."}
                </p>
              </div>
            )}
            {d!.goals.length === 0 ? (
              <EmptyState icon="target" title="No goals yet" body="Add your goals or KRAs with a weight each; together they make 100%. Your manager agrees them." />
            ) : (
              d!.goals.map((g) => <GoalCard key={g.id} g={g} onOpen={() => setUpdating(g)} />)
            )}
            {d!.goals.length > 0 && d!.totalWeight !== 100 && (
              <p className="errt"><Icon name="info" size="s" />Weights add up to {d!.totalWeight}% · {left}% left to plan</p>
            )}
            {d!.goals.length > 0 && d!.totalWeight === 100 && !d!.allAgreed && (
              <p className="hint"><Icon name="info" size="s" />Waiting for {d!.managerName?.split(" ")[0] ?? "your manager"} to agree these goals</p>
            )}
            {left > 0 && <button className="btn sec" onClick={() => setAdding(true)}><Icon name="plus" />Add a goal</button>}
            {d!.appraisal && (
              <Link to={`/reviews/${d!.appraisal.id}`} className="btn">
                {d!.appraisal.status === "self" ? "Start self-review" : "See my review"}
              </Link>
            )}
          </>
        )}
      </main>
      {adding && <GoalSheet left={left} onClose={() => setAdding(false)} />}
      {editing && <GoalSheet goal={editing} left={left + editing.weight} onClose={() => setEditing(null)} />}
      {updating && <ProgressSheet g={updating} onClose={() => setUpdating(null)} onEdit={() => { setEditing(updating); setUpdating(null); }} />}
    </>
  );
}

/** /goals/:userId: a manager sees, adds and agrees a report's goals. */
export function PersonGoals() {
  const { userId } = useParams();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["goals", userId], queryFn: () => api<GoalsData & { person: any; isDirectManager: boolean }>(`/performance/goals/of/${userId}`) });
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Goal | null>(null);
  const agree = useMutation({
    mutationFn: () => api(`/performance/goals/agree/${userId}`, { body: {} }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["goals"] }); qc.invalidateQueries({ queryKey: ["perf-team"] }); toast({ text: "Goals agreed" }); },
  });
  const d = q.data;
  const left = d ? 100 - d.totalWeight : 0;
  return (
    <>
      <TopBar title={d ? `${d.person.name.split(" ")[0]}'s goals` : "Goals"} sub={d?.person.designation} back />
      <main className="bd pb">
        {q.isPending ? <Skeleton h={240} /> : q.error ? <ErrorState title="Couldn't load goals" onRetry={() => q.refetch()} /> : (
          <>
            {d!.goals.length === 0 && <EmptyState icon="target" title="No goals yet" body="Add their goals with weights that make 100%, then agree them." />}
            {d!.goals.map((g) => <GoalCard key={g.id} g={g} onOpen={d!.isDirectManager ? () => setEditing(g) : undefined} />)}
            <p className={d!.totalWeight === 100 ? "hint" : "errt"}><Icon name="info" size="s" />Weights add up to {d!.totalWeight}%{d!.allAgreed ? " · agreed" : ""}</p>
            {d!.isDirectManager && left > 0 && <button className="btn sec" onClick={() => setAdding(true)}><Icon name="plus" />Add a goal</button>}
            {d!.isDirectManager && d!.goals.length > 0 && !d!.allAgreed && (
              <>
                <ErrorText error={agree.error} />
                <button className="btn" disabled={d!.totalWeight !== 100 || agree.isPending} onClick={() => agree.mutate()}>{agree.isPending ? <Spinner white /> : <Icon name="check" />}Agree goals</button>
                {d!.totalWeight !== 100 && <p className="hint" style={{ justifyContent: "center" }}>Weights need to make 100% first</p>}
              </>
            )}
          </>
        )}
      </main>
      {adding && <GoalSheet ownerId={userId} left={left} onClose={() => setAdding(false)} />}
      {editing && <GoalSheet goal={editing} left={left + editing.weight} onClose={() => setEditing(null)} />}
    </>
  );
}

/** /team/reviews: reports to rate (M07), and leads' ratings to review (M09). */
export function TeamReviews() {
  const team = useQuery({ queryKey: ["perf-team"], queryFn: () => api<{ people: any[] }>("/performance/team") });
  const reviews = useQuery({ queryKey: ["reviews"], queryFn: () => api<{ toRate: any[]; skip: any[] }>("/performance/reviews") });
  const label = (r: any) =>
    r.skipStatus === "sent_back" ? { t: "Sent back", tone: "bad" as const }
    : r.status === "self" ? { t: "Self-review due", tone: "gry" as const }
    : r.status === "manager" ? { t: "Rate now", tone: "wait" as const }
    : { t: `Rated ${r.overall}`, tone: "ok" as const };
  return (
    <>
      <TopBar title="Goals and reviews" sub="Your team" back />
      <main className="bd pb">
        {team.isPending || reviews.isPending ? <Skeleton h={240} /> : team.error ? <ErrorState title="Couldn't load your team" onRetry={() => team.refetch()} /> : (
          <>
            {(reviews.data?.toRate.length ?? 0) > 0 && (
              <section className="col" style={{ gap: 8 }} aria-labelledby="rt">
                <h2 className="t3" id="rt">{reviews.data!.toRate[0].cycleName} · rate by {longYearDate(reviews.data!.toRate[0].managerDue)}</h2>
                {reviews.data!.toRate.map((r) => {
                  const l = label(r);
                  return (
                    <Link key={r.id} to={`/reviews/${r.id}`} className="li">
                      <Avatar name={r.employeeName} />
                      <span className="col" style={{ gap: 0, flex: 1, minWidth: 0 }}><span className="p b">{r.employeeName}</span><span className="s">{r.designation}</span></span>
                      <Status tone={l.tone}>{l.t}</Status>
                    </Link>
                  );
                })}
              </section>
            )}
            {(reviews.data?.skip.length ?? 0) > 0 && (
              <section className="col" style={{ gap: 8 }} aria-labelledby="sk">
                <h2 className="t3" id="sk">Skip-level: your leads' ratings</h2>
                {reviews.data!.skip.map((r) => (
                  <Link key={r.id} to={`/reviews/${r.id}`} className="li">
                    <Avatar name={r.employeeName} />
                    <span className="col" style={{ gap: 0, flex: 1, minWidth: 0 }}><span className="p b">{r.employeeName}</span><span className="s">Rated {r.overall} by {r.managerName}</span></span>
                    <Status tone={r.skipStatus === "agreed" ? "ok" : "wait"}>{r.skipStatus === "agreed" ? "Agreed" : "Review"}</Status>
                  </Link>
                ))}
              </section>
            )}
            <section className="col" style={{ gap: 8 }} aria-labelledby="tg">
              <h2 className="t3" id="tg">Goals</h2>
              {team.data!.people.length === 0 && <p className="p muted">No one reports to you yet.</p>}
              {team.data!.people.map((p) => (
                <Link key={p.id} to={`/goals/${p.id}`} className="li">
                  <Avatar name={p.name} />
                  <span className="col" style={{ gap: 0, flex: 1, minWidth: 0 }}>
                    <span className="p b">{p.name}</span>
                    <span className="s">{p.goals ? `${p.goals} goals · ${p.totalWeight}% · ${p.progress}% done` : "No goals yet"}</span>
                  </span>
                  {p.drafts > 0 ? <Status tone="wait">To agree</Status> : p.goals ? <Status tone="ok">Agreed</Status> : <Icon name="next" />}
                </Link>
              ))}
            </section>
          </>
        )}
      </main>
    </>
  );
}

/** /reviews/:id: self-review, manager rating or skip-level review, by role. */
export function ReviewDetail() {
  const { id } = useParams();
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const q = useQuery({ queryKey: ["review", id], queryFn: () => api<{ appraisal: any }>(`/performance/appraisals/${id}`) });
  const a = q.data?.appraisal;
  const [scores, setScores] = useState<Record<string, number>>({});
  const [text, setText] = useState("");
  const [skipNote, setSkipNote] = useState("");
  const done = () => {
    for (const k of ["review", "reviews", "goals", "perf-team"]) qc.invalidateQueries({ queryKey: [k] });
  };
  const send = useMutation({
    mutationFn: () => {
      const ratings = a.goals.map((g: any) => ({ goalId: g.goalId, score: scores[g.goalId] }));
      return a.role === "self"
        ? api(`/performance/appraisals/${id}/self`, { body: { ratings, win: text.trim() } })
        : api<any>(`/performance/appraisals/${id}/rate`, { body: { ratings, note: text.trim() } });
    },
    onSuccess: (r: any) => { done(); toast({ text: a.role === "self" ? `Sent to ${a.managerName?.split(" ")[0] ?? "your manager"}` : `Rated ${r.overall} overall`, wide: true }); navigate(-1); },
  });
  const skip = useMutation({
    mutationFn: (action: "agree" | "send_back") => api(`/performance/appraisals/${id}/skip`, { body: { action, note: skipNote.trim() } }),
    onSuccess: (_d, action) => { done(); toast({ text: action === "agree" ? "Rating agreed" : "Sent back to the lead" }); navigate(-1); },
  });

  const editable = a && ((a.role === "self" && a.status === "self") || (a.role === "manager" && a.status === "manager"));
  const allRated = a ? a.goals.every((g: any) => scores[g.goalId]) : false;
  const overall = useMemo(() => {
    if (!a) return null;
    const w = a.goals.reduce((s: number, g: any) => s + g.weight, 0);
    if (!allRated || !w) return null;
    return Math.round((a.goals.reduce((s: number, g: any) => s + scores[g.goalId] * g.weight, 0) / w) * 10) / 10;
  }, [a, scores, allRated]);

  return (
    <>
      <TopBar title={!a ? "Review" : a.role === "self" ? "Self-review" : a.role === "manager" ? `Rate ${a.employeeName.split(" ")[0]}` : `${a.employeeName.split(" ")[0]}'s rating`} sub={a ? `${a.cycleName}${a.role === "self" ? ` · step ${a.status === "self" ? 1 : 2} of 2` : ""}` : undefined} back />
      <main className="bd pb">
        {q.isPending ? <Skeleton h={320} /> : q.error ? <ErrorState title="Couldn't load this review" onRetry={() => q.refetch()} /> : (
          <>
            {a.role === "manager" && a.skipStatus === "sent_back" && a.skipNote && (
              <Banner tone="warn" icon="warn"><p className="p"><span className="b">Sent back by your manager:</span> {a.skipNote}</p></Banner>
            )}
            {a.role === "self" && a.status === "self" && a.goals.some((g: any) => !g.agreed) && (
              <Banner tone="warn" icon="info"><p className="p">Your manager needs to agree your goals before you can send this.</p></Banner>
            )}
            {a.role === "self" && a.status === "self" && a.goals.length === 0 && (
              <EmptyState icon="target" title="Add your goals first" body="A review rates your goals. Add them and get them agreed."><Link to="/goals" className="btn sec" style={{ width: "auto" }}>My goals</Link></EmptyState>
            )}
            <p className="s">1 = far below, 3 = met, 5 = far above.{a.role === "self" && a.status === "self" ? ` ${a.managerName?.split(" ")[0] ?? "Your manager"} sees this after you send it.` : ""}</p>
            {a.goals.map((g: any) => (
              <div key={g.goalId} className="card" style={{ gap: 8 }}>
                <p className="p b">{g.title} · {g.weight}%</p>
                {a.role !== "self" && g.self !== null && <p className="s">Self-rating: <span className="b">{g.self}</span></p>}
                {editable ? (
                  <div className="r8" role="radiogroup" aria-label={`Rate ${g.title}`}>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <button key={n} role="radio" aria-checked={scores[g.goalId] === n} aria-label={`${n} of 5`} className={cx("chip", scores[g.goalId] === n && "sel")} style={{ width: 48, justifyContent: "center", padding: 0 }} onClick={() => setScores((s) => ({ ...s, [g.goalId]: n }))}>{n}</button>
                    ))}
                  </div>
                ) : (
                  <p className="s">
                    {a.role === "self" ? `You: ${g.self ?? "—"}` : ""}
                    {g.manager !== null ? `${a.role === "self" ? " · " : ""}Manager: ${g.manager}` : ""}
                  </p>
                )}
              </div>
            ))}
            {editable && (
              <Field label={a.role === "self" ? "Your biggest win" : "Note for them"} htmlFor="rv-t">
                <textarea id="rv-t" className="in" maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} placeholder={a.role === "self" ? "Onboarding drop-off went from 40% to 12%." : "Strong half. Next: lead the research plan."} />
              </Field>
            )}
            {!editable && a.win && <div className="card" style={{ gap: 8 }}><p className="fl">Biggest win</p><p className="p">{a.win}</p></div>}
            {!editable && a.overall !== null && <div className="card" style={{ gap: 8 }}><p className="fl">Overall</p><p className="t1">{a.overall} <span className="s">/ 5, weighted by goal</span></p>{a.managerNote && <p className="p">{a.managerNote}</p>}</div>}
            {a.role === "self" && a.status !== "self" && a.overall === null && <p className="hint"><Icon name="lock" size="s" />Your manager's rating shows here once HR closes the cycle.</p>}
            {a.role === "skip" && a.status === "done" && a.skipStatus !== "agreed" && (
              <section className="card" style={{ gap: 16 }}>
                <p className="p">Agree with {a.managerName?.split(" ")[0]}'s rating, or send it back with a note only they see. They stay the rater.</p>
                <Field label="Note for the lead" htmlFor="sk-n"><textarea id="sk-n" className="in" maxLength={1000} value={skipNote} onChange={(e) => setSkipNote(e.target.value)} placeholder="Goal 2 looks under-rated given the launch." /></Field>
                <ErrorText error={skip.error} />
                <div className="row" style={{ gap: 8 }}>
                  <button className="btn sm sec" style={{ flex: 1 }} disabled={skipNote.trim().length < 5 || skip.isPending} onClick={() => skip.mutate("send_back")}>Send back</button>
                  <button className="btn sm ok" style={{ flex: 1 }} disabled={skip.isPending} onClick={() => skip.mutate("agree")}><Icon name="check" size="s" />Agree</button>
                </div>
              </section>
            )}
          </>
        )}
      </main>
      {editable && a.goals.length > 0 && (
        <div className="foot">
          {!allRated ? (
            <p className="errt" style={{ justifyContent: "center" }}><Icon name="warn" size="s" />Rate all {a.goals.length} goals to send</p>
          ) : overall !== null && a.role === "manager" ? (
            <p className="hint" style={{ justifyContent: "center" }}>Overall {overall} (weighted)</p>
          ) : null}
          <ErrorText error={send.error} />
          <button className="btn" disabled={!allRated || send.isPending || (a.role === "self" && a.goals.some((g: any) => !g.agreed))} onClick={() => send.mutate()}>
            {send.isPending ? <Spinner white /> : null}{a.role === "self" ? `Send to ${a.managerName?.split(" ")[0] ?? "your manager"}` : "Send rating"}
          </button>
        </div>
      )}
    </>
  );
}
