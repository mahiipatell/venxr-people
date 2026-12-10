// Home: the check-in button and the live counter come first. One tap to check in.
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CalendarPlus, ChevronRight, FileText, HeartPulse, House, MapPin, ShieldCheck, Briefcase } from "lucide-react";
import { distanceMeters } from "@venxr/shared/src/geo";
import { api, ApiError } from "../lib/api";
import { useMe } from "../lib/auth";
import { GeoError, getPosition, locationHelp } from "../lib/geo";
import { greeting, hhmm, hoursMinutes, longDate, shortDate, time } from "../lib/format";
import { Page } from "../components/Layout";
import { Button, Card, Chip, ErrorNote, Field, Input, Sheet, Skeleton, StatusChip, Textarea, cx, useToast } from "../components/ui";

interface Location {
  id: string;
  name: string;
  type: "office" | "client";
  lat: number;
  lng: number;
  radiusM: number;
}
interface Session {
  id: string;
  workDate: string;
  mode: "office" | "client" | "wfh" | "on_duty";
  locationName: string | null;
  inAt: string;
  outAt: string | null;
  status: string;
  minutes: number;
}
interface Today {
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
}

type Choice = { kind: "auto" } | { kind: "location"; id: string } | { kind: "wfh" } | { kind: "on_duty" };

export default function Home() {
  const me = useMe();
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const today = useQuery({ queryKey: ["today"], queryFn: () => api<Today>("/attendance/today"), refetchInterval: 60_000 });
  const [choice, setChoice] = useState<Choice>({ kind: "auto" });
  const [picking, setPicking] = useState(false);
  const [consentOpen, setConsentOpen] = useState(false);
  const [problem, setProblem] = useState<{ title: string; body?: string; steps?: string[]; wfhLink?: boolean } | null>(null);
  const [correction, setCorrection] = useState<Today["missedCheckouts"][number] | null>(null);

  const data = today.data;
  const offset = useMemo(() => (data ? new Date(data.serverTime).getTime() - Date.now() : 0), [data]);

  // Default the choice to the approved WFH / On duty day, if there is one.
  useEffect(() => {
    if (data?.approvedDay && choice.kind === "auto") setChoice({ kind: data.approvedDay });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.approvedDay]);

  const checkIn = useMutation({
    mutationFn: async () => {
      setProblem(null);
      const fix = await getPosition();
      let body: Record<string, unknown> = { lat: fix.lat, lng: fix.lng, accuracy: fix.accuracy };
      if (choice.kind === "wfh" || choice.kind === "on_duty") body.mode = choice.kind;
      else if (choice.kind === "location") body = { ...body, mode: "office", locationId: choice.id };
      else {
        // Auto: the nearest location you're inside; otherwise your approved day; otherwise the nearest office.
        const sorted = [...(data?.locations ?? [])]
          .map((l) => ({ ...l, d: distanceMeters(fix.lat, fix.lng, l.lat, l.lng) }))
          .sort((a, b) => a.d - b.d);
        const inside = sorted.find((l) => l.d <= l.radiusM);
        if (inside) body = { ...body, mode: "office", locationId: inside.id };
        else if (data?.approvedDay) body.mode = data.approvedDay;
        else body = { ...body, mode: "office", locationId: sorted[0]?.id };
      }
      return api<Session>("/attendance/check-in", { body });
    },
    onSuccess: (s) => {
      toast(`Checked in at ${time(s.inAt)}`);
      qc.invalidateQueries({ queryKey: ["today"] });
    },
    onError: (e) => showProblem(e),
  });

  const checkOut = useMutation({
    mutationFn: async () => {
      // Location at check-out is recorded if available, but never blocks checking out.
      const fix = await getPosition().catch(() => null);
      return api<Session>("/attendance/check-out", { body: fix ? { lat: fix.lat, lng: fix.lng, accuracy: fix.accuracy } : {} });
    },
    onSuccess: (s) => {
      toast(`Checked out. ${hoursMinutes(s.minutes)} this session.`);
      qc.invalidateQueries({ queryKey: ["today"] });
    },
    onError: (e) => showProblem(e),
  });

  function showProblem(e: unknown) {
    if (e instanceof GeoError) {
      setProblem(
        e.kind === "denied"
          ? { title: "Location is turned off", body: "Check-in needs your location once, at the moment you tap.", steps: locationHelp() }
          : { title: "Couldn't get your location", body: e.message },
      );
    } else if (e instanceof ApiError && e.code === "OUTSIDE") {
      setProblem({ title: "You're outside the office", body: e.message, wfhLink: !data?.approvedDay });
    } else if (e instanceof ApiError && e.code === "WEAK_GPS") {
      setProblem({ title: "Weak GPS signal", body: "Step near a window or outside, wait a few seconds, and try again." });
    } else {
      setProblem({ title: "Couldn't check in", body: e instanceof Error ? e.message : "Try again." });
    }
    qc.invalidateQueries({ queryKey: ["today"] });
  }

  function onCheckIn() {
    if (!data) return;
    if (!data.consentGiven) setConsentOpen(true);
    else checkIn.mutate();
  }

  const firstName = me.name.split(" ")[0];

  return (
    <Page title={`${greeting()}, ${firstName}`}>
      {me.onboardingStatus !== "complete" && (
        <Link to="/onboarding" className="mb-4 flex items-center gap-3 rounded-2xl bg-lilac/60 p-4 text-navy">
          <ShieldCheck size={22} strokeWidth={2} />
          <span className="flex-1 text-sm font-medium">Finish setting up your profile</span>
          <ChevronRight size={20} />
        </Link>
      )}

      {data?.missedCheckouts
        .filter((m) => !m.correctionStatus || m.correctionStatus === "rejected")
        .map((m) => (
          <button key={m.id} onClick={() => setCorrection(m)} className="mb-4 flex w-full items-center gap-3 rounded-2xl bg-coral/25 p-4 text-left text-navy">
            <AlertTriangle size={22} strokeWidth={2} />
            <span className="flex-1 text-sm">
              <span className="font-bold">You didn't check out on {shortDate(m.workDate)}.</span> Tell HR your check-out time.
            </span>
            <ChevronRight size={20} />
          </button>
        ))}

      {!data ? (
        <Skeleton className="h-64" />
      ) : (
        <CheckInCard
          data={data}
          offset={offset}
          choice={choice}
          onPick={() => setPicking(true)}
          onCheckIn={onCheckIn}
          onCheckOut={() => checkOut.mutate()}
          busy={checkIn.isPending || checkOut.isPending}
        />
      )}
      {today.error && <div className="mt-3"><ErrorNote error={today.error} /></div>}

      {problem && (
        <div className="mt-3 rounded-2xl border border-coral bg-white p-4" role="alert">
          <p className="font-bold text-navy">{problem.title}</p>
          {problem.body && <p className="mt-1 text-sm text-graphite">{problem.body}</p>}
          {problem.steps && (
            <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-graphite">
              {problem.steps.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
          )}
          {problem.wfhLink && (
            <Button variant="secondary" size="sm" className="mt-3" onClick={() => navigate("/requests?new=wfh")}>
              Request WFH
            </Button>
          )}
        </div>
      )}

      {data && data.sessions.length > 0 && (
        <Card className="mt-4">
          <p className="mb-2 text-sm font-medium text-navy">Today</p>
          <ul className="space-y-2">
            {data.sessions.map((s) => (
              <li key={s.id} className="flex items-center justify-between text-sm">
                <span className="text-graphite">
                  {time(s.inAt)} – {s.outAt ? time(s.outAt) : "now"} · {modeLabel(s)}
                </span>
                <span className="font-medium text-navy">{s.status === "open" ? <StatusChip status="open" /> : hoursMinutes(s.minutes)}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <h2 className="mb-2 mt-6 font-heading text-base font-medium text-navy">Quick actions</h2>
      <div className="grid grid-cols-2 gap-3">
        <QuickAction to="/requests?new=leave" icon={<CalendarPlus size={22} strokeWidth={2} />} label="Apply for leave" />
        <QuickAction to="/requests?new=wfh" icon={<House size={22} strokeWidth={2} />} label="Request WFH" />
        {me.gender === "female" && <QuickAction to="/requests?new=wh_wfh" icon={<HeartPulse size={22} strokeWidth={2} />} label="Women's health day" />}
        <QuickAction to="/requests?new=on_duty" icon={<Briefcase size={22} strokeWidth={2} />} label="On duty" />
        <QuickAction to="/policies" icon={<FileText size={22} strokeWidth={2} />} label="Policies" />
      </div>

      <Sheet open={picking} onClose={() => setPicking(false)} title="Where are you working?">
        <div className="space-y-2">
          <PickRow active={choice.kind === "auto"} label="Nearest office (automatic)" sub="Picked from your location when you tap Check in" onClick={() => { setChoice({ kind: "auto" }); setPicking(false); }} />
          {data?.locations.map((l) => (
            <PickRow
              key={l.id}
              active={choice.kind === "location" && choice.id === l.id}
              label={l.name}
              sub={l.type === "client" ? "Client site" : "Office"}
              onClick={() => { setChoice({ kind: "location", id: l.id }); setPicking(false); }}
            />
          ))}
          {data?.approvedDay === "wfh" && <PickRow active={choice.kind === "wfh"} label="Work from home" sub="Approved for today" onClick={() => { setChoice({ kind: "wfh" }); setPicking(false); }} />}
          {data?.approvedDay === "on_duty" && <PickRow active={choice.kind === "on_duty"} label="On duty" sub="Approved for today" onClick={() => { setChoice({ kind: "on_duty" }); setPicking(false); }} />}
          {!data?.approvedDay && <p className="px-1 pt-2 text-xs text-muted">Work from home appears here on days your WFH is approved.</p>}
        </div>
      </Sheet>

      <Sheet open={consentOpen} onClose={() => setConsentOpen(false)} title="Allow location">
        <div className="space-y-4 text-sm text-graphite">
          <div className="flex justify-center py-2 text-navy">
            <MapPin size={40} strokeWidth={1.75} />
          </div>
          <p>
            <b>We read your location only when you tap Check in or Check out. Never in the background.</b>
          </p>
          <ul className="list-disc space-y-1 pl-5">
            <li>It confirms you're at the office or a client site.</li>
            <li>We store the position and its accuracy at those two moments only.</li>
            <li>Only you, your managers and HR can see it.</li>
          </ul>
          <Link to="/policies/location-privacy" className="inline-block font-medium text-navy underline">
            Read the location privacy notice
          </Link>
          <Button
            full
            onClick={async () => {
              await api("/me/consent", { body: { kind: "location" } });
              setConsentOpen(false);
              await qc.invalidateQueries({ queryKey: ["today"] });
              checkIn.mutate();
            }}
          >
            Allow and check in
          </Button>
          <Button full variant="ghost" onClick={() => setConsentOpen(false)}>
            Not now
          </Button>
        </div>
      </Sheet>

      <CorrectionSheet item={correction} onClose={() => setCorrection(null)} />
    </Page>
  );
}

function modeLabel(s: Session): string {
  if (s.mode === "wfh") return "WFH";
  if (s.mode === "on_duty") return "On duty";
  return s.locationName ?? "Office";
}

function CheckInCard(props: {
  data: Today;
  offset: number;
  choice: Choice;
  onPick: () => void;
  onCheckIn: () => void;
  onCheckOut: () => void;
  busy: boolean;
}) {
  const { data, offset, choice } = props;
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 15_000);
    return () => clearInterval(t);
  }, []);

  const open = data.open;
  const live = open ? Math.floor((Date.now() + offset - new Date(open.inAt).getTime()) / 60_000) : 0;
  const total = data.closedMinutes + (open && open.workDate === data.today ? live : 0);
  const fullLeave = data.leaveToday && data.leaveToday.half === "none";

  const choiceLabel =
    choice.kind === "auto"
      ? "Nearest office (automatic)"
      : choice.kind === "wfh"
        ? "Work from home"
        : choice.kind === "on_duty"
          ? "On duty"
          : data.locations.find((l) => l.id === choice.id)?.name ?? "Office";

  let chip: { text: string; tone: "emerald" | "lavender" | "amber" | "sky" };
  if (open) chip = { text: "Checked in", tone: "emerald" };
  else if (fullLeave) chip = { text: "On leave today", tone: "amber" };
  else if (data.approvedDay === "wfh") chip = { text: "WFH today", tone: "sky" };
  else if (data.approvedDay === "on_duty") chip = { text: "On duty today", tone: "sky" };
  else chip = { text: data.sessions.length ? "Checked out" : "Not checked in", tone: "lavender" };

  return (
    <div className="rounded-3xl bg-navy p-5 text-white">
      <div className="flex items-center justify-between">
        <Chip tone={chip.tone}>{chip.text}</Chip>
        <span className="text-xs text-sky">{longDate(data.today)}</span>
      </div>
      <p className="mt-5 text-xs uppercase tracking-wide text-sky">Worked today</p>
      <p className="font-heading text-[56px] font-bold leading-none text-sky" aria-live="polite" aria-label={`${hoursMinutes(total)} worked today`}>
        {hhmm(total)}
      </p>
      <p className="mt-2 min-h-5 text-sm text-white">
        {open ? `Since ${time(open.inAt)} · ${modeLabel(open)}` : fullLeave ? `${data.leaveToday!.typeName} leave` : " "}
      </p>

      {!open && !fullLeave && (
        <button onClick={props.onPick} className="mt-4 flex w-full items-center gap-2 rounded-xl bg-white/10 px-3 py-2 text-left text-sm">
          <MapPin size={18} strokeWidth={2} className="text-sky" />
          <span className="flex-1 truncate">{choiceLabel}</span>
          <span className="font-bold text-sky underline">Change</span>
        </button>
      )}

      <div className="mt-4">
        {open ? (
          <Button variant="light" full size="lg" loading={props.busy} onClick={props.onCheckOut}>
            Check out
          </Button>
        ) : (
          <Button variant="light" full size="lg" loading={props.busy} onClick={props.onCheckIn} disabled={Boolean(fullLeave) || data.locations.length === 0 && !data.approvedDay}>
            Check in
          </Button>
        )}
        {!open && data.locations.length === 0 && !data.approvedDay && (
          <p className="mt-2 text-center text-xs text-sky">No office location is set up yet. Ask HR.</p>
        )}
      </div>
    </div>
  );
}

function QuickAction({ to, icon, label }: { to: string; icon: React.ReactNode; label: string }) {
  return (
    <Link to={to} className="flex items-center gap-3 rounded-2xl border border-lavender bg-white p-4 text-navy active:bg-lavender/50">
      {icon}
      <span className="text-sm font-medium">{label}</span>
    </Link>
  );
}

function PickRow({ active, label, sub, onClick }: { active: boolean; label: string; sub: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className={cx("flex w-full items-center gap-3 rounded-2xl border p-4 text-left", active ? "border-navy bg-lavender" : "border-lavender bg-white")}>
      <MapPin size={20} strokeWidth={2} className="text-navy" />
      <span className="flex-1">
        <span className="block font-medium text-navy">{label}</span>
        <span className="block text-xs text-muted">{sub}</span>
      </span>
    </button>
  );
}

function CorrectionSheet({ item, onClose }: { item: Today["missedCheckouts"][number] | null; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [outTime, setOutTime] = useState("18:30");
  const [reason, setReason] = useState("");
  const save = useMutation({
    mutationFn: () => api(`/attendance/${item!.id}/correction`, { body: { outTime, reason } }),
    onSuccess: () => {
      toast("Sent to HR");
      qc.invalidateQueries({ queryKey: ["today"] });
      onClose();
    },
  });
  return (
    <Sheet open={Boolean(item)} onClose={onClose} title={item ? `Check-out on ${shortDate(item.workDate)}` : ""}>
      {item && (
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
          <p className="text-sm text-muted">You checked in at {time(item.inAt)}. HR will review the time you give.</p>
          <Field label="When did you stop working?">
            <Input type="time" required value={outTime} onChange={(e) => setOutTime(e.target.value)} />
          </Field>
          <Field label="Reason">
            <Textarea required minLength={3} placeholder="Forgot to check out before leaving" value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          <ErrorNote error={save.error} />
          <Button full type="submit" loading={save.isPending}>
            Send to HR
          </Button>
        </form>
      )}
    </Sheet>
  );
}
