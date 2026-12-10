import type { ReactNode } from "react";
import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Bell, CalendarDays, ChevronLeft, House, Menu, UsersRound, Contact } from "lucide-react";
import { api } from "../lib/api";
import { useMe } from "../lib/auth";
import { cx } from "./ui";

/** Shared polling so the bell and the Team badge stay current (every 30 s while open). */
export function useNotifications() {
  return useQuery({
    queryKey: ["notifications"],
    queryFn: () => api<{ items: any[]; unread: number }>("/notifications"),
    refetchInterval: 30_000,
  });
}

export function useApprovals(enabled: boolean) {
  return useQuery({
    queryKey: ["approvals"],
    queryFn: () => api<{ items: any[] }>("/approvals"),
    refetchInterval: 30_000,
    enabled,
  });
}

export function Page({ title, back, children, actions }: { title: string; back?: boolean; children: ReactNode; actions?: ReactNode }) {
  const navigate = useNavigate();
  const notes = useNotifications();
  return (
    <div className="mx-auto min-h-dvh max-w-md pb-28">
      <header className="safe-top sticky top-0 z-30 bg-navy text-white">
        <div className="flex h-14 items-center gap-2 px-4">
          {back && (
            <button onClick={() => navigate(-1)} className="-ml-2 rounded-full p-2 active:bg-white/10" aria-label="Back">
              <ChevronLeft size={24} strokeWidth={2} />
            </button>
          )}
          <h1 className="flex-1 truncate font-heading text-lg font-bold">{title}</h1>
          {actions}
          <NavLink to="/notifications" className="relative rounded-full p-2 active:bg-white/10" aria-label={`Notifications${notes.data?.unread ? `, ${notes.data.unread} unread` : ""}`}>
            <Bell size={22} strokeWidth={2} />
            {Boolean(notes.data?.unread) && (
              <span className="absolute right-1 top-1 min-w-[18px] rounded-full bg-sky px-1 text-center text-[11px] font-bold leading-[18px] text-navy">
                {notes.data!.unread > 9 ? "9+" : notes.data!.unread}
              </span>
            )}
          </NavLink>
        </div>
      </header>
      <main className="px-4 pt-4">{children}</main>
    </div>
  );
}

export function Layout() {
  const me = useMe();
  const canTeam = me.isManager || me.isHR;
  const approvals = useApprovals(canTeam);
  const pending = approvals.data?.items.length ?? 0;
  const tabs = [
    { to: "/", label: "Home", icon: House, end: true },
    { to: "/requests", label: "Requests", icon: CalendarDays },
    ...(canTeam ? [{ to: "/team", label: "Team", icon: UsersRound, badge: pending }] : []),
    { to: "/people", label: "People", icon: Contact },
    { to: "/more", label: "More", icon: Menu },
  ];
  return (
    <>
      <Outlet />
      <nav className="safe-bottom fixed inset-x-0 bottom-0 z-40 border-t border-lavender bg-white" aria-label="Main">
        <div className="mx-auto flex max-w-md">
          {tabs.map((t) => (
            <NavLink
              key={t.to}
              to={t.to}
              end={t.end}
              className={({ isActive }) =>
                cx("relative flex flex-1 flex-col items-center gap-0.5 pt-2 text-[11px]", isActive ? "font-bold text-navy" : "text-muted")
              }
            >
              {({ isActive }) => (
                <>
                  <span className={cx("rounded-full px-4 py-1", isActive && "bg-lavender")}>
                    <t.icon size={22} strokeWidth={2} />
                  </span>
                  {t.label}
                  {"badge" in t && Boolean(t.badge) && (
                    <span className="absolute right-[22%] top-1 min-w-[18px] rounded-full bg-amber px-1 text-center text-[11px] font-bold leading-[18px] text-navy">
                      {t.badge}
                    </span>
                  )}
                </>
              )}
            </NavLink>
          ))}
        </div>
      </nav>
    </>
  );
}
