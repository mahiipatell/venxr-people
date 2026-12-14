import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import LiveTracker from "./components/LiveTracker";
import DemoGuide from "./components/DemoGuide";
import { Navigate, Outlet, Route, Routes } from "react-router-dom";
import { useAuth } from "./lib/auth";
import { BottomNav } from "./components/kit";
import { LogoMark } from "./components/Logo";
import Login from "./pages/Login";
import Home from "./pages/Home";

// Everything but Login and Home loads only when first opened, so the app starts fast.
const Onboarding = lazy(() => import("./pages/Onboarding"));
const ApplyLeave = lazy(() => import("./pages/Leave"));
const RequestWfh = lazy(() => import("./pages/Wfh"));
const MissedCheckout = lazy(() => import("./pages/Missed"));
const MyRequests = lazy(() => import("./pages/Requests"));
const MyAttendance = lazy(() => import("./pages/Attendance"));
const MyProfile = lazy(() => import("./pages/Profile"));
const Person = lazy(() => import("./pages/Profile").then((m) => ({ default: m.Person })));
const OrgChart = lazy(() => import("./pages/Org"));
const Badges = lazy(() => import("./pages/Badges"));
const Expenses = lazy(() => import("./pages/Expenses"));
const Company = lazy(() => import("./pages/Company"));
const HowToStart = lazy(() => import("./pages/Company").then((m) => ({ default: m.HowToStart })));
const MyGoals = lazy(() => import("./pages/Goals").then((m) => ({ default: m.MyGoals })));
const PersonGoals = lazy(() => import("./pages/Goals").then((m) => ({ default: m.PersonGoals })));
const TeamReviews = lazy(() => import("./pages/Goals").then((m) => ({ default: m.TeamReviews })));
const ReviewDetail = lazy(() => import("./pages/Goals").then((m) => ({ default: m.ReviewDetail })));
const Notifications = lazy(() => import("./pages/Info").then((m) => ({ default: m.Notifications })));
const PolicyDetail = lazy(() => import("./pages/Info").then((m) => ({ default: m.PolicyDetail })));
const Approvals = lazy(() => import("./pages/Approvals"));
const Team = lazy(() => import("./pages/Team"));
const Admin = lazy(() => import("./pages/admin/Admin"));

/** Loading screen. If the server is waking up (free hosting sleeps when idle), say so after 3 s. */
function Splash() {
  const [secs, setSecs] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setSecs((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);
  return (
    <div className="center" style={{ minHeight: "100dvh", justifyContent: "center", background: "var(--navy)", gap: 24 }} aria-label="Loading">
      <LogoMark size={64} light />
      {secs >= 3 && (
        <div className="col" style={{ gap: 8, alignItems: "center", textAlign: "center", padding: "0 24px" }} role="status">
          <p className="t3" style={{ color: "#fff" }}>Waking up the server…</p>
          <p className="s" style={{ color: "#83C2F8", maxWidth: 320 }}>
            It sleeps when no one has used it for a while. This takes up to a minute, then it's fast. ({secs}s)
          </p>
          <div className="bar" style={{ width: 200, height: 6, background: "rgba(255,255,255,.15)" }} aria-hidden="true">
            <span style={{ width: `${Math.min(100, (secs / 50) * 100)}%`, background: "#83C2F8", transition: "width 1s linear" }} />
          </div>
        </div>
      )}
    </div>
  );
}

function Lazy({ children }: { children: ReactNode }) {
  return <Suspense fallback={<div className="ph" />}>{children}</Suspense>;
}

/** Phone-width column with the bottom navigation. */
function WithNav() {
  return (
    <div className="ph">
      <Lazy><Outlet /></Lazy>
      <BottomNav />
    </div>
  );
}

/** Phone-width column for full-screen forms (back arrow, no navigation). */
function Plain() {
  return (
    <div className="ph">
      <Lazy><Outlet /></Lazy>
    </div>
  );
}

export default function App() {
  const { status, me } = useAuth();
  if (status === "loading") return <Splash />;
  if (status === "signed_out" || !me) return <Login />;
  const lead = me.isManager || me.isHR;
  // Finance people who aren't managers still tick money checks and mark expenses paid in Approvals.
  const canApprove = lead || me.isFinance;

  // Profile setup comes first, and can't be skipped: until it's complete, every link leads there.
  if (me.onboardingStatus !== "complete") {
    return (
      <Routes>
        <Route path="onboarding" element={<Lazy><Onboarding /></Lazy>} />
        <Route path="*" element={<Navigate to="/onboarding" replace />} />
      </Routes>
    );
  }

  return (
    <>
    <LiveTracker />
    <DemoGuide />
    <Routes>
      <Route element={<WithNav />}>
        <Route index element={<Home />} />
        <Route path="requests" element={<MyRequests />} />
        <Route path="profile" element={<MyProfile />} />
        <Route path="attendance" element={<MyAttendance />} />
        {canApprove && <Route path="approvals" element={<Approvals />} />}
        {lead && <Route path="team/:tab?" element={<Team />} />}
        <Route path="company/:tab?" element={<Company />} />
        <Route path="notifications" element={<Notifications />} />
        <Route path="people/:id" element={<Person />} />
        <Route path="goals" element={<MyGoals />} />
        <Route path="goals/:userId" element={<PersonGoals />} />
      </Route>
      <Route element={<Plain />}>
        <Route path="leave" element={<ApplyLeave />} />
        <Route path="reviews/:id" element={<ReviewDetail />} />
        {lead && <Route path="team/reviews" element={<TeamReviews />} />}
        <Route path="how-to-start" element={<HowToStart />} />
        <Route path="wfh" element={<RequestWfh />} />
        <Route path="missed/:id" element={<MissedCheckout />} />
        <Route path="people" element={<Navigate to="/company" replace />} />
        <Route path="org" element={<OrgChart />} />
        <Route path="badges" element={<Badges />} />
        <Route path="expenses" element={<Expenses />} />
        <Route path="policies" element={<Navigate to="/company/policies" replace />} />
        <Route path="policies/:slug" element={<PolicyDetail />} />
        <Route path="policies/:slug/v/:version" element={<PolicyDetail />} />
      </Route>
      <Route path="onboarding" element={<Lazy><Onboarding /></Lazy>} />
      {me.isHR && <Route path="admin/*" element={<Lazy><Admin /></Lazy>} />}
      {/* Old links from notifications */}
      <Route path="team/approvals" element={<Navigate to="/approvals" replace />} />
      <Route path="more" element={<Navigate to="/profile" replace />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </>
  );
}
