// HR admin home: today at a glance, what needs HR, and shortcuts grouped by job.
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../lib/api";
import { useMe } from "../../lib/auth";
import { Icon, Skeleton, type IconName } from "../../components/kit";
import { Head, useHrSummary } from "./Admin";

const GROUPS: { title: string; items: { to: string; icon: IconName; label: string; sub: string }[] }[] = [
  { title: "People", items: [
    { to: "/admin/employees", icon: "users", label: "Employees", sub: "Add one, import a CSV, edit anyone" },
    { to: "/admin/onboarding", icon: "user", label: "Onboarding", sub: "Who hasn't finished setting up" },
    { to: "/admin/offboarding", icon: "flag", label: "Offboarding", sub: "Leavers and their clearance" },
  ] },
  { title: "Time and attendance", items: [
    { to: "/admin/attendance", icon: "pin", label: "Attendance", sub: "Today, and each person's time log" },
    { to: "/admin/corrections", icon: "clock", label: "Missed check-outs", sub: "Fix forgotten check-outs" },
    { to: "/admin/locations", icon: "map", label: "Locations", sub: "Office boundaries on the map" },
  ] },
  { title: "Requests", items: [
    { to: "/admin/approvals", icon: "inbox", label: "Approvals", sub: "Stuck and HR-queue requests" },
    { to: "/admin/expenses", icon: "wallet", label: "Expenses", sub: "Claims to check and pay" },
  ] },
  { title: "Rules and growth", items: [
    { to: "/admin/leave", icon: "cal", label: "Leave policy", sub: "Leave types, rules, holidays" },
    { to: "/admin/policies", icon: "book", label: "Policies", sub: "Publish and track reads" },
    { to: "/admin/appraisals", icon: "target", label: "Appraisals", sub: "Review cycles" },
    { to: "/admin/badges", icon: "star", label: "Badges", sub: "Recognition" },
  ] },
];

export default function Overview() {
  const me = useMe();
  const summary = useHrSummary().data;
  const today = useQuery({ queryKey: ["team-today-all"], queryFn: () => api<{ people: { group: string }[] }>("/team/today?all=1"), refetchInterval: 60_000 });
  const appr = useQuery({ queryKey: ["hr-approvals", "needs"], queryFn: () => api<{ counts: Record<string, number> }>("/hr/approvals?tab=needs") });
  const people = today.data?.people ?? [];
  const n = (g: string) => people.filter((p) => p.group === g).length;
  const tiles: { label: string; value?: number; to: string; tone: string }[] = [
    { label: "In office", value: n("in_office"), to: "/admin/attendance", tone: "ok" },
    { label: "WFH / on duty", value: n("wfh") + n("on_duty"), to: "/admin/attendance", tone: "nv" },
    { label: "On leave", value: n("on_leave"), to: "/admin/attendance", tone: "lil" },
    { label: "Not in yet", value: n("not_in"), to: "/admin/attendance", tone: "wait" },
  ];
  const todo: { label: string; value?: number; to: string }[] = [
    { label: "Approvals needing HR", value: (appr.data?.counts?.needs ?? 0) + (appr.data?.counts?.stuck ?? 0), to: "/admin/approvals" },
    { label: "Missed check-outs to fix", value: summary?.pendingCorrections, to: "/admin/corrections" },
    { label: "Not finished onboarding", value: summary?.onboardingOpen, to: "/admin/onboarding" },
    { label: "Leaving soon", value: summary?.offboarding, to: "/admin/offboarding" },
  ];
  return (
    <>
      <Head title={`Good ${new Date().getHours() < 12 ? "morning" : new Date().getHours() < 17 ? "afternoon" : "evening"}, ${me.name.split(" ")[0]}`} sub={`${summary?.active ?? "…"} active employees · today at a glance`} />
      <section className="ov-grid" aria-label="Today">
        {today.isPending ? [0, 1, 2, 3].map((i) => <Skeleton key={i} h={96} />) : tiles.map((t) => (
          <Link key={t.label} to={t.to} className="card ov-tile">
            <span className={`st ${t.tone}`} style={{ alignSelf: "flex-start" }}>{t.label}</span>
            <span className="t1">{t.value ?? 0}</span>
          </Link>
        ))}
      </section>
      <section className="card" style={{ gap: 0, marginTop: 16 }} aria-labelledby="todo">
        <h2 className="t3" id="todo" style={{ fontWeight: 700, marginBottom: 8 }}>Needs you</h2>
        {todo.map((t) => (
          <Link key={t.label} to={t.to} className="mrow" style={{ minHeight: 48 }}>
            <span className="p" style={{ flex: 1 }}>{t.label}</span>
            <span className={`st ${t.value ? "wait" : "ok"}`}>{t.value ? t.value : "All clear"}</span>
            <Icon name="next" size="s" />
          </Link>
        ))}
      </section>
      {GROUPS.map((g) => (
        <section key={g.title} style={{ marginTop: 24 }} aria-label={g.title}>
          <h2 className="fl" style={{ marginBottom: 8 }}>{g.title}</h2>
          <div className="ov-links">
            {g.items.map((i) => (
              <Link key={i.to} to={i.to} className="li" style={{ padding: 16 }}>
                <span className="sq"><Icon name={i.icon} /></span>
                <span className="col" style={{ gap: 0, flex: 1, minWidth: 0 }}><span className="p b" style={{ color: "var(--navy)" }}>{i.label}</span><span className="s">{i.sub}</span></span>
                <Icon name="next" size="s" />
              </Link>
            ))}
          </div>
        </section>
      ))}
    </>
  );
}
