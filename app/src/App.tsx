import { lazy, Suspense, type ReactNode } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { useAuth } from "./lib/auth";
import { Layout } from "./components/Layout";
import { Logo } from "./components/Logo";
import Login from "./pages/Login";
import Home from "./pages/Home";

// Everything but Login and Home loads only when first opened, so the app starts fast.
const Onboarding = lazy(() => import("./pages/Onboarding"));
const Requests = lazy(() => import("./pages/Requests"));
const Team = lazy(() => import("./pages/Team"));
const People = lazy(() => import("./pages/People").then((m) => ({ default: m.People })));
const Profile = lazy(() => import("./pages/People").then((m) => ({ default: m.Profile })));
const More = lazy(() => import("./pages/More").then((m) => ({ default: m.More })));
const Policies = lazy(() => import("./pages/More").then((m) => ({ default: m.Policies })));
const PolicyDetail = lazy(() => import("./pages/More").then((m) => ({ default: m.PolicyDetail })));
const Notifications = lazy(() => import("./pages/More").then((m) => ({ default: m.Notifications })));
const Employees = lazy(() => import("./pages/admin/Employees").then((m) => ({ default: m.Employees })));
const EmployeeDetail = lazy(() => import("./pages/admin/Employees").then((m) => ({ default: m.EmployeeDetail })));
const Corrections = lazy(() => import("./pages/admin/Settings").then((m) => ({ default: m.Corrections })));
const LeaveSettings = lazy(() => import("./pages/admin/Settings").then((m) => ({ default: m.LeaveSettings })));
const Locations = lazy(() => import("./pages/admin/Settings").then((m) => ({ default: m.Locations })));

function Splash() {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-navy">
      <div className="animate-pulse">
        <Logo light size={48} />
      </div>
    </div>
  );
}

function Lazy({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<div className="mx-auto min-h-dvh max-w-md bg-arctic" />}>{children}</Suspense>
  );
}

export default function App() {
  const { status, me } = useAuth();
  if (status === "loading") return <Splash />;
  if (status === "signed_out" || !me) return <Login />;

  return (
    <Lazy>
      <Routes>
        <Route path="/onboarding" element={<Onboarding />} />
        <Route element={<Layout />}>
          <Route index element={me.onboardingStatus === "invited" ? <Navigate to="/onboarding" replace /> : <Home />} />
          <Route path="requests" element={<Requests />} />
          {(me.isManager || me.isHR) && <Route path="team/:tab?" element={<Team />} />}
          <Route path="people" element={<People />} />
          <Route path="people/:id" element={<Profile />} />
          <Route path="more" element={<More />} />
          <Route path="policies" element={<Policies />} />
          <Route path="policies/:slug" element={<PolicyDetail />} />
          <Route path="notifications" element={<Notifications />} />
          {me.isHR && (
            <>
              <Route path="admin/employees" element={<Employees />} />
              <Route path="admin/employees/:id" element={<EmployeeDetail />} />
              <Route path="admin/corrections" element={<Corrections />} />
              <Route path="admin/leave" element={<LeaveSettings />} />
            </>
          )}
          {me.isSuperadmin && <Route path="admin/locations" element={<Locations />} />}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </Lazy>
  );
}
