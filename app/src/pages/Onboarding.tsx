// First login: four short steps. HR's fields are shown locked; the person fills the rest.
import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { Camera, Lock } from "lucide-react";
import { EMPLOYMENT_LABELS, GENDERS, GENDER_LABELS, type EmploymentType } from "@venxr/shared/src/constants";
import { shortDate } from "@venxr/shared/src/dates";
import { api } from "../lib/api";
import { useMe } from "../lib/auth";
import { formWithFile, shrinkImage } from "../lib/image";
import { Avatar, Button, Card, ErrorNote, Field, Input, Select, cx } from "../components/ui";
import { Logo } from "../components/Logo";

export default function Onboarding() {
  const me = useMe();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [step, setStep] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [form, setForm] = useState({
    phone: me.phone ?? "",
    personalEmail: me.personalEmail ?? "",
    gender: me.gender ?? "",
    emergencyName: me.emergencyName ?? "",
    emergencyRelation: me.emergencyRelation ?? "",
    emergencyPhone: me.emergencyPhone ?? "",
  });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function save(patch: Record<string, unknown>, next: number | "done") {
    setBusy(true);
    setError(null);
    try {
      await api("/me", { method: "PATCH", body: patch });
      await qc.invalidateQueries({ queryKey: ["me"] });
      if (next === "done") navigate("/", { replace: true });
      else setStep(next);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  async function uploadPhoto(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const blob = await shrinkImage(file, 512);
      await api("/me/photo", { form: formWithFile(blob, "photo.jpg") });
      await qc.invalidateQueries({ queryKey: ["me"] });
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }

  const locked = [
    ["Name", me.name],
    ["Work email", me.email],
    ["Designation", me.designation],
    ["Department", me.department],
    ["Reporting manager", me.managerName ?? "Not set yet"],
    ["Date of joining", shortDate(me.joiningDate) + " " + me.joiningDate.slice(0, 4)],
    ["Employment type", EMPLOYMENT_LABELS[me.employmentType as EmploymentType] ?? me.employmentType],
  ];

  return (
    <div className="mx-auto min-h-dvh max-w-md px-4 pb-10">
      <div className="safe-top flex items-center justify-between pt-6">
        <Logo />
        <button className="text-sm font-medium text-navy underline" onClick={() => navigate("/", { replace: true })}>
          Finish later
        </button>
      </div>

      <div className="mt-6">
        <p className="text-sm text-muted">Step {step} of 4</p>
        <div className="mt-2 flex gap-2" aria-hidden>
          {[1, 2, 3, 4].map((s) => (
            <div key={s} className={cx("h-2 flex-1 rounded-full", s <= step ? "bg-navy" : "bg-lavender")} />
          ))}
        </div>
      </div>

      {step === 1 && (
        <section className="mt-6">
          <h1 className="font-heading text-2xl font-bold text-navy">Welcome, {me.name.split(" ")[0]}</h1>
          <p className="mt-1 text-sm text-muted">HR has set these details. Check they're right; if not, tell HR.</p>
          <Card className="mt-4 divide-y divide-lavender p-0">
            {locked.map(([k, v]) => (
              <div key={k} className="flex items-center justify-between gap-4 px-4 py-3">
                <span className="text-sm text-muted">{k}</span>
                <span className="flex items-center gap-2 text-right text-sm font-medium text-navy">
                  {v}
                  <Lock size={14} strokeWidth={2} aria-label="Set by HR" />
                </span>
              </div>
            ))}
          </Card>
          <p className="mt-2 flex items-center gap-1 text-xs text-muted">
            <Lock size={12} /> Set by HR
          </p>
          <Button full className="mt-6" onClick={() => setStep(2)}>
            Looks right
          </Button>
        </section>
      )}

      {step === 2 && (
        <section className="mt-6">
          <h1 className="font-heading text-2xl font-bold text-navy">Add your photo</h1>
          <p className="mt-1 text-sm text-muted">It helps colleagues recognise you in the directory and approvals.</p>
          <div className="mt-8 flex flex-col items-center">
            <Avatar name={me.name} url={me.photoUrl} size={128} />
            <label className="mt-6">
              <span className="inline-flex h-12 cursor-pointer items-center gap-2 rounded-full border border-periwinkle bg-white px-6 font-bold text-navy active:bg-lavender">
                <Camera size={20} strokeWidth={2} /> {me.photoUrl ? "Change photo" : "Choose photo"}
              </span>
              <input type="file" accept="image/*" className="sr-only" onChange={(e) => uploadPhoto(e.target.files?.[0])} />
            </label>
          </div>
          <div className="mt-6">
            <ErrorNote error={error} />
          </div>
          <Button full className="mt-6" loading={busy} disabled={!me.photoUrl} onClick={() => setStep(3)}>
            Next
          </Button>
        </section>
      )}

      {step === 3 && (
        <form
          className="mt-6 space-y-5"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            save({ phone: form.phone, personalEmail: form.personalEmail, gender: form.gender || undefined }, 4);
          }}
        >
          <h1 className="font-heading text-2xl font-bold text-navy">About you</h1>
          <Field label="Phone number">
            <Input type="tel" inputMode="tel" autoComplete="tel" required placeholder="+91 98765 43210" value={form.phone} onChange={set("phone")} />
          </Field>
          <Field label="Personal email (optional)">
            <Input type="email" inputMode="email" placeholder="you@gmail.com" value={form.personalEmail} onChange={set("personalEmail")} />
          </Field>
          <Field label="Gender" hint="Only you and HR can see this.">
            <Select required value={form.gender} onChange={set("gender")}>
              <option value="" disabled>
                Choose
              </option>
              {GENDERS.map((g) => (
                <option key={g} value={g}>
                  {GENDER_LABELS[g]}
                </option>
              ))}
            </Select>
          </Field>
          <ErrorNote error={error} />
          <Button full loading={busy} type="submit">
            Next
          </Button>
        </form>
      )}

      {step === 4 && (
        <form
          className="mt-6 space-y-5"
          onSubmit={(e: FormEvent) => {
            e.preventDefault();
            save({ emergencyName: form.emergencyName, emergencyRelation: form.emergencyRelation, emergencyPhone: form.emergencyPhone, complete: true }, "done");
          }}
        >
          <h1 className="font-heading text-2xl font-bold text-navy">Emergency contact</h1>
          <p className="text-sm text-muted">Who should HR call in an emergency?</p>
          <Field label="Name">
            <Input required placeholder="Asha Patel" value={form.emergencyName} onChange={set("emergencyName")} />
          </Field>
          <Field label="Relation">
            <Input required placeholder="Mother" value={form.emergencyRelation} onChange={set("emergencyRelation")} />
          </Field>
          <Field label="Phone number">
            <Input type="tel" inputMode="tel" required placeholder="+91 98765 43210" value={form.emergencyPhone} onChange={set("emergencyPhone")} />
          </Field>
          <ErrorNote error={error} />
          <Button
            full
            loading={busy}
            type="submit"
            disabled={!form.emergencyName || !form.emergencyRelation || !form.emergencyPhone}
          >
            Finish
          </Button>
          <button type="button" className="w-full text-center text-sm font-medium text-navy underline" onClick={() => setStep(3)}>
            Back
          </button>
        </form>
      )}
    </div>
  );
}
