// Home (design: E03, E04, E05). The check-in ring comes first: one tap to check in.
// Location is read only at the tap; the server decides whether it's inside the geofence.
import { leaveName } from "@venxr/shared/src/leave";
import { MenuButton } from "../components/SideMenu";
import { liveStatus, type LiveStatus } from "../components/LiveTracker";
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { distanceMeters } from "@venxr/shared/src/geo";
import { WFH_PER_MONTH, WH_WFH_PER_MONTH } from "@venxr/shared/src/constants";
import { api, ApiError, postOnce } from "../lib/api";
import { useMe } from "../lib/auth";
import { getPosition, GeoError } from "../lib/geo";
import { DEFAULT_SHIFT, clock, dayTitle, greeting, hhmm, hoursMinutes, shiftMinutes, shiftTime, shortDate } from "../lib/format";
import { Avatar, Banner, Icon, Skeleton, Sheet, Spinner, TopBar, useToast, cx } from "../components/kit";
import { LocationConsent } from "./Login";

interface Location { id: string; name: string; type: "office" | "client"; lat: number; lng: number; radiusM: number }
interface Session { id: string; workDate: string; mode: string; locationName: string | null; inAt: string; outAt: string | null; status: string; minutes: number; pausedAt?: string | null; pausedMinutes?: number }
export interface Today {
  today: string;
  serverTime: string;
  sessions: Session[];
  open: Session | null;
  closedMinutes: number;
  locations: Location[];
  consentGiven: boolean;
  approvedDay: "wfh" | "on_duty" | null;
  leaveToday: { half: string; typeName: string } | null;
  missedCheckouts: { id: string; workDate: string; inAt: string; correctionStatus: string | null }[];
  holiday: string | null;
  shift?: { start: string; end: string };
}
type Choice = { kind: "auto" } | { kind: "location"; id: string } | { kind: "wfh" } | { kind: "on_duty" };
type Problem = null | { kind: "outside"; message: string } | { kind: "weak"; message: string } | { kind: "denied" } | { kind: "other"; message: string };


/** The check-in ring: a dashed outline around a white disc, or a green progress ring while working. */
function Ring({ size, progress, load, children }: { size: "big" | "mid"; progress?: number; load?: boolean; children: React.ReactNode }) {
  const style = progress !== undefined ? { background: `conic-gradient(var(--green) ${Math.round(progress * 100)}%, var(--wash) 0)` } : undefined;
  return (
    <div className={cx("ring", size, progress !== undefined && "on", load && "load")} style={style}>
      <div className="disc">{children}</div>
    </div>
  );
}

const MODE_LABEL: Record<string, string> = { office: "", client: "", wfh: "Work from home", on_duty: "On duty" };

export default function Home() {
  const me = useMe();
  const qc = useQueryClient();
  const toast = useToast();
  const [choice, setChoice] = useState<Choice>({ kind: "auto" });
  const [picker, setPicker] = useState(false);
  const [consentOpen, setConsentOpen] = useState(false);
  const [problem, setProblem] = useState<Problem>(null);
  const [anyway, setAnyway] = useState(false);

  const today = useQuery({ queryKey: ["today"], queryFn: () => api<Today>("/attendance/today"), refetchInterval: 60_000 });
  const overview = useQuery({ queryKey: ["leave-overview"], queryFn: () => api<any>("/leave/overview") });
  const daysMine = useQuery({ queryKey: ["days-mine"], queryFn: () => api<any>("/days/mine") });
  const tasks = useQuery({ queryKey: ["offboarding-tasks"], queryFn: () => api<{ tasks: any[] }>("/offboarding/tasks"), staleTime: 60_000 });
  const data = today.data;
  const shift = data?.shift ?? DEFAULT_SHIFT;

  // Default the picker to an approved WFH / On duty day.
  useEffect(() => {
    if (data?.approvedDay && choice.kind === "auto") setChoice({ kind: data.approvedDay });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.approvedDay]);

  // Live counter: ticks on the phone from the server's check-in time, no polling.
  const offset = useMemo(() => (data ? new Date(data.serverTime).getTime() - Date.now() : 0), [data]);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!data?.open) return;
    // Tick every second while paused (the "outside for" timer), every 15 s otherwise.
    const t = setInterval(() => tick((n) => n + 1), data?.open?.pausedAt ? 1000 : 15_000);
    return () => clearInterval(t);
  }, [data?.open, data?.open?.pausedAt]);
  // Time outside the office boundary doesn't count: subtract finished pauses and the one running now.
  const pausedNow = data?.open?.pausedAt ? Math.max(0, Math.floor((Date.now() + offset - new Date(data.open.pausedAt).getTime()) / 60_000)) : 0;
  const pausedTotal = (data?.open?.pausedMinutes ?? 0) + pausedNow;
  const openMinutes = data?.open ? Math.max(0, Math.floor((Date.now() + offset - new Date(data.open.inAt).getTime()) / 60_000) - pausedTotal) : 0;
  const workedToday = (data?.closedMinutes ?? 0) + (data?.open && data.open.workDate === data.today ? openMinutes : 0);

  const checkIn = useMutation({
    mutationFn: async () => {
      setProblem(null);
      const fix = await getPosition();
      let body: Record<string, unknown> = { lat: fix.lat, lng: fix.lng, accuracy: fix.accuracy };
      if (choice.kind === "wfh" || choice.kind === "on_duty") body.mode = choice.kind;
      else if (choice.kind === "location") body = { ...body, mode: "office", locationId: choice.id };
      else {
        // Auto: the location you're inside; else your approved day; else the nearest office.
        const sorted = [...(data?.locations ?? [])].map((l) => ({ ...l, d: distanceMeters(fix.lat, fix.lng, l.lat, l.lng) })).sort((a, b) => a.d - b.d);
        const inside = sorted.find((l) => l.d <= l.radiusM);
        if (inside) body = { ...body, mode: "office", locationId: inside.id };
        else if (data?.approvedDay) body.mode = data.approvedDay;
        else body = { ...body, mode: "office", locationId: sorted[0]?.id };
      }
      return postOnce<Session>("/attendance/check-in", body);
    },
    onSuccess: (s) => {
      toast({ text: `You're in. Checked in at ${clock(s.inAt)}.` });
      qc.invalidateQueries({ queryKey: ["today"] });
    },
    onError: (e) => {
      if (e instanceof GeoError) setProblem(e.kind === "denied" ? { kind: "denied" } : { kind: "other", message: e.message });
      else if (e instanceof ApiError && e.code === "OUTSIDE") setProblem({ kind: "outside", message: e.message });
      else if (e instanceof ApiError && e.code === "WEAK_GPS") setProblem({ kind: "weak", message: `Accuracy ±${Math.round(e.details?.accuracy ?? 0)} m, needs 100 m or better.` });
      else if (e instanceof ApiError && e.code === "ALREADY_IN") toast({ text: e.message, tone: "info" });
      else setProblem({ kind: "other", message: e instanceof Error ? e.message : "Try again." });
      qc.invalidateQueries({ queryKey: ["today"] });
    },
  });

  const checkOut = useMutation({
    mutationFn: async () => {
      // Location at check-out is recorded if available, but never blocks checking out.
      const fix = await getPosition().catch(() => null);
      return postOnce<Session>("/attendance/check-out", fix ? { lat: fix.lat, lng: fix.lng, accuracy: fix.accuracy } : {});
    },
    onSuccess: (s) => {
      toast({ text: `Checked out. ${hoursMinutes(s.minutes)} this session.` });
      qc.invalidateQueries({ queryKey: ["today"] });
    },
    onError: (e) => toast({ text: e instanceof Error ? e.message : "Couldn't check out. Try again.", tone: "info" }),
  });

  const consent = useMutation({
    mutationFn: () => api("/me/consent", { body: {} }),
    onSuccess: () => {
      setConsentOpen(false);
      qc.invalidateQueries({ queryKey: ["today"] });
      qc.invalidateQueries({ queryKey: ["me"] });
      checkIn.mutate();
    },
  });

  function onCheckIn() {
    if (!data) return;
    if (!data.consentGiven) setConsentOpen(true);
    else checkIn.mutate();
  }

  // What the location chip says before the tap.
  const offices = (data?.locations ?? []).filter((l) => l.type === "office");
  const clients = (data?.locations ?? []).filter((l) => l.type === "client");
  const chipLabel =
    choice.kind === "wfh" ? "Work from home" : choice.kind === "on_duty" ? "On duty" : choice.kind === "location" ? data?.locations.find((l) => l.id === choice.id)?.name ?? "Pick a location" : offices[0]?.name ?? clients[0]?.name ?? "Your location";
  const chipIcon = choice.kind === "wfh" ? "home" : choice.kind === "on_duty" ? "briefcase" : "pin";

  const firstName = me.name.split(" ")[0];
  const offline = today.isError && today.error instanceof ApiError && today.error.status === 0;
  const lastSynced = today.dataUpdatedAt ? clock(new Date(today.dataUpdatedAt)) : null;
  const isWeekend = data ? [0, 6].includes(new Date(`${data.today}T00:00:00Z`).getUTCDay()) : false;
  const dayOff = data && (data.holiday || isWeekend) && !data.open && !anyway;
  const onFullLeave = data?.leaveToday && data.leaveToday.half === "none";
  const missedToReport = (data?.missedCheckouts ?? []).filter((m) => !m.correctionStatus || m.correctionStatus === "rejected");
  // E03/E04: when something needs doing first (a banner, or blocked location), the ring shrinks and the leave tiles step aside.
  const needsAttention = me.onboardingStatus !== "complete" || missedToReport.length > 0;
  const stepsDone = me.onboardingStatus === "invited" ? 1 : me.photoUrl && me.phone && me.gender ? 3 : 2;

  return (
    <>
      <TopBar
        lead={<MenuButton />}
        hi={data ? dayTitle(data.today) : greeting()}
        title={`Hey ${firstName}`}
      />
      <main className="bd pb">
        {offline && (
          <Banner tone="bad" icon="wifi" role="alert">
            <p className="p"><span className="b">No connection. Try again.</span> Check-in needs internet. Connect to Wi-Fi or mobile data.</p>
            <button className="btn sm sec" style={{ alignSelf: "flex-start" }} onClick={() => today.refetch()}><Icon name="retry" size="s" />Try again</button>
          </Banner>
        )}
        {me.onboardingStatus !== "complete" && (
          <Banner tone="info" icon="user" center>
            <p className="p"><span className="b">Finish your profile.</span> You stopped at step {stepsDone} of 3.</p>
            <Link to="/onboarding" className="btn sm" style={{ alignSelf: "flex-start" }}>Continue setup</Link>
          </Banner>
        )}
        {missedToReport.map((m) => (
          <Banner key={m.id} tone="warn" center>
            <p className="p"><span className="b">You didn't check out on {shortDate(m.workDate)}.</span> Tell HR your check-out time.</p>
            <Link to={`/missed/${m.id}`} state={m} className="btn sm" style={{ alignSelf: "flex-start" }}>Add check-out time</Link>
          </Banner>
        ))}
        {(tasks.data?.tasks ?? []).length > 0 && (
          <Banner tone="info" icon="flag" center>
            <p className="p"><span className="b">Clearance needed.</span> {tasks.data!.tasks.map((t) => t.name).join(", ")} {tasks.data!.tasks.length === 1 ? "is" : "are"} leaving.</p>
            <Link to="/approvals" className="btn sm sec" style={{ alignSelf: "flex-start" }}>Review</Link>
          </Banner>
        )}

        {today.isPending ? (
          <HomeSkeleton />
        ) : problem?.kind === "denied" ? (
          <section className="card" role="alert">
            <span className="ico bad"><Icon name="pin" /></span>
            <div className="col" style={{ gap: 8 }}>
              <h2 className="t2">Location is blocked</h2>
              <p className="p muted">We can't check you in without it. Turn it on in 3 steps:</p>
            </div>
            <ol style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 16 }}>
              {locationSteps().map((s, i) => (
                <li key={i} className="row" style={{ alignItems: "flex-start" }}>
                  <span className="av sm" style={{ fontSize: 14 }}>{i + 1}</span>
                  <p className="p" style={{ paddingTop: 4 }}>{s}</p>
                </li>
              ))}
            </ol>
            <button className="btn" onClick={() => { setProblem(null); onCheckIn(); }}><Icon name="retry" />Try again</button>
            <Link to="/wfh" className="btn sec">Request WFH instead</Link>
          </section>
        ) : (
          <section className="card" aria-label="Today's attendance" style={{ padding: "24px 16px 16px" }}>
            {checkIn.isPending ? (
              <Ring size="mid" load>
                <span className="spin" style={{ width: 40, height: 40 }} />
                <p className="t2" style={{ fontSize: 16 }}>Finding you</p>
                <p className="s">Takes a few seconds</p>
              </Ring>
            ) : data?.open ? (
              <>
                <Ring size="big" progress={Math.min(1, workedToday / shiftMinutes(shift))}>
                  {data.open.pausedAt ? <span className="st wait">Check-in paused</span> : <span className="st ok">Working</span>}
                  <p className="t0" aria-label={`${Math.floor(workedToday / 60)} hours ${workedToday % 60} minutes`}>{hhmm(workedToday)}</p>
                  <p className="s">of {Math.round(shiftMinutes(shift) / 6) / 10}h shift</p>
                </Ring>
                <p className="r8" style={{ margin: 0, alignSelf: "center", font: "500 14px/24px var(--poppins)", color: "var(--green-ink)", textAlign: "center" }}>
                  <Icon name="check" size="s" />
                  Checked in at {clock(data.open.inAt)} · {data.open.locationName?.replace(/ office$/, "") ?? MODE_LABEL[data.open.mode]}
                </p>
                {(data.open.mode === "office" || data.open.mode === "client") && <LiveLine />}
                {data.open.pausedAt && <OutsideTimer since={data.open.pausedAt} offset={offset} />}
                {(data.open.pausedAt || pausedTotal > 0) && <PauseLog sessionId={data.open.id} pausedAt={data.open.pausedAt ?? null} totalMinutes={pausedTotal} />}
              </>
            ) : offline ? (
              <Ring size="big">
                <p className="t2" style={{ fontSize: 16 }}>Status unknown</p>
                {lastSynced && <p className="s">Last synced {lastSynced}</p>}
              </Ring>
            ) : dayOff ? (
              <>
                <Ring size="big">
                  <span className="sq lil"><Icon name="sun" /></span>
                  <p className="t2" style={{ fontSize: 16 }}>{data!.holiday ?? "Weekly off"}</p>
                  <p className="s">No check-in<br />needed today</p>
                </Ring>
                <p className="p muted" style={{ textAlign: "center" }}>Next shift: {nextShift(data!.today)} at {shiftTime(shift.start)}</p>
                <button className="lnk" style={{ alignSelf: "center" }} onClick={() => setAnyway(true)}>Working today? Check in anyway</button>
              </>
            ) : onFullLeave ? (
              <Ring size="big">
                <span className="sq lil"><Icon name="cal" /></span>
                <p className="t2" style={{ fontSize: 18 }}>On leave</p>
                <p className="s">{leaveName(data!.leaveToday!.typeName, true)}<br />today</p>
              </Ring>
            ) : (
              <Ring size={problem || needsAttention ? "mid" : "big"}>
                {!problem && !needsAttention && <span className="sq"><Icon name="clock" /></span>}
                <p className="t2">{workedToday > 0 ? "Checked out" : "Not checked in"}</p>
                <p className="s">{workedToday > 0 ? `${hoursMinutes(workedToday)} today` : `Shift ${shiftTime(shift.start)} – ${shiftTime(shift.end)}`}</p>
              </Ring>
            )}

            {problem?.kind === "outside" && (
              <Banner tone="bad" icon="pin" role="alert">
                <p className="p"><span className="b">{problem.message.split(". ")[0]}.</span> {problem.message.split(". ").slice(1).join(". ")}</p>
                {!data?.approvedDay && <Link to="/wfh" className="lnk">Request WFH</Link>}
              </Banner>
            )}
            {problem?.kind === "weak" && (
              <Banner tone="warn" icon="target" role="status">
                <p className="p"><span className="b">Weak GPS signal.</span> Step near a window and try again. ({problem.message})</p>
              </Banner>
            )}
            {problem?.kind === "other" && (
              <Banner tone="bad" role="alert"><p className="p">{problem.message}</p></Banner>
            )}

            {!data?.open && !dayOff && !onFullLeave && !offline && (
              <button className="chip" style={{ alignSelf: "center" }} aria-haspopup="dialog" aria-label={`Check-in location: ${chipLabel}. Change`} onClick={() => setPicker(true)}>
                <Icon name={chipIcon} size="s" />{chipLabel}<Icon name="down" size="s" />
              </button>
            )}

            {data?.open ? (
              <button className="btn big sec" onClick={() => checkOut.mutate()} disabled={checkOut.isPending}>
                {checkOut.isPending ? <Spinner /> : <Icon name="logout" />}Check out
              </button>
            ) : offline ? (
              <button className="btn big" disabled><Icon name="check" />Check in</button>
            ) : !dayOff && !onFullLeave ? (
              <button className="btn big busy" onClick={onCheckIn} disabled={checkIn.isPending || !data}>
                {checkIn.isPending ? <><Spinner white />Checking your location…</> : problem ? <><Icon name="retry" />Try again</> : <><Icon name="check" />{workedToday > 0 ? "Check in again" : "Check in"}</>}
              </button>
            ) : null}
          </section>
        )}

        {!today.isPending && !needsAttention && problem?.kind !== "denied" && <BalanceChips overview={overview.data} days={daysMine.data} offline={offline} lastSynced={lastSynced} female={me.gender === "female"} />}

        {!offline && !today.isPending && (
          <div className="row" style={{ gap: 8 }}>
            <Link to="/leave" className="act"><span className="sq lil"><Icon name="cal" /></span><span className="t3" style={{ fontWeight: 700 }}>Apply leave</span></Link>
            <Link to="/wfh" className="act"><span className="sq"><Icon name="home" /></span><span className="t3" style={{ fontWeight: 700 }}>Request WFH</span></Link>
          </div>
        )}
        {!offline && !today.isPending && (
          <div className="row" style={{ gap: 8 }}>
            <Link to="/expenses" className="act"><span className="sq ok"><Icon name="wallet" /></span><span className="t3" style={{ fontWeight: 700 }}>Expenses</span></Link>
            <Link to="/badges" className="act"><span className="sq lil"><Icon name="star" /></span><span className="t3" style={{ fontWeight: 700 }}>Badges</span></Link>
          </div>
        )}
        {(me.isManager || me.isHR) && !offline && (
          <div className="row" style={{ gap: 8 }}>
            <Link to="/attendance" className="lnk" style={{ fontSize: 12 }}>My attendance</Link>
            <span className="s">·</span>
            <Link to="/company/policies" className="lnk" style={{ fontSize: 12 }}>HR policies</Link>
          </div>
        )}
      </main>

      {picker && data && (
        <Sheet title="Where are you today?" onClose={() => setPicker(false)}>
          <LocationPicker
            data={data}
            offices={offices}
            clients={clients}
            choice={choice}
            onUse={(c) => {
              setChoice(c);
              setPicker(false);
              setProblem(null);
            }}
          />
        </Sheet>
      )}
      {consentOpen && <LocationConsent busy={consent.isPending} onAllow={() => consent.mutate()} onNotNow={() => setConsentOpen(false)} />}
    </>
  );
}

function locationSteps() {
  const ua = navigator.userAgent;
  if (/iPhone|iPad/.test(ua)) {
    return [<>Open your phone <span className="b">Settings</span></>, <>Tap <span className="b">Privacy &amp; Security</span> › <span className="b">Location Services</span></>, <>Tap <span className="b">Safari Websites</span> › <span className="b">While Using the App</span></>];
  }
  return [<>Open your phone <span className="b">Settings</span></>, <>Tap <span className="b">Apps</span> › <span className="b">Venxr People</span> (or Chrome)</>, <>Tap <span className="b">Location</span> › <span className="b">Allow while using the app</span></>];
}

function LocationPicker({ data, offices, clients, choice, onUse }: { data: Today; offices: Location[]; clients: Location[]; choice: Choice; onUse: (c: Choice) => void }) {
  const [sel, setSel] = useState<Choice>(choice.kind === "auto" ? (offices[0] ? { kind: "location", id: offices[0].id } : { kind: "auto" }) : choice);
  const isSel = (c: Choice) => JSON.stringify(c) === JSON.stringify(sel);
  const Option = ({ c, icon, title, sub }: { c: Choice; icon: "home" | "briefcase" | "building" | "pin"; title: string; sub: string }) => (
    <button role="radio" aria-checked={isSel(c)} className="li" style={{ padding: "8px 16px", border: isSel(c) ? "2px solid var(--navy)" : undefined }} onClick={() => setSel(c)}>
      <span className="ico m"><Icon name={icon} /></span>
      <span className="col" style={{ gap: 0, flex: 1 }}>
        <span className="p b">{title}</span>
        <span className="s">{sub}</span>
      </span>
      <span style={{ width: 24, height: 24, borderRadius: 999, border: isSel(c) ? "7px solid var(--navy)" : "2px solid var(--periwinkle)", flex: "none" }} />
    </button>
  );
  const label = sel.kind === "wfh" ? "Work from home" : sel.kind === "on_duty" ? "On duty" : sel.kind === "location" ? data.locations.find((l) => l.id === sel.id)?.name : "Nearest location";
  return (
    <>
      <div className="col" role="radiogroup" style={{ gap: 8 }}>
        {data.approvedDay === "wfh" && <Option c={{ kind: "wfh" }} icon="home" title="Work from home" sub={(data as any).wfhWhy === "wednesday" ? "Wednesday WFH · check in from anywhere" : "Approved for today · check in from anywhere"} />}
        {data.approvedDay === "on_duty" && <Option c={{ kind: "on_duty" }} icon="briefcase" title="On duty" sub="Approved for today · check in from anywhere" />}
        {offices.map((l, i) => (
          <Option key={l.id} c={{ kind: "location", id: l.id }} icon="building" title={l.name} sub={`${i === 0 ? "Default · " : ""}${l.radiusM} m radius`} />
        ))}
        {clients.length > 0 && <p className="s b" style={{ color: "var(--navy)", marginTop: 8 }}>Client sites</p>}
        {clients.map((l) => (
          <Option key={l.id} c={{ kind: "location", id: l.id }} icon="pin" title={l.name} sub={`Client site · ${l.radiusM} m radius`} />
        ))}
        {data.locations.length === 0 && <p className="p muted">No office location is set up yet. Ask HR.</p>}
      </div>
      {!data.approvedDay && <p className="hint"><Icon name="info" size="s" />Work from home shows only on days your WFH is approved.</p>}
      <button className="btn" onClick={() => onUse(sel)}>Use {label}</button>
    </>
  );
}

function BalanceChips({ overview, days, offline, lastSynced, female }: { overview: any; days: any; offline: boolean; lastSynced: string | null; female: boolean }) {
  if (!overview) {
    return (
      <>
        <Skeleton w="40%" h={24} />
        <div className="bento"><Skeleton h={112} /><Skeleton h={112} /><Skeleton h={112} /></div>
      </>
    );
  }
  const b = overview.balance;
  if (offline) {
    const wfhLeft = days?.usage?.extended ? Math.max(0, days.usage.extended.limit - days.usage.extended.used) : null;
    const whLeft = female && days?.usage?.whWfh ? Math.max(0, days.usage.whWfh.limit - days.usage.whWfh.used) : null;
    return (
      <section className="col" style={{ gap: 8 }} aria-label="Leave balance">
        <h2 className="t3">Leave balance</h2>
        <div className="r8" style={{ flexWrap: "wrap" }}>
          <span className="chip off">Leave {b.available}</span>
          {wfhLeft != null && <span className="chip off">Extended WFH {wfhLeft}</span>}
          {whLeft != null && <span className="chip off">Women's health {whLeft}</span>}
        </div>
        {lastSynced && <p className="s">Saved from {lastSynced}. May be out of date.</p>}
      </section>
    );
  }
  const earned = Math.max(b.available, b.credited + b.carriedOver + b.adjustments);
  const wfh = days?.usage?.extended;
  const wh = days?.usage?.whWfh;
  const tiles: { label: string; n: number | null; of: string; pct: number; to: string; bg: string }[] = [
    { label: "Leave", n: b.available, of: ` / ${earned}`, pct: earned ? b.available / earned : 0, to: "/leave", bg: "lil" },
    { label: "Extended WFH", n: wfh ? Math.max(0, wfh.limit - wfh.used) : null, of: wfh ? ` / ${wfh.limit}` : "", pct: wfh && wfh.limit ? Math.max(0, wfh.limit - wfh.used) / wfh.limit : 0, to: "/wfh", bg: "sky" },
    ...(female && wh ? [{ label: "Women's health", n: Math.max(0, wh.limit - wh.used), of: " / month", pct: Math.max(0, wh.limit - wh.used) / wh.limit, to: "/wfh?kind=wh_wfh", bg: "grn" }] : []),
    // Leave types HR added with their own allowance (e.g. Mental health 2 a year).
    ...((overview?.types ?? []) as any[]).filter((t) => t.own).map((t) => ({
      label: t.name, n: t.own.left, of: ` / ${t.own.of}`, pct: t.own.of ? t.own.left / t.own.of : 0, to: "/leave", bg: "lil",
    })),
  ];
  return (
    <section className="col" style={{ gap: 8 }} aria-label="Leave balance">
      <div className="r8 sp">
        <h2 className="t3">Leave left</h2>
        {!offline && <Link to="/requests" className="lnk" style={{ fontSize: 12 }}>My requests</Link>}
      </div>
      <div className="bento" style={tiles.length === 2 ? { gridTemplateColumns: "repeat(2,minmax(0,1fr))" } : undefined}>
        {tiles.map((t) => (
          <Link key={t.label} to={t.to} className={cx("tile", t.bg, offline && "off")} aria-label={`${t.label}: ${t.n ?? "unknown"} left`}>
            <span className="s" style={{ minHeight: 32, color: "var(--navy)", fontWeight: 500 }}>{t.label}</span>
            <span className="n">{t.n ?? "–"}<small>{t.of}</small></span>
            <span className="bar" aria-hidden="true"><span style={{ width: `${Math.round(Math.min(1, t.pct) * 100)}%` }} /></span>
          </Link>
        ))}
      </div>
      {offline && lastSynced && <p className="s">Saved from {lastSynced}. May be out of date.</p>}
      {!offline && <p className="s">Earned and sick leave share one balance, 24 days for the year, use them whenever you like. Every Wednesday is WFH.</p>}
    </section>
  );
}

function HomeSkeleton() {
  return (
    <>
    <section className="card" style={{ alignItems: "center" }} aria-busy="true" aria-label="Loading">
      <div className="sk" style={{ width: 200, height: 200, borderRadius: 999 }} />
      <div className="sk" style={{ width: 160, height: 40, borderRadius: 999 }} />
      <div className="sk" style={{ width: "100%", height: 72, borderRadius: 999 }} />
    </section>
    <div className="sk" style={{ width: "40%", height: 24 }} />
    <div className="r8"><div className="sk" style={{ width: 96, height: 40, borderRadius: 999 }} /><div className="sk" style={{ width: 96, height: 40, borderRadius: 999 }} /><div className="sk" style={{ width: 96, height: 40, borderRadius: 999 }} /></div>
    <div className="r8"><div className="sk" style={{ width: "50%", height: 56, borderRadius: 999 }} /><div className="sk" style={{ width: "50%", height: 56, borderRadius: 999 }} /></div>
    </>
  );
}

// Next weekday after today, e.g. "Monday, 14 Dec".
function nextShift(today: string) {
  const d = new Date(`${today}T00:00:00Z`);
  do d.setUTCDate(d.getUTCDate() + 1); while ([0, 6].includes(d.getUTCDay()));
  return d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short", timeZone: "UTC" });
}

/** Live "outside for 12:34" while the check-in is paused; it resumes by itself on return. */
function OutsideTimer({ since, offset }: { since: string; offset: number }) {
  const secs = Math.max(0, Math.floor((Date.now() + offset - new Date(since).getTime()) / 1000));
  const h = Math.floor(secs / 3600), m = Math.floor((secs % 3600) / 60), sec = secs % 60;
  const t = `${h ? `${h}:` : ""}${String(m).padStart(h ? 2 : 1, "0")}:${String(sec).padStart(2, "0")}`;
  return (
    <div className="ban warn" role="timer" aria-live="off" style={{ alignItems: "center" }}>
      <Icon name="clock" />
      <div className="col" style={{ gap: 0, flex: 1 }}>
        <p className="p b">Check-in paused · outside for {t}</p>
        <p className="s">Went out at {new Date(since).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" })}. It resumes by itself when you're back in the office.</p>
      </div>
    </div>
  );
}

/** Today's pauses: out at, back at, how long. */
function PauseLog({ sessionId, pausedAt, totalMinutes }: { sessionId: string; pausedAt: string | null; totalMinutes: number }) {
  const q = useQuery({
    queryKey: ["pauses", sessionId, pausedAt],
    queryFn: () => api<{ pauses: { startedAt: string; endedAt: string | null; minutes: number }[] }>(`/attendance/sessions/${sessionId}/pauses`),
  });
  const t = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
  const list = q.data?.pauses ?? [];
  if (!list.length) return null;
  return (
    <div className="col" style={{ gap: 4 }}>
      <p className="s b" style={{ color: "var(--navy)" }}>Out of office today · {Math.floor(totalMinutes / 60)}h {String(totalMinutes % 60).padStart(2, "0")}m</p>
      {list.map((p, i) => (
        <p key={i} className="s">Out {t(p.startedAt)} → {p.endedAt ? `back ${t(p.endedAt)} · ${p.minutes} min` : "still outside"}</p>
      ))}
    </div>
  );
}

/** "Live location: inside Venxr Pune office · 5:58 PM" so people can see tracking working. */
function LiveLine() {
  const [s, setS] = useState<LiveStatus | null>(liveStatus);
  useEffect(() => {
    const on = () => setS(liveStatus ? { ...liveStatus } : null);
    window.addEventListener("venxr-live", on);
    return () => window.removeEventListener("venxr-live", on);
  }, []);
  const t = s ? new Date(s.at).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }) : "";
  const text = !s
    ? "Live location: checking…"
    : s.error
      ? `Live location: ${s.error}. Allow location to pause and resume automatically.`
      : s.outsideM === undefined
        ? `Live location: ${s.why === "outside_hours" ? "off (8 AM to 8 PM only)" : s.why === "weak_gps" ? `weak GPS (±${s.accuracy} m), waiting for a better signal` : "on"} · ${t}`
        : s.outsideM === 0
          ? `Live location: inside ${s.locationName ?? "the office"} · ±${s.accuracy} m · ${t}`
          : `Live location: ${s.outsideM} m outside ${s.locationName ?? "the office"} · ±${s.accuracy} m · ${t}`;
  return <p className="s r8" style={{ justifyContent: "center", textAlign: "center" }}><Icon name="pin" size="s" />{text}</p>;
}
