// Side menu (design: E15): opened from the menu button on Home. Profile, shortcuts, settings,
// help, "Report a problem" and Log out (confirmed first).
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useLocation } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { useAuth, useMe } from "../lib/auth";
import { useThemePref, type ThemePref } from "../lib/theme";
import { Avatar, Field, Icon, Sheet, Spinner, cx, useToast, type IconName } from "./kit";

const THEME_LABEL: Record<ThemePref, string> = { system: "Match phone", light: "Light", dark: "Dark" };

export function MenuButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="ib edge" aria-label="Open menu" aria-haspopup="dialog" onClick={() => setOpen(true)}><Icon name="menu" /></button>
      {/* Rendered at the page root: the header is its own layer and would sit under the bottom bar. */}
      {open && createPortal(<SideMenu onClose={() => setOpen(false)} />, document.body)}
    </>
  );
}

function Row({ to, icon, label, right, onClick, danger }: { to?: string; icon: IconName; label: string; right?: React.ReactNode; onClick?: () => void; danger?: boolean }) {
  const inner = (
    <>
      <Icon name={icon} />
      <span className="p" style={{ flex: 1, color: danger ? "var(--coral-ink)" : "inherit", fontWeight: 500 }}>{label}</span>
      {right}
    </>
  );
  const cls = cx("mrow", danger && "danger");
  return to ? <Link to={to} className={cls}>{inner}</Link> : <button className={cls} onClick={onClick}>{inner}</button>;
}

function SideMenu({ onClose }: { onClose: () => void }) {
  const me = useMe();
  const { signOut } = useAuth();
  const [theme, setTheme] = useThemePref();
  const [confirmOut, setConfirmOut] = useState(false);
  const [reporting, setReporting] = useState(false);
  const loc = useLocation();
  const policies = useQuery({ queryKey: ["policies"], queryFn: () => api<{ policies: any[] }>("/policies") });
  const unread = (policies.data?.policies ?? []).filter((p) => !p.acked).length;
  const lead = me.isManager || me.isHR;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  // Close when a link inside is followed.
  const [start] = useState(loc.pathname);
  useEffect(() => {
    if (loc.pathname !== start) onClose();
  }, [loc.pathname, start, onClose]);

  const nextTheme: Record<ThemePref, ThemePref> = { system: "light", light: "dark", dark: "system" };

  return (
    <>
      {!confirmOut && !reporting && <>
      <div className="scrim" style={{ zIndex: 59 }} onClick={onClose} aria-hidden="true" />
      <nav className="drawer" aria-label="Menu" role="dialog" aria-modal="true">
        <div className="dhead">
          <div className="row" style={{ gap: 16 }}>
            <Avatar name={me.name} photoUrl={me.photoUrl} size="lg" tint="l2" />
            <div className="col" style={{ gap: 0, minWidth: 0 }}>
              <p className="t2" style={{ color: "#fff" }}>{me.name}</p>
              <p className="s" style={{ color: "var(--sky)" }}>{[me.designation, me.department].filter(Boolean).join(" · ")}</p>
            </div>
          </div>
          <Link to="/profile" className="btn sm" style={{ marginTop: 16, background: "transparent", color: "#F8F9FD", boxShadow: "inset 0 0 0 1.5px var(--sky)" }}>View profile</Link>
        </div>
        <div className="dbody">
          <div className="col" style={{ gap: 0 }}>
            <p className="dsec">Shortcuts</p>
            <Row to="/goals" icon="target" label="My goals" />
            <Row to="/expenses" icon="receipt" label="My expenses" />
            <Row to="/company/policies" icon="file" label="Policies" right={unread > 0 ? <span className="st lil">{unread} new</span> : undefined} />
            {lead && <Row to="/team/reviews" icon="star" label="Team goals and reviews" />}
            {me.isHR && <Row to="/admin" icon="shield" label="HR admin" />}
          </div>
          <div className="col" style={{ gap: 0 }}>
            <p className="dsec">Settings</p>
            <Row icon="moon" label="Appearance" right={<span className="s">{THEME_LABEL[theme]}</span>} onClick={() => setTheme(nextTheme[theme])} />
            <Row to="/notifications" icon="bell" label="Notifications" />
            <Row to="/profile" icon="pin" label="Location" right={<span className="s">Only at check-in</span>} />
          </div>
          <div className="col" style={{ gap: 0 }}>
            <p className="dsec">Help</p>
            <Row to="/how-to-start" icon="info" label="How to start" />
            <Row icon="flag" label="Report a problem" onClick={() => setReporting(true)} />
          </div>
        </div>
        <div className="dfoot">
          <Row icon="logout" label="Log out" danger onClick={() => setConfirmOut(true)} />
          <p className="s" style={{ padding: "8px 8px 0" }}>People by Venxr · v1.0</p>
        </div>
      </nav>
      </>}
      {confirmOut && <LogoutSheet onClose={onClose} />}
      {reporting && <ReportSheet onClose={onClose} page={start} />}
    </>
  );
}

function ReportSheet({ onClose, page }: { onClose: () => void; page: string }) {
  const toast = useToast();
  const [msg, setMsg] = useState("");
  const send = useMutation({
    mutationFn: () => api("/feedback", { body: { message: msg.trim(), page } }),
    onSuccess: () => { toast({ text: "Thanks. The super-admin has been told." }); onClose(); },
  });
  return (
    <Sheet title="Report a problem" onClose={onClose}>
      <Field label="What went wrong?" required htmlFor="rp" hint="The super-admin gets this straight away.">
        <textarea id="rp" className="in" autoFocus maxLength={1000} value={msg} onChange={(e) => setMsg(e.target.value)} placeholder="Check-in says I'm outside the office, but I'm at my desk." />
      </Field>
      {send.error && <p className="errt" role="alert"><Icon name="warn" size="s" />{send.error.message}</p>}
      <button className="btn" disabled={msg.trim().length < 5 || send.isPending} onClick={() => send.mutate()}>{send.isPending ? <Spinner white /> : null}Send</button>
    </Sheet>
  );
}

/** Log out, confirmed first (design E15). */
export function LogoutSheet({ onClose }: { onClose: () => void }) {
  const me = useMe();
  const { signOut } = useAuth();
  return (
    <Sheet title="Log out of People?" onClose={onClose}>
      <p className="p muted">You'll need a code sent to {me.email} to sign back in. If you're checked in, your timer keeps running.</p>
      <button className="btn" style={{ background: "var(--coral)", color: "var(--navy)" }} onClick={() => signOut()}><Icon name="logout" />Log out</button>
      <button className="btn sec" onClick={onClose}>Stay signed in</button>
    </Sheet>
  );
}
