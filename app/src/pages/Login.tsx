import { useEffect, useState, type FormEvent } from "react";
import { api, ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { Button, ErrorNote, Field, Input } from "../components/ui";
import { Logo } from "../components/Logo";

export default function Login() {
  const { signIn } = useAuth();
  const [step, setStep] = useState<"email" | "code">("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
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
    try {
      const r = await api<{ devCode?: string }>("/auth/otp/request", { body: { email: email.trim() } });
      setDevCode(r.devCode ?? null);
      setStep("code");
      setCode("");
      setWait(45);
    } catch (err) {
      setError(err);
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
    <div className="mx-auto flex min-h-dvh max-w-md flex-col">
      <div className="safe-top bg-navy px-6 pb-10 pt-12 text-white">
        <Logo light />
        <h1 className="mt-8 font-heading text-[28px] font-bold leading-tight">Venxr People</h1>
        <p className="mt-2 text-sky">Attendance, leave and WFH in one place.</p>
      </div>

      <div className="flex-1 px-6 pt-8">
        {step === "email" ? (
          <form onSubmit={requestCode} className="space-y-6">
            <Field label="Work email" hint="We'll email you a 6-digit code. No password needed.">
              <Input
                type="email"
                inputMode="email"
                autoComplete="email"
                autoFocus
                required
                placeholder="name@venxr.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </Field>
            <ErrorNote error={error} />
            <Button full loading={busy} type="submit">
              Send code
            </Button>
          </form>
        ) : (
          <form onSubmit={verify} className="space-y-6">
            <div>
              <p className="text-sm text-muted">We sent a code to</p>
              <p className="font-medium text-navy">{email}</p>
              <p className="mt-2 text-xs text-muted">Not in your inbox? Check the Junk folder, or ask HR for a code.</p>
            </div>
            <Field label="6-digit code">
              <Input
                inputMode="numeric"
                autoComplete="one-time-code"
                autoFocus
                maxLength={6}
                pattern="\d{6}"
                placeholder="123456"
                className="text-center font-heading text-2xl tracking-[0.5em]"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              />
            </Field>
            {devCode && <p className="rounded-xl bg-amber/30 px-4 py-2 text-sm text-navy">Test mode code: {devCode}</p>}
            <ErrorNote error={error} />
            <Button full loading={busy} type="submit" disabled={code.length !== 6}>
              Log in
            </Button>
            <div className="flex justify-between text-sm">
              <button type="button" className="font-medium text-navy underline" onClick={() => setStep("email")}>
                Change email
              </button>
              <button type="button" className="font-medium text-navy underline disabled:no-underline disabled:opacity-50" disabled={wait > 0 || busy} onClick={() => requestCode()}>
                {wait > 0 ? `Send again in ${wait}s` : "Send a new code"}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
