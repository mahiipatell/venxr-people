// HR admin (design: H01–H08): a desktop layout with a navy sidebar. On phones the sidebar
// becomes a top bar with scrolling links, so HR can still act from anywhere.
import type { ReactNode } from "react";
import Overview from "./Overview";
import { Fragment } from "react";
import { Link, NavLink, Navigate, Route, Routes } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../lib/api";
import { useMe } from "../../lib/auth";
import { Avatar, Icon, type IconName } from "../../components/kit";
import { LogoMark } from "../../components/Logo";
import { useForceLight } from "../../lib/theme";
import { AddEmployee, EmployeeDetail, Employees, ImportCsv } from "./Employees";
import { Corrections, LeavePolicy, OffboardingDetail, OffboardingList, OnboardingTracker } from "./Hr";
import { PolicyAdmin } from "./Policies";
import { BadgeAdmin } from "./BadgeAdmin";
import { AllClaims } from "../Expenses";
import { Locations } from "./Locations";
import { AttendanceAdmin } from "./AttendanceAdmin";
import AttendanceLog from "./AttendanceLog";
import { AdminApprovals } from "./AdminApprovals";
import { AdminAppraisals } from "./AdminAppraisals";

export function useHrSummary() {
  return useQuery({
    queryKey: ["hr-summary"],
    queryFn: () => api<{ pendingCorrections: number; noManager: number; active: number; offboarding: number; offboarded: number; onboardingOpen: number; lastAdded: string | null }>("/hr/summary"),
    refetchInterval: 60_000,
  });
}

export default function Admin() {
  useForceLight();
  const me = useMe();
  const summary = useHrSummary().data;
  // Grouped by job, so things are easy to find (group starts a new heading in the sidebar).
  const links: { to: string; label: string; icon: IconName; n?: number; group?: string }[] = [
    { to: "/admin/overview", label: "Overview", icon: "grid" },
    { to: "/admin/employees", label: "Employees", icon: "users", group: "People" },
    { to: "/admin/onboarding", label: "Onboarding", icon: "user", n: summary?.onboardingOpen },
    { to: "/admin/offboarding", label: "Offboarding", icon: "flag", n: summary?.offboarding },
    { to: "/admin/attendance", label: "Attendance", icon: "pin", group: "Time" },
    { to: "/admin/corrections", label: "Missed check-outs", icon: "clock", n: summary?.pendingCorrections },
    { to: "/admin/locations", label: "Locations", icon: "map" },
    { to: "/admin/approvals", label: "Approvals", icon: "inbox", group: "Requests" },
    { to: "/admin/expenses", label: "Expenses", icon: "wallet" },
    { to: "/admin/leave", label: "Leave policy", icon: "cal", group: "Rules and growth" },
    { to: "/admin/policies", label: "Policies", icon: "book" },
    { to: "/admin/appraisals", label: "Appraisals", icon: "target" },
    { to: "/admin/badges", label: "Badges", icon: "star" },
  ];
  const badge = (n?: number) => (n ? <span className="st lil" style={{ marginLeft: "auto" }}>{n}</span> : null);
  return (
    <div className="app">
      <aside className="side" aria-label="HR admin">
        <Link to="/admin/overview" className="brand"><LogoMark size={32} light />Venxr <span>People</span></Link>
        {links.map((l) => (
          <Fragment key={l.to}>
            {l.group && <p className="grp">{l.group}</p>}
            <NavLink to={l.to} className={({ isActive }) => (isActive ? "on" : "")}>
              <Icon name={l.icon} />{l.label}{badge(l.n)}
            </NavLink>
          </Fragment>
        ))}
        <Link to="/" style={{ marginTop: 16 }}><Icon name="back" />Back to app</Link>
        <div className="who">
          <Avatar name={me.name} photoUrl={me.photoUrl} size="sm" />
          <div>
            <div style={{ fontWeight: 700 }}>{me.name}</div>
            <div style={{ color: "var(--sky)" }}>{me.isSuperadmin ? "Super-admin" : "HR admin"}</div>
          </div>
        </div>
      </aside>
      <header className="mtop">
        <div className="mhead">
          <Link to="/" className="ib edge" aria-label="Back to app"><Icon name="back" /></Link>
          <div style={{ flex: 1, minWidth: 0 }}>
            <h1>HR admin</h1>
            <p className="sub">{me.isSuperadmin ? "Super-admin" : "HR"} · {me.name}</p>
          </div>
        </div>
        <nav className="links" aria-label="HR admin">
          {links.map((l) => (
            <NavLink key={l.to} to={l.to} className={({ isActive }) => (isActive ? "on" : "")}>{l.label}{l.n ? ` · ${l.n}` : ""}</NavLink>
          ))}
        </nav>
      </header>
      <main className="main">
        <Routes>
          <Route index element={<Navigate to="/admin/overview" replace />} />
          <Route path="overview" element={<Overview />} />
          <Route path="employees" element={<Employees />} />
          <Route path="employees/new" element={<AddEmployee />} />
          <Route path="employees/import" element={<ImportCsv />} />
          <Route path="employees/:id" element={<EmployeeDetail />} />
          <Route path="onboarding" element={<OnboardingTracker />} />
          <Route path="corrections" element={<Corrections />} />
          <Route path="offboarding" element={<OffboardingList />} />
          <Route path="offboarding/:id" element={<OffboardingDetail />} />
          <Route path="leave" element={<LeavePolicy />} />
          <Route path="policies" element={<PolicyAdmin />} />
          <Route path="expenses" element={<><Head title="Expenses" sub="Every claim by month and status. Approved claims are waiting for Finance to pay." /><AllClaims /></>} />
          <Route path="badges" element={<BadgeAdmin />} />
          <Route path="attendance" element={<AttendanceAdmin />} />
          <Route path="attendance/:userId" element={<AttendanceLog />} />
          <Route path="approvals" element={<AdminApprovals />} />
          <Route path="appraisals" element={<AdminAppraisals />} />
          <Route path="locations" element={<Locations />} />
          <Route path="*" element={<Navigate to="/admin/overview" replace />} />
        </Routes>
      </main>
    </div>
  );
}

export function Head({ crumb, title, sub, actions }: { crumb?: ReactNode; title: string; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <>
      {crumb && <p className="crumb">{crumb}</p>}
      <div className="head">
        <div className="col" style={{ gap: 4 }}>
          <h1 className="t1">{title}</h1>
          {sub && <p className="s" style={{ fontSize: 14, lineHeight: "24px" }}>{sub}</p>}
        </div>
        {actions && <div className="r8 wrap">{actions}</div>}
      </div>
    </>
  );
}
