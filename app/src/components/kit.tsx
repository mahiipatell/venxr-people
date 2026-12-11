// The Venxr People component kit, built from Sahil's design canvas. Screens are assembled
// from these pieces, so the look lives in one place (this file and styles/design.css).
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { Link, NavLink, useLocation, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api, fileUrl } from "../lib/api";
import { useMe } from "../lib/auth";

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

// Icons: the exact 2px outline paths used in the design.
const PATHS: Record<string, ReactNode> = {
  bell: <><path d="M6 9a6 6 0 1 1 12 0c0 6 3 7 3 7H3s3-1 3-7" /><path d="M10 20a2 2 0 0 0 4 0" /></>,
  swap: <path d="M7 4 3 8l4 4M3 8h14M17 20l4-4-4-4M21 16H7" />,
  receipt: <><path d="M5 3h14v18l-3-2-2 2-2-2-2 2-2-2-3 2z" /><path d="M9 8h6M9 12h6M9 16h3" /></>,
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  grid: <><rect x="3" y="3" width="7" height="7" rx="2" /><rect x="14" y="3" width="7" height="7" rx="2" /><rect x="3" y="14" width="7" height="7" rx="2" /><rect x="14" y="14" width="7" height="7" rx="2" /></>,
  back: <path d="M15 18l-6-6 6-6" />,
  next: <path d="M9 18l6-6-6-6" />,
  down: <path d="M6 9l6 6 6-6" />,
  home: <path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" />,
  cal: <><rect x="3" y="5" width="18" height="16" rx="3" /><path d="M8 3v4M16 3v4M3 10h18" /></>,
  list: <><path d="M9 6h11M9 12h11M9 18h11" /><path d="M4 6h.01M4 12h.01M4 18h.01" /></>,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  user: <><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></>,
  inbox: <><path d="M3 13h5l2 3h4l2-3h5" /><path d="M5.5 5h13L21 13v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-6z" /></>,
  users: <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0" /><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6 6 0 0 1 3.5 6" /></>,
  check: <path d="M5 12.5l4.5 4.5L19 7" />,
  x: <path d="M6 6l12 12M18 6 6 18" />,
  trash: <><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12" /><path d="M9 7V4h6v3" /></>,
  pin: <><path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z" /><circle cx="12" cy="10" r="2.5" /></>,
  building: <><rect x="5" y="3" width="14" height="18" rx="1" /><path d="M9 7h.01M15 7h.01M9 11h.01M15 11h.01M9 15h.01M15 15h.01M10 21v-3h4v3" /></>,
  eyeoff: <><path d="M3 3l18 18" /><path d="M10.6 5.1A10 10 0 0 1 12 5c6 0 9.5 7 9.5 7a17 17 0 0 1-3 3.8M6.6 6.6A16.6 16.6 0 0 0 2.5 12S6 19 12 19a9.6 9.6 0 0 0 4.4-1" /></>,
  warn: <><path d="M10.3 4 2.6 17.5A2 2 0 0 0 4.3 20.5h15.4a2 2 0 0 0 1.7-3L13.7 4a2 2 0 0 0-3.4 0z" /><path d="M12 9.5v4M12 17h.01" /></>,
  info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></>,
  lock: <><rect x="4" y="10" width="16" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></>,
  camera: <><path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z" /><circle cx="12" cy="13" r="3.5" /></>,
  upload: <><path d="M12 15V4M7 9l5-5 5 5" /><path d="M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4" /></>,
  download: <><path d="M12 4v11M7 10l5 5 5-5" /><path d="M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4" /></>,
  logout: <><path d="M14 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4" /><path d="M10 8l-4 4 4 4M6 12h10" /></>,
  retry: <><path d="M20 12a8 8 0 1 1-2.3-5.7L20 8.5" /><path d="M20 3.5v5h-5" /></>,
  target: <><circle cx="12" cy="12" r="7" /><circle cx="12" cy="12" r="2.5" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3" /></>,
  wifi: <path d="M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0M12 19.5h.01" />,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5 19 19M5 19l1.5-1.5M17.5 6.5 19 5" /></>,
  heart: <path d="M12 20s-8-4.6-8-10.5A4.5 4.5 0 0 1 12 7a4.5 4.5 0 0 1 8 2.5C20 15.4 12 20 12 20z" />,
  star: <path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z" />,
  trophy: <><path d="M8 4h8v5a4 4 0 0 1-8 0z" /><path d="M8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8.5 20h7M10 17h4" /></>,
  rocket: <><path d="M12 15c-2-2-3-4.5-2.5-8.5C10.4 4.5 12 3 12 3s1.6 1.5 2.5 3.5c.5 4-.5 6.5-2.5 8.5z" /><path d="M9.6 11.5 6.5 14l1 3 2.6-1M14.4 11.5l3.1 2.5-1 3-2.6-1M12 18v3" /><circle cx="12" cy="8.5" r="1.2" /></>,
  bulb: <><path d="M9 18h6M10 21h4" /><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2V16h5v-.1c0-.8.4-1.5 1-2A6 6 0 0 0 12 3z" /></>,
  medal: <><circle cx="12" cy="15" r="5" /><path d="M9 3l3 6 3-6M7 3h3M14 3h3" /><path d="M12 13v4" /></>,
  sparkle: <><path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z" /><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" /></>,
  wallet: <><rect x="3" y="6" width="18" height="14" rx="3" /><path d="M3 10h18M16 15h2" /><path d="M6 6l9-3 1.5 3" /></>,
  rupee: <path d="M7 4h10M7 8h10M7 4c4 0 6 1.5 6 4s-2 4-6 4h-0.5L14 20" />,
  shield: <><path d="M12 3 5 6v5c0 4.5 3 8.5 7 10 4-1.5 7-5.5 7-10V6z" /><path d="M9 12l2 2 4-4" /></>,
  edit: <><path d="M4 20h4L19 9l-4-4L4 16z" /><path d="M13.5 6.5l4 4" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  search: <><circle cx="11" cy="11" r="7" /><path d="M20 20l-4-4" /></>,
  award: <><circle cx="12" cy="9" r="6" /><path d="M8.5 14 7 22l5-3 5 3-1.5-8" /></>,
  flag: <path d="M5 21V4M5 4h11l-2 4 2 4H5" />,
  sliders: <><path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1" /><circle cx="15" cy="6" r="2" /><circle cx="9" cy="12" r="2" /><circle cx="17" cy="18" r="2" /></>,
  map: <><path d="M9 4 3 6.5v13.5l6-2.5 6 2.5 6-2.5V4l-6 2.5z" /><path d="M9 4v13.5M15 6.5V20" /></>,
  file: <><path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z" /><path d="M14 3v5h5M9 13h6M9 17h6" /></>,
  mail: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3.5 6.5 12 13l8.5-6.5" /></>,
  undo: <><path d="M9 14 4 9l5-5" /><path d="M4 9h11a5 5 0 0 1 0 10h-3" /></>,
  briefcase: <><rect x="3" y="7" width="18" height="13" rx="2" /><path d="M16 20V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v15" /></>,
  moon: <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />,
  phone: <><rect x="7" y="2" width="10" height="20" rx="2" /><path d="M11 18h2" /></>,
  book: <><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5z" /><path d="M4 19.5V21h16" /></>,
};

export type IconName = keyof typeof PATHS;
export function Icon({ name, size, className }: { name: IconName; size?: "s" | "l"; className?: string }) {
  return (
    <svg className={cx("i", size, className)} viewBox="0 0 24 24" aria-hidden="true">
      {PATHS[name]}
    </svg>
  );
}

export function Spinner({ white }: { white?: boolean }) {
  return <span className={cx("spin", white && "w")} aria-hidden="true" />;
}

const AV_TINT = ["", "l2", "l3"];
export function initials(name: string) {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join("");
}
/** Initials avatar (or photo), tinted by name so a list isn't all one colour. */
export function Avatar({ name, photoUrl, size, tint: fixed }: { name: string; photoUrl?: string | null; size?: "sm" | "lg"; tint?: string }) {
  const tint = fixed ?? AV_TINT[[...name].reduce((a, c) => a + c.charCodeAt(0), 0) % 3];
  return (
    <span className={cx("av", tint, size)} aria-hidden="true">
      {photoUrl ? <img src={fileUrl(photoUrl)!} alt="" /> : initials(name)}
    </span>
  );
}

export function Status({ tone, children }: { tone: "ok" | "bad" | "wait" | "lil" | "nav" | "gry"; children: ReactNode }) {
  return <span className={cx("st", tone === "nav" ? "nv" : tone)}>{children}</span>;
}

const STATUS_TONE: Record<string, [string, "ok" | "bad" | "wait" | "gry"]> = {
  pending: ["Pending", "wait"],
  approved: ["Approved", "ok"],
  rejected: ["Rejected", "bad"],
  cancelled: ["Cancelled", "gry"],
};
export function RequestStatus({ status }: { status: string }) {
  const [label, tone] = STATUS_TONE[status] ?? [status, "gry"];
  return <Status tone={tone}>{label}</Status>;
}

export function Banner({
  tone,
  icon,
  children,
  role,
  center,
}: {
  tone: "warn" | "bad" | "ok" | "info";
  icon?: IconName;
  children: ReactNode;
  role?: "alert" | "status";
  center?: boolean;
}) {
  const fallback: Record<string, IconName> = { warn: "warn", bad: "warn", ok: "check", info: "info" };
  return (
    <div className={cx("ban", tone)} role={role} style={center ? { alignItems: "center" } : undefined}>
      <Icon name={icon ?? fallback[tone]} />
      <div className="col" style={{ gap: 8, flex: 1, minWidth: 0 }}>
        {children}
      </div>
    </div>
  );
}

/** The red message under a form or action. Shows an API error's message as written by the server. */
export function ErrorText({ error, center }: { error: unknown; center?: boolean }) {
  if (!error) return null;
  const msg = error instanceof Error ? error.message : String(error);
  return (
    <p className="errt" role="alert" style={center ? { justifyContent: "center" } : undefined}>
      <Icon name="warn" size="s" />
      {msg}
    </p>
  );
}

export function Field({ label, required, hint, error, children, htmlFor }: { label: ReactNode; required?: boolean; hint?: ReactNode; error?: ReactNode; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="f">
      <label className="fl" htmlFor={htmlFor}>
        {label}
        {required && <span className="req" aria-hidden="true">*</span>}
      </label>
      {children}
      {error ? (
        <p className="errt"><Icon name="warn" size="s" />{error}</p>
      ) : hint ? (
        <p className="hint">{hint}</p>
      ) : null}
    </div>
  );
}

export function Skeleton({ w = "100%", h = 16, round }: { w?: number | string; h?: number; round?: boolean }) {
  return <div className="sk" style={{ width: w, height: h, borderRadius: round ? 999 : undefined }} />;
}

// Top bar -------------------------------------------------------------------------

function useUnread() {
  return useQuery({
    queryKey: ["notifications"],
    queryFn: () => api<{ items: any[]; unread: number }>("/notifications"),
    refetchInterval: 30_000,
    staleTime: 15_000,
  });
}

export function Bell() {
  const unread = useUnread().data?.unread ?? 0;
  return (
    <Link to="/notifications" className="ib" style={{ color: "inherit" }} aria-label={unread ? `Notifications, ${unread} new` : "Notifications"}>
      <Icon name="bell" />
      {unread > 0 && <span className="dot">{unread > 9 ? "9+" : unread}</span>}
    </Link>
  );
}

export function TopBar({ title, sub, hi, lead, back, right, bell = !back }: { title: ReactNode; sub?: ReactNode; hi?: ReactNode; lead?: ReactNode; back?: boolean | string | (() => void); right?: ReactNode; bell?: boolean }) {
  const navigate = useNavigate();
  return (
    <header className="top">
      {back && (
        <button className="ib edge" aria-label="Back" onClick={() => (typeof back === "function" ? back() : typeof back === "string" ? navigate(back) : (window.history.state?.idx ?? 0) > 0 ? navigate(-1) : navigate("/"))}>
          <Icon name="back" />
        </button>
      )}
      {lead}
      <div style={{ flex: 1, minWidth: 0 }}>
        {hi && <p className="hi">{hi}</p>}
        <h1>{title}</h1>
        {sub && <p className="sub">{sub}</p>}
      </div>
      {right}
      {bell && !right && <Bell />}
    </header>
  );
}

// Bottom navigation (design: E15/M05): employees get Requests, Attendance and Company; managers
// and HR get Approvals, Team and Company.
// Pages that belong to a tab (design: a colleague's profile keeps Company lit, My goals keeps Profile lit).
const SECTION: Record<string, string[]> = {
  "/": ["/notifications"],
  "/company": ["/people", "/org", "/badges", "/policies"],
  "/profile": ["/goals", "/expenses"],
  "/team": ["/reviews"],
};

export function BottomNav() {
  const me = useMe();
  const { pathname } = useLocation();
  const approvals = useQuery({
    queryKey: ["approvals"],
    queryFn: () => api<{ items: any[] }>("/approvals"),
    enabled: me.isManager || me.isHR,
    refetchInterval: 60_000,
    staleTime: 20_000,
  });
  const lead = me.isManager || me.isHR;
  const claims = useQuery({ queryKey: ["expenses", "inbox"], queryFn: () => api<{ claims: any[] }>("/expenses/inbox"), enabled: lead || me.isFinance, refetchInterval: 60_000, staleTime: 20_000 });
  const noms = useQuery({ queryKey: ["nominations"], queryFn: () => api<{ items: any[] }>("/badges/nominations"), enabled: lead, refetchInterval: 120_000, staleTime: 30_000 });
  const waiting = (approvals.data?.items.length ?? 0) + (claims.data?.claims.length ?? 0) + (noms.data?.items.length ?? 0);
  const items: { to: string; label: string; icon: IconName; badge?: number; end?: boolean }[] =
    me.isManager || me.isHR
      ? [
          { to: "/", label: "Home", icon: "home", end: true },
          { to: "/approvals", label: "Approvals", icon: "inbox", badge: waiting },
          { to: "/team", label: "Team", icon: "users" },
          { to: "/company", label: "Company", icon: "grid" },
          { to: "/profile", label: "Profile", icon: "user" },
        ]
      : [
          { to: "/", label: "Home", icon: "home", end: true },
          { to: "/requests", label: "Requests", icon: "list" },
          { to: "/attendance", label: "Attendance", icon: "clock" },
          { to: "/company", label: "Company", icon: "grid" },
          { to: "/profile", label: "Profile", icon: "user" },
        ];
  return (
    <nav className="nav" aria-label="Main">
      {items.map((it) => (
        <NavLink key={it.to} to={it.to} end={it.end} className={({ isActive }) => (isActive || (SECTION[it.to] ?? []).some((pre) => pathname === pre || pathname.startsWith(`${pre}/`)) ? "on" : "")}>
          <span className="pl"><Icon name={it.icon} /></span>
          {it.label}
          {it.badge ? <span className="dot" aria-label={`${it.badge} waiting`}>{it.badge}</span> : null}
        </NavLink>
      ))}
    </nav>
  );
}

// Bottom sheet ----------------------------------------------------------------------

export function Sheet({ title, onClose, children, label }: { title: ReactNode; onClose: () => void; children: ReactNode; label?: string }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <>
      <div className="scrim" onClick={onClose} />
      <div className="sheet" role="dialog" aria-modal="true" aria-label={label ?? (typeof title === "string" ? title : undefined)}>
        <div className="grab" />
        <div className="r8 sp">
          <h2 className="t2">{title}</h2>
          <button className="ib" aria-label="Close" onClick={onClose}><Icon name="x" /></button>
        </div>
        {children}
      </div>
    </>
  );
}

// Toasts (one at a time, like the design), optionally with Undo -----------------------

interface ToastMsg { id: number; text: ReactNode; tone?: "ok" | "info"; undo?: () => void; wide?: boolean }
const ToastContext = createContext<(t: Omit<ToastMsg, "id"> & { ms?: number }) => void>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [msg, setMsg] = useState<ToastMsg | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const show = useCallback((t: Omit<ToastMsg, "id"> & { ms?: number }) => {
    window.clearTimeout(timer.current);
    setMsg({ ...t, id: Date.now() });
    timer.current = window.setTimeout(() => setMsg(null), t.ms ?? (t.undo ? 5000 : 3200));
  }, []);
  return (
    <ToastContext.Provider value={show}>
      {children}
      {msg && (
        <div className={cx("toast", msg.wide && "wide")} role="status" key={msg.id}>
          {msg.tone === "info" ? <Icon name="info" /> : <span className="g"><Icon name="check" /></span>}
          <span style={{ flex: 1 }}>{msg.text}</span>
          {msg.undo && (
            <button
              className="u"
              onClick={() => {
                msg.undo!();
                setMsg(null);
              }}
            >
              <Icon name="undo" size="s" /> Undo
            </button>
          )}
        </div>
      )}
    </ToastContext.Provider>
  );
}
export const useToast = () => useContext(ToastContext);

// Month calendar ------------------------------------------------------------------------

export const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** Monday-first grid for a month ("2026-12"). `cell` renders each date (YYYY-MM-DD). */
export function MonthGrid({
  month,
  onMonth,
  cell,
  footer,
  minMonth,
  maxMonth,
}: {
  month: string;
  onMonth: (m: string) => void;
  cell: (date: string, day: number) => ReactNode;
  footer?: ReactNode;
  minMonth?: string;
  maxMonth?: string;
}) {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const first = new Date(Date.UTC(y, m - 1, 1));
  const lead = (first.getUTCDay() + 6) % 7;
  const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const shift = (d: number) => {
    const t = new Date(Date.UTC(y, m - 1 + d, 1));
    return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, "0")}`;
  };
  return (
    <div className="col" style={{ gap: 8 }}>
      <div className="r8 sp">
        <p className="t2" style={{ fontSize: 16 }}>{MONTHS[m - 1]} {y}</p>
        <div className="r8">
          <button className="ib" style={{ width: 40, height: 40 }} aria-label="Previous month" disabled={!!minMonth && month <= minMonth} onClick={() => onMonth(shift(-1))}>
            <Icon name="back" />
          </button>
          <button className="ib" style={{ width: 40, height: 40 }} aria-label="Next month" disabled={!!maxMonth && month >= maxMonth} onClick={() => onMonth(shift(1))}>
            <Icon name="next" />
          </button>
        </div>
      </div>
      <div className="cal">
        {["M", "T", "W", "T", "F", "S", "S"].map((d, i) => (
          <div key={i} className="dh" aria-hidden="true">{d}</div>
        ))}
        {Array.from({ length: lead }, (_, i) => <div key={`b${i}`} />)}
        {Array.from({ length: count }, (_, i) => {
          const date = `${month}-${String(i + 1).padStart(2, "0")}`;
          return <div key={date} style={{ display: "contents" }}>{cell(date, i + 1)}</div>;
        })}
      </div>
      {footer}
    </div>
  );
}

/** Centered empty or error state, as in the design. */
export function EmptyState({ icon, tone, title, body, children }: { icon: IconName; tone?: "ok" | "bad"; title: string; body?: ReactNode; children?: ReactNode }) {
  return (
    <div className="center" style={{ flex: 1, justifyContent: "center", padding: "24px 16px" }}>
      <span className={cx("ico xl", tone)}><Icon name={icon} size="l" /></span>
      <h2 className="t2">{title}</h2>
      {body && <p className="p muted">{body}</p>}
      {children}
    </div>
  );
}

export function ErrorState({ title, onRetry }: { title: string; onRetry: () => void }) {
  return (
    <EmptyState icon="warn" tone="bad" title={title} body="Check your internet connection and try again. Nothing you sent is lost.">
      <button className="btn" style={{ width: "auto" }} onClick={onRetry}><Icon name="retry" />Try again</button>
    </EmptyState>
  );
}

/**
 * Two ways to add a receipt or certificate: open the camera now, or pick a saved photo or PDF.
 * Phones only offer the camera when the input asks for it (capture), and asking for PDFs too
 * hides the camera on Android, so each gets its own button.
 */
export function PhotoOrFile({ file, onFile, pdf = true }: { file: File | null; onFile: (f: File | null) => void; pdf?: boolean }) {
  const pick = (e: ChangeEvent<HTMLInputElement>) => {
    onFile(e.target.files?.[0] ?? null);
    e.target.value = "";
  };
  return (
    <div className="col" style={{ gap: 8 }}>
      <div className="row" style={{ gap: 8 }}>
        <label className="in pick">
          <input type="file" accept="image/*" capture="environment" className="sr" onChange={pick} />
          <Icon name="camera" size="s" /><span className="b">Take photo</span>
        </label>
        <label className="in pick">
          <input type="file" accept={pdf ? "image/*,application/pdf" : "image/*"} className="sr" onChange={pick} />
          <Icon name="upload" size="s" /><span className="b">{pdf ? "Choose file" : "Choose photo"}</span>
        </label>
      </div>
      {file && (
        <p className="s r8" style={{ minWidth: 0 }}>
          <Icon name="file" size="s" />
          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1, minWidth: 0 }}>{file.name || "Photo"}</span>
          <button type="button" className="lnk" onClick={() => onFile(null)}>Remove</button>
        </p>
      )}
    </div>
  );
}
