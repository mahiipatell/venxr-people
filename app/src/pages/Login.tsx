// Login (design: Main board). Venxr's email runs on Microsoft, so instead of the design's
// "Continue with Google" the same layout asks for the work email and a 6-digit code.
import { useEffect, useState, type CSSProperties, type FormEvent } from "react";
import { api, ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { Banner, ErrorText, Field, Icon, Spinner, cx, type IconName } from "../components/kit";
import { DEMO, DEMO_COMPANY } from "../lib/demo";
import { LogoMark } from "../components/Logo";
import { useNavyHeader } from "../lib/theme";

export default function Login() {
  useNavyHeader();
  const { signIn } = useAuth();
  const [step, setStep] = useState<"email" | "code">("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [notSetUp, setNotSetUp] = useState<string | null>(null);
  const [devCode, setDevCode] = useState<string | null>(null);
  const [wait, setWait] = useState(0);
  const lift = useKeyboardLift();

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  async function requestCode(e?: FormEvent) {
    e?.preventDefault();
    setBusy(true);
    setError(null);
    setNotSetUp(null);
    try {
      const r = await api<{ devCode?: string }>("/auth/otp/request", { body: { email: email.trim() } });
      setDevCode(r.devCode ?? null);
      setStep("code");
      setCode("");
      setWait(45);
    } catch (err) {
      if (err instanceof ApiError && err.code === "NOT_SET_UP") setNotSetUp(email.trim());
      else if (err instanceof ApiError && err.code === "WAIT") {
        // A code was sent moments ago and still works: go to the code box instead of stalling here.
        setStep("code");
        setCode("");
        setWait(45);
      } else setError(err);
    } finally {
      setBusy(false);
    }
  }

  async function verify(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      signIn(await api("/auth/otp/verify", { body: { email: email.trim(), code } }));
    } catch (err) {
      setError(err);
      if (err instanceof ApiError && ["CODE_EXPIRED", "TOO_MANY_TRIES"].includes(err.code)) setCode("");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={DEMO ? "login-stage demo" : "login-stage"}>
    <div className="ph login" style={{ "--lift": `${-lift.by}px` } as CSSProperties}>
      <LoginHero compact={step === "code" || Boolean(notSetUp)} short={lift.short} mini={DEMO} />
      <main className="bd" style={DEMO ? { justifyContent: "flex-start", padding: "12px 20px 12px", flex: "none" } : { justifyContent: "flex-end", padding: "24px 24px 40px", flex: "none" }}>

        {DEMO ? (
          <DemoChooser onSession={signIn} />
        ) : step === "email" ? (
          <form className="col" onSubmit={requestCode} noValidate>
            {notSetUp && (
              <Banner tone="bad" role="alert">
                <p className="t3 b">Hmm, we don't know this account</p>
                <p className="p"><span className="b">{notSetUp}</span> isn't on Venxr People. Use your work email, or ask HR to add you.</p>
              </Banner>
            )}
            <Field label="Work email" htmlFor="email">
              <input
                id="email"
                className="in"
                type="email"
                inputMode="email"
                autoComplete="email"
                autoCapitalize="none"
                placeholder="name@venxr.tech"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </Field>
            <ErrorText error={error} />
            <button className="btn busy" disabled={busy || !email.includes("@")}>
              {busy ? <Spinner white /> : <Icon name="mail" />}
              {notSetUp ? "Try again" : "Email me a code"}
            </button>
            {notSetUp && (
              <button type="button" className="btn sec" onClick={() => { setNotSetUp(null); setEmail(""); }}>Use a different account</button>
            )}
            <p className="s" style={{ textAlign: "center" }}>Use your Venxr work email. We'll send a 6-digit code.</p>
          </form>
        ) : (
          <form className="col" onSubmit={verify} noValidate>
            <p className="p" style={{ textAlign: "center" }}>
              We sent a 6-digit code to <span className="b">{email}</span>. Check Junk if it isn't there.
            </p>
            <Field label="6-digit code" htmlFor="code">
              <input
                id="code"
                className="in"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                placeholder="123456"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                style={{ letterSpacing: 8, fontSize: 24, fontWeight: 700, justifyContent: "center", textAlign: "center" }}
                autoFocus
              />
            </Field>
            {devCode && (
              <Banner tone="warn">
                <p className="p">Test mode code: <span className="b">{devCode}</span></p>
              </Banner>
            )}
            <ErrorText error={error} />
            <button className="btn busy" disabled={busy || code.length !== 6}>
              {busy && <Spinner white />}Log in
            </button>
            <div className="r8 sp">
              <button type="button" className="lnk" onClick={() => setStep("email")}>Use a different email</button>
              <button type="button" className="lnk" disabled={wait > 0 || busy} onClick={() => requestCode()} style={wait > 0 ? { opacity: 0.5 } : undefined}>
                {wait > 0 ? `Resend in ${wait}s` : "Resend code"}
              </button>
            </div>
          </form>
        )}
      </main>
    </div>
    </div>
  );
}

/**
 * When the keyboard opens, the screen gets shorter. Instead of letting the navy panel squash
 * (which pushed the headline into the floating cards), the login keeps its full height and the
 * whole thing slides up as one piece, so text and graphics stay where they belong.
 */
function useKeyboardLift() {
  const [state, setState] = useState({ by: 0, short: false });
  useEffect(() => {
    const vv = window.visualViewport;
    const height = () => (vv ? vv.height : window.innerHeight);
    let full = Math.max(window.innerHeight, height());
    let width = window.innerWidth;
    const root = document.documentElement;
    const setFull = () => root.style.setProperty("--login-h", `${full}px`);
    setFull();
    const typing = () => {
      const el = document.activeElement;
      return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement;
    };
    const update = () => {
      const h = height();
      if (window.innerWidth !== width) {
        // Turned the phone: start again from the new size.
        width = window.innerWidth;
        full = Math.max(window.innerHeight, h);
        setFull();
      } else if (h > full) {
        full = h;
        setFull();
      }
      const by = typing() ? Math.max(0, Math.round(full - h)) : 0;
      setState({ by: by > 40 ? by : 0, short: full < 740 });
    };
    update();
    const later = () => setTimeout(update, 60);
    vv?.addEventListener("resize", update);
    window.addEventListener("resize", update);
    document.addEventListener("focusin", later);
    document.addEventListener("focusout", later);
    return () => {
      vv?.removeEventListener("resize", update);
      window.removeEventListener("resize", update);
      document.removeEventListener("focusin", later);
      document.removeEventListener("focusout", later);
      root.style.removeProperty("--login-h");
    };
  }, []);
  return state;
}

/** The navy welcome panel from the design's login: brand, floating cards, headline. */
function LoginHero({ compact, short, mini }: { compact?: boolean; short?: boolean; mini?: boolean }) {
  const cards: { tone: string; icon: "check" | "cal" | "home"; title: string; sub: string; cls: string }[] = [
    { tone: "#04ca95", icon: "check", title: "You're in", sub: "Checked in at 9:42 AM", cls: "f1" },
    { tone: "#b8a9fe", icon: "cal", title: "Leave approved", sub: "17 to 18 Dec · Ananya", cls: "f2" },
    { tone: "#83c2f8", icon: "home", title: "WFH approved", sub: "Tue, 22 Dec", cls: "f3" },
  ];
  return (
    <section className={cx("hero", compact && "compact", mini && "mini")}>
      <div className="r8 brand">
        <LogoMark size={32} light />
        <span>Venxr <span style={{ color: "var(--sky)", fontWeight: 500 }}>People</span></span>
      </div>
      <div className="ring-deco" aria-hidden="true" />
      {cards.slice(0, mini ? 3 : compact || short ? 2 : 3).map((c) => (
        <div key={c.title} className={cx("float", c.cls)} style={{ background: c.tone }} aria-hidden="true">
          <span className="fi"><Icon name={c.icon} /></span>
          <span className="col" style={{ gap: 0, minWidth: 0, whiteSpace: "nowrap" }}>
            <span className="ft">{c.title}</span>
            <span className="fs">{c.sub}</span>
          </span>
        </div>
      ))}
      <div className="hl">
        <h1>Work stuff,<br />minus the admin.</h1>
        <p>{compact ? "One tap each." : "Check in, take leave, see your team. One tap each."}</p>
      </div>
    </section>
  );
}

/** One-time location consent (design: Main board, third screen). */
export function LocationConsent({ onAllow, onNotNow, busy }: { onAllow: () => void; onNotNow: () => void; busy?: boolean }) {
  return (
    <div className="ph" style={{ position: "fixed", inset: 0, zIndex: 40, overflow: "auto" }} role="dialog" aria-modal="true" aria-label="Allow location for check-in">
      <main className="bd" style={{ justifyContent: "space-between", padding: "56px 24px 40px" }}>
        <div className="col" style={{ gap: 24 }}>
          <span className="ico xl lil"><Icon name="pin" size="l" /></span>
          <div className="col" style={{ gap: 8 }}>
            <h1 className="t0">One quick thing: location</h1>
            <p className="p muted">So we know you're at work when you check in. That's it.</p>
          </div>
          <div className="list">
            <div className="li"><span className="sq lil"><Icon name="check" /></span><p className="p">Read only when you tap <span className="b">Check in</span> or <span className="b">Check out</span></p></div>
            <div className="li"><span className="sq ok"><Icon name="eyeoff" /></span><p className="p">Never tracked in the background</p></div>
            <div className="li"><span className="sq"><Icon name="building" /></span><p className="p">Not shared with your team</p></div>
          </div>
        </div>
        <div className="col">
          <button className="btn busy" onClick={onAllow} disabled={busy}>
            {busy ? <Spinner white /> : <Icon name="pin" />}Allow location
          </button>
          <button className="btn sec" onClick={onNotNow}>Not now</button>
          <p className="s" style={{ textAlign: "center" }}>Shown before your first check-in. Without location you can't check in at the office.</p>
        </div>
      </main>
    </div>
  );
}

/** The public demo: pick who to be. No email, no code. */
function DemoChooser({ onSession }: { onSession: (s: { accessToken: string; refreshToken: string }) => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const go = async (as: string) => {
    setBusy(as);
    setError(null);
    try {
      const s = await api<{ accessToken: string; refreshToken: string }>("/auth/demo", { body: { as } });
      try { localStorage.removeItem("vp_tour_done"); } catch { /* storage off: the tour still shows once */ }
      onSession(s);
    } catch (e) {
      setError(e);
      setBusy(null);
    }
  };
  const roles: { as: string; icon: IconName; title: string; who: string }[] = [
    { as: "employee", icon: "user", title: "Try as Employee", who: "Tanvi · Product Designer: check in, apply leave, goals" },
    { as: "manager", icon: "users", title: "Try as Manager", who: "Aditi · Engineering Manager: approve requests, see the team" },
    { as: "hr", icon: "shield", title: "Try as HR", who: "Sneha · HR: people, attendance logs, policies, settings" },
  ];
  return (
    <div className="col" style={{ gap: 8 }}>
      <div className="col" style={{ gap: 2, marginBottom: 4 }}>
        <p className="t3" style={{ fontWeight: 700 }}>Explore the live demo</p>
        <p className="s">A fictional company, {DEMO_COMPANY}, with 30 people and a month of real-looking activity. Nothing you do here is real, and it all resets every night.</p>
      </div>
      {roles.map((r) => (
        <button key={r.as} className="li" style={{ border: 0, width: "100%", textAlign: "left", cursor: "pointer", padding: "8px 14px" }} disabled={busy !== null} onClick={() => go(r.as)}>
          <span className="sq"><Icon name={r.icon} /></span>
          <span className="col" style={{ gap: 0, flex: 1, minWidth: 0 }}>
            <span className="p b" style={{ color: "var(--navy)" }}>{r.title}</span>
            <span className="s">{r.who}</span>
          </span>
          {busy === r.as ? <Spinner /> : <Icon name="next" />}
        </button>
      ))}
      <ErrorText error={error} />
      <p className="hint" style={{ justifyContent: "center", textAlign: "center" }}>No sign-up needed. Location is simulated, so check-in works from anywhere.</p>
    </div>
  );
}
