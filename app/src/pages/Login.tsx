// Login (design: Main board). Venxr's email runs on Microsoft, so instead of the design's
// "Continue with Google" the same layout asks for the work email and a 6-digit code.
import { useEffect, useState, type FormEvent } from "react";
import { api, ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { Banner, ErrorText, Field, Icon, Spinner } from "../components/kit";
import { LogoMark } from "../components/Logo";

export default function Login() {
  const { signIn } = useAuth();
  const [step, setStep] = useState<"email" | "code">("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [notSetUp, setNotSetUp] = useState<string | null>(null);
  const [devCode, setDevCode] = useState<string | null>(null);
  const [wait, setWait] = useState(0);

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
      else setError(err);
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
    <div className="ph">
      <main className="bd" style={{ justifyContent: "space-between", padding: "40px 24px" }}>
        <div className="center" style={{ gap: 24, paddingTop: 72 }}>
          <LogoMark size={72} />
          <div className="center" style={{ gap: 8 }}>
            <h1 className="t0">Venxr People</h1>
            <p className="p muted" style={{ maxWidth: 280 }}>Check in, apply leave and see your team in one place.</p>
          </div>
        </div>

        {step === "email" ? (
          <form className="col" onSubmit={requestCode} noValidate>
            {notSetUp && (
              <Banner tone="bad" role="alert">
                <p className="t3 b">Your account isn't set up yet</p>
                <p className="p">Ask HR to add you. Tried with <span className="b">{notSetUp}</span>.</p>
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
            <p className="s" style={{ textAlign: "center" }}>Use your Venxr work email. No password needed.</p>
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
  );
}

/** One-time location consent (design: Main board, third screen). */
export function LocationConsent({ onAllow, onNotNow, busy }: { onAllow: () => void; onNotNow: () => void; busy?: boolean }) {
  return (
    <div className="ph" style={{ position: "fixed", inset: 0, zIndex: 40, overflow: "auto" }} role="dialog" aria-modal="true" aria-label="Allow location for check-in">
      <main className="bd" style={{ justifyContent: "space-between", padding: "56px 24px 40px" }}>
        <div className="col" style={{ gap: 24 }}>
          <span className="ico xl"><Icon name="pin" size="l" /></span>
          <div className="col" style={{ gap: 8 }}>
            <h1 className="t1">Allow location for check-in</h1>
            <p className="p muted">We use it to confirm you're at an approved work site.</p>
          </div>
          <div className="col">
            <div className="row"><span className="ico m"><Icon name="check" /></span><p className="p">Read once, only when you tap <span className="b">Check in</span> or <span className="b">Check out</span></p></div>
            <div className="row"><span className="ico m"><Icon name="eyeoff" /></span><p className="p">Never tracked in the background</p></div>
            <div className="row"><span className="ico m"><Icon name="building" /></span><p className="p">Not shared with your team</p></div>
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
