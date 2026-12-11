// Request WFH (design: E06b), following the Venxr WFH Policy: Extended WFH (one stretch, a week's
// notice, manager approves), swapping this week's Wednesday WFH (manager approves), Women's health
// WFH for women (today only, no approval; the manager only hears "working from home") and On duty.
import { useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { addDays, eachDate, isWeekend, shortDate } from "@venxr/shared/src/dates";
import type { DayKind } from "@venxr/shared/src/constants";
import { api } from "../lib/api";
import { useMe } from "../lib/auth";
import { days as daysText, shortDay } from "../lib/format";
import { Banner, ErrorState, Field, Icon, MonthGrid, Skeleton, Spinner, TopBar, cx, useToast } from "../components/kit";
import type { Overview } from "./Leave";

const TITLES: Record<DayKind, string> = { wfh: "Extended WFH", on_duty: "Request On duty", wh_wfh: "Women's health WFH", wed_swap: "Swap Wednesday WFH" };

export default function RequestWfh() {
  const me = useMe();
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const asked = params.get("kind") as DayKind | null;
  const kind: DayKind = asked === "on_duty" || asked === "wed_swap" || (asked === "wh_wfh" && me.gender === "female") ? asked : "wfh";
  const [picked, setPicked] = useState<string[]>([]);
  const [reason, setReason] = useState("");

  const overview = useQuery({ queryKey: ["leave-overview"], queryFn: () => api<Overview>("/leave/overview") });
  const leave = useQuery({ queryKey: ["leave-mine"], queryFn: () => api<any[]>("/leave/mine") });
  const mine = useQuery({ queryKey: ["days-mine"], queryFn: () => api<{ requests: any[]; usage: any }>("/days/mine") });
  const today = overview.data?.today ?? "";
  const [month, setMonth] = useState("");
  const shownMonth = month || today.slice(0, 7);

  const holidays = useMemo(() => new Set((overview.data?.holidays ?? []).map((h) => h.date)), [overview.data]);
  // Days that already have leave, or another WFH / On duty request, can't be picked.
  const booked = useMemo(() => {
    const m = new Map<string, string>();
    for (const l of leave.data ?? []) if (["pending", "approved"].includes(l.status)) for (const d of eachDate(l.startDate, l.endDate)) m.set(d, "leave");
    for (const r of mine.data?.requests ?? []) if (["pending", "approved"].includes(r.status)) for (const d of r.dates) m.set(d, r.kind === "on_duty" ? "On duty" : "WFH");
    return m;
  }, [leave.data, mine.data]);

  const usage = mine.data?.usage;
  const left = kind === "wfh" && usage?.extended ? usage.extended.limit - usage.extended.used : kind === "wh_wfh" && usage?.whWfh ? usage.whWfh.limit - usage.whWfh.used : null;
  const noticeFrom = today ? addDays(today, 7) : "";

  const submit = useMutation({
    mutationFn: () => api<{ status: string }>("/days", { body: { kind, dates: picked, reason: reason.trim() } }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["days-mine"] });
      qc.invalidateQueries({ queryKey: ["today"] });
      toast({
        text: r.status === "approved" ? `Approved. ${picked.length === 1 ? "That day is" : "Those days are"} WFH.` : `Request sent to ${me.managerName?.split(" ")[0] ?? "HR"}`,
        wide: true,
      });
      navigate("/requests", { replace: true });
    },
  });

  function toggle(d: string) {
    // One day for a swap or Women's health; Extended WFH and On duty take several.
    if (kind === "wed_swap" || kind === "wh_wfh") return setPicked((p) => (p[0] === d ? [] : [d]));
    setPicked((p) => (p.includes(d) ? p.filter((x) => x !== d) : [...p, d].sort()));
  }

  const kinds: [DayKind, string][] = [
    ["wfh", "Extended"],
    ["wed_swap", "Swap Wed"],
    ...(me.gender === "female" ? [["wh_wfh", "Women's health"] as [DayKind, string]] : []),
    ["on_duty", "On duty"],
  ];
  const needsReason = kind !== "wh_wfh";
  const overLimit = left !== null && picked.length > left;
  const blocker = picked.length === 0 ? null : overLimit ? `You have ${left} left` : needsReason && reason.trim().length < 3 ? "Add a reason to continue" : null;
  const routing = useQuery({
    queryKey: ["leave-routing"],
    queryFn: () => api<{ approverName: string | null; toHR: boolean; managerName: string | null; managerAwayUntil: string | null }>("/leave/routing"),
    staleTime: 60_000,
  });
  const rt = routing.data;
  const approverFirst = rt ? (rt.toHR ? "HR" : rt.approverName?.split(" ")[0] ?? "HR") : me.managerName?.split(" ")[0] ?? "HR";
  const button = kind === "wh_wfh" ? "Confirm WFH today" : `Send to ${approverFirst} · ${daysText(picked.length)}`;
  const canPick = (d: string) =>
    kind === "wfh" ? d >= noticeFrom : kind === "wh_wfh" ? d === today : kind === "wed_swap" ? new Date(`${d}T00:00:00Z`).getUTCDay() !== 3 : true;

  return (
    <>
      <TopBar title={TITLES[kind]} sub={kind === "wfh" ? "Tap every working day of the stretch" : kind === "on_duty" ? "Tap each day you want" : "Tap one day"} back />
      <main className="bd">
        {rt?.managerAwayUntil && kind !== "wh_wfh" && (
          <Banner tone="info" icon="info" role="status">
            <p className="p"><span className="b">{rt.managerName?.split(" ")[0]} is on leave until {shortDate(rt.managerAwayUntil)}.</span> This goes to {rt.toHR ? "HR" : rt.approverName}, who covers for them.</p>
          </Banner>
        )}
        <div className="seg" role="radiogroup" aria-label="Request type">
          {kinds.map(([k, l]) => (
            <button key={k} role="radio" aria-checked={k === kind} className={k === kind ? "on" : ""} onClick={() => { setParams({ kind: k }, { replace: true }); setPicked([]); }}>
              {k === "wh_wfh" && <Icon name="heart" size="s" />}{l}
            </button>
          ))}
        </div>
        <Banner tone="info" icon="info">
          <p className="p"><span className="b">Every Wednesday is WFH</span> for everyone: no request needed, check in from anywhere.</p>
        </Banner>
        {kind === "wfh" && usage?.extended && (
          <p className="p muted">
            For a longer stretch away from office. One continuous stretch, at least 1 week ahead, approved by your manager.
            You have {Math.max(0, usage.extended.limit - usage.extended.used)} of {usage.extended.limit} working days
            and {Math.max(0, usage.extended.stretches - usage.extended.stretchesUsed)} of {usage.extended.stretches} {usage.extended.stretches === 1 ? "stretch" : "stretches"} left until {usage.extended.until}.
          </p>
        )}
        {kind === "wed_swap" && <p className="p muted">Need to be in office this Wednesday? Pick another day in the same week to work from home instead. Your manager approves it.</p>}
        {kind === "wh_wfh" && (
          <Banner tone="info" icon="shield">
            <p className="p">For today only, up to 2 days a month; unused days don't carry over. No approval needed: HR is informed. Your manager is told only that you're working from home, never why.</p>
          </Banner>
        )}
        {overview.isPending || leave.isPending || mine.isPending ? (
          <Skeleton h={320} />
        ) : overview.error ? (
          <ErrorState title="Couldn't load your calendar" onRetry={() => overview.refetch()} />
        ) : (
          <section className="card" style={{ padding: 16, gap: 8 }}>
            <MonthGrid
              month={shownMonth}
              onMonth={setMonth}
              minMonth={today.slice(0, 7)}
              cell={(d, day) => {
                const past = d < today;
                const off = isWeekend(d) || holidays.has(d);
                const b = booked.get(d);
                const sel = picked.includes(d);
                return (
                  <button
                    className={cx("d tile", past && "past", !past && off && "off", b && !past && "booked", d === today && "today", sel && "sel")}
                    disabled={past || off || Boolean(b) || !canPick(d)}
                    aria-pressed={sel}
                    aria-label={`${shortDate(d)}${b ? `, ${b} already booked` : off ? ", weekend or holiday" : ""}`}
                    onClick={() => toggle(d)}
                  >
                    {day}
                  </button>
                );
              }}
              footer={
                <div className="r8" style={{ gap: 16 }}>
                  <span className="r8 s"><span className="legend picked" />Picked</span>
                  <span className="r8 s"><span className="legend" style={{ background: "var(--lilac)" }} />Leave already booked</span>
                </div>
              }
            />
          </section>
        )}

        {kind === "wh_wfh" && left !== null && <p className="hint">{Math.max(0, left)} of {usage.whWfh.limit} Women's health days left this month.</p>}

        {picked.length > 0 && (
          <div className="r8 wrap" aria-label="Picked days">
            {picked.map((d) => (
              <span key={d} className="chip" style={{ paddingRight: 8, cursor: "default" }}>
                {shortDay(d)}
                <button className="ib" style={{ width: 24, height: 24 }} onClick={() => toggle(d)} aria-label={`Remove ${shortDate(d)}`}><Icon name="x" size="s" /></button>
              </span>
            ))}
          </div>
        )}

        <Field label={needsReason ? "Reason" : "Reason (optional)"} required={needsReason} htmlFor="why" hint={needsReason ? undefined : "Only HR sees this. Your manager never does."}>
          <input id="why" className="in" maxLength={500} placeholder={kind === "wfh" ? "Family function out of town" : kind === "wed_swap" ? "Client visit on Wednesday" : kind === "wh_wfh" ? "Optional" : "Client meeting in Mumbai"} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        {submit.error && <Banner tone="bad" icon="warn" role="alert"><p className="p">{submit.error.message}</p></Banner>}
      </main>
      <footer className="foot">
        {blocker && <p className="errt" style={{ justifyContent: "center" }}><Icon name="warn" size="s" />{blocker}</p>}
        <button className="btn busy" disabled={picked.length === 0 || Boolean(blocker) || submit.isPending} onClick={() => submit.mutate()}>
          {submit.isPending ? <><Spinner white />Sending…</> : picked.length ? button : "Pick at least one day"}
        </button>
      </footer>
    </>
  );
}
