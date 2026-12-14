// The public demo's guide: a short tour on first login, and a "What to try" button that
// opens a checklist of things to try for the role you picked, plus "Switch role".
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useLocation } from "react-router-dom";
import { useAuth, useMe } from "../lib/auth";
import { DEMO, DEMO_COMPANY } from "../lib/demo";
import { Icon, Sheet, type IconName } from "./kit";

type Role = "employee" | "manager" | "hr";
type Step = { icon: IconName; title: string; body: string };
type Try = { to: string; icon: IconName; text: string };

const TOUR: Record<Role, Step[]> = {
  employee: [
    { icon: "pin", title: "Check in with one tap", body: "On Home, tap Check in. The office is a 4-corner boundary on a map; step outside and your time pauses automatically, then resumes when you're back. (Location is simulated in this demo.)" },
    { icon: "calendar", title: "Leave and WFH in seconds", body: "Apply leave or request WFH from Home. Your balance and the company's rules (notice, half days, Women's health WFH) are checked for you." },
    { icon: "inbox", title: "Track every request", body: "Requests shows everything you've asked for and who it's waiting on. You get a notification the moment it's decided." },
    { icon: "target", title: "Goals and reviews", body: "Open the menu (☰) → My goals to update progress and start your self-review." },
    { icon: "grid", title: "Find anything in Company", body: "People, your reporting line, badges and policies are all in the Company tab." },
  ],
  manager: [
    { icon: "inbox", title: "Approve in one tap", body: "Approvals shows what your team is waiting on. Approve with one tap (with 10 seconds to undo); rejecting asks for a comment." },
    { icon: "users", title: "Who's in today", body: "Team shows who is in the office, working from home, on leave or not in yet, plus attendance and a team calendar." },
    { icon: "star", title: "Goals and reviews", body: "Agree your team's goals and rate their reviews from Team → Goals and reviews." },
    { icon: "swap", title: "Nothing gets stuck", body: "If you're on leave, requests go to whoever covers for you. After 2 working days a senior manager can step in, after 3 HR can." },
    { icon: "pin", title: "Your own attendance too", body: "Check in from Home like everyone else. Time outside the office boundary pauses automatically." },
  ],
  hr: [
    { icon: "shield", title: "HR admin", body: "Open the menu (☰) → HR admin. Everything for running the company is in the sidebar." },
    { icon: "clock", title: "Attendance logs", body: "HR admin → Attendance → View more on anyone: every check-in, check-out, time in office and each time they stepped out." },
    { icon: "pin", title: "Draw the office", body: "HR admin → Locations: choose 4 corners and tap them on the satellite map. Check-in and auto pause/resume use that boundary." },
    { icon: "users", title: "People in bulk", body: "HR admin → Employees: add one person, or upload a CSV to add a whole team; each gets an invite." },
    { icon: "inbox", title: "Unstick approvals", body: "HR admin → Approvals shows requests waiting 3+ working days, so you can decide them with a reason." },
  ],
};

const TRY: Record<Role, Try[]> = {
  employee: [
    { to: "/", icon: "pin", text: "Check in, then check out" },
    { to: "/leave", icon: "calendar", text: "Apply for a day of leave" },
    { to: "/wfh", icon: "home", text: "Request WFH or Women's health WFH" },
    { to: "/goals", icon: "target", text: "Update a goal and start your self-review" },
    { to: "/attendance", icon: "clock", text: "See your month, weekly hours and pauses" },
    { to: "/company/policies", icon: "file", text: "Read a policy and mark it read" },
  ],
  manager: [
    { to: "/approvals", icon: "inbox", text: "Approve or reject your team's requests" },
    { to: "/team", icon: "users", text: "See who's in today" },
    { to: "/team/reviews", icon: "star", text: "Rate a report's review" },
    { to: "/company/badges", icon: "award", text: "Give someone a badge" },
    { to: "/", icon: "pin", text: "Check in yourself" },
  ],
  hr: [
    { to: "/admin/attendance", icon: "clock", text: "Open someone's attendance log (View more)" },
    { to: "/admin/locations", icon: "pin", text: "Draw an office boundary with 4 corners" },
    { to: "/admin/employees", icon: "users", text: "Add an employee or import a CSV" },
    { to: "/admin/approvals", icon: "inbox", text: "Decide a stuck approval" },
    { to: "/admin/appraisals", icon: "star", text: "See the review cycle progress" },
    { to: "/admin/leave", icon: "calendar", text: "Change the leave rules" },
  ],
};

const DONE_KEY = "vp_try_done";
const load = (): string[] => {
  try { return JSON.parse(localStorage.getItem(DONE_KEY) ?? "[]"); } catch { return []; }
};

export default function DemoGuide() {
  const { status } = useAuth();
  if (!DEMO || status !== "signed_in") return null;
  return <Guide />;
}

function Guide() {
  const me = useMe();
  const { signOut } = useAuth();
  const loc = useLocation();
  const role: Role = me.isHR ? "hr" : me.isManager ? "manager" : "employee";
  const [tour, setTour] = useState<number | null>(() => {
    try { return localStorage.getItem("vp_tour_done") ? null : 0; } catch { return 0; }
  });
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState<string[]>(load);
  // Visiting a page ticks its item.
  useEffect(() => {
    const hit = TRY[role].find((t) => t.to === loc.pathname);
    if (hit && !done.includes(`${role}:${hit.to}`)) {
      const next = [...done, `${role}:${hit.to}`];
      setDone(next);
      try { localStorage.setItem(DONE_KEY, JSON.stringify(next)); } catch { /* fine */ }
    }
  }, [loc.pathname, role]); // eslint-disable-line react-hooks/exhaustive-deps
  const endTour = () => {
    setTour(null);
    try { localStorage.setItem("vp_tour_done", "1"); } catch { /* fine */ }
  };
  const steps = TOUR[role];
  const items = TRY[role];
  const count = items.filter((t) => done.includes(`${role}:${t.to}`)).length;
  const who = role === "hr" ? "HR" : role === "manager" ? "a manager" : "an employee";

  return createPortal(
    <>
      {tour === null && (
        <button className="demo-fab" onClick={() => setOpen(true)} aria-label="What to try in this demo">
          <Icon name="flag" size="s" />What to try <span className="n">{count}/{items.length}</span>
        </button>
      )}
      {tour !== null && (
        <>
          <div className="scrim" style={{ zIndex: 70 }} onClick={endTour} aria-hidden="true" />
          <div className="tour" role="dialog" aria-modal="true" aria-label="Quick tour">
            <div className="r8 sp">
              <span className="s b" style={{ color: "var(--navy)" }}>Quick tour · {tour + 1} of {steps.length}</span>
              <button className="lnk" style={{ fontSize: 12 }} onClick={endTour}>Skip</button>
            </div>
            <span className="sq" style={{ width: 56, height: 56, borderRadius: 20 }}><Icon name={steps[tour].icon} /></span>
            <h2 className="t2">{steps[tour].title}</h2>
            <p className="p muted">{steps[tour].body}</p>
            <div className="r8" aria-hidden="true">
              {steps.map((_, i) => <span key={i} className={`dotstep${i === tour ? " on" : ""}`} />)}
            </div>
            <div className="row" style={{ gap: 8 }}>
              {tour > 0 && <button className="btn sec" style={{ flex: 1 }} onClick={() => setTour(tour - 1)}>Back</button>}
              <button className="btn" style={{ flex: 2 }} onClick={() => (tour < steps.length - 1 ? setTour(tour + 1) : (endTour(), setOpen(true)))}>
                {tour < steps.length - 1 ? "Next" : "See what to try"}
              </button>
            </div>
          </div>
        </>
      )}
      {open && (
        <Sheet title="What to try" onClose={() => setOpen(false)}>
          <p className="s">You're {me.name}, {who} at {DEMO_COMPANY} (a fictional company). Tap any item to go there.</p>
          <div className="col" style={{ gap: 4 }}>
            {items.map((t) => {
              const ok = done.includes(`${role}:${t.to}`);
              return (
                <Link key={t.to} to={t.to} className="mrow" onClick={() => setOpen(false)}>
                  <Icon name={ok ? "check" : t.icon} />
                  <span className="p" style={{ flex: 1, textDecoration: ok ? "line-through" : "none", color: ok ? "var(--muted)" : undefined }}>{t.text}</span>
                  <Icon name="next" size="s" />
                </Link>
              );
            })}
          </div>
          <div className="row" style={{ gap: 8 }}>
            <button className="btn sec" style={{ flex: 1 }} onClick={() => { setOpen(false); setTour(0); }}>Replay tour</button>
            <button className="btn" style={{ flex: 1 }} onClick={() => signOut()}><Icon name="swap" size="s" />Switch role</button>
          </div>
          <p className="hint" style={{ justifyContent: "center" }}>Demo data resets every night.</p>
        </Sheet>
      )}
    </>,
    document.body,
  );
}
