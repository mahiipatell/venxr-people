// First-login onboarding in 3 steps (design: E02). Step 1 shows HR's details, locked.
// Step 2: photo, phone, personal email and gender (gender is required by HR).
// Step 3: emergency contact. Every * field is needed before Next; setup can't be skipped.
import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { EMPLOYMENT_LABELS, GENDERS, GENDER_LABELS, type EmploymentType } from "@venxr/shared/src/constants";
import { api } from "../lib/api";
import { useMe } from "../lib/auth";
import { formWithFile, shrinkImage } from "../lib/image";
import { longYearDate } from "../lib/format";
import { Avatar, Banner, ErrorText, Field, Icon, Spinner, cx } from "../components/kit";

const RELATIONS = ["Parent", "Spouse", "Sibling", "Friend", "Other"];
const TITLES = ["Check your details", "Now, a bit about you", "Your emergency person"];
const HINTS = ["Takes 2 minutes", "Your team sees your photo", "Last one"];

/** "+91 98220 41736" → "98220 41736" for the field next to the fixed +91 box. */
const localPart = (p: string | null) => (p ?? "").replace(/^\+91\s*/, "");
const withCode = (p: string) => (p.trim().startsWith("+") ? p.trim() : `+91 ${p.trim()}`);

export default function Onboarding() {
  const me = useMe();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [step, setStep] = useState(me.onboardingStatus === "invited" ? 1 : me.photoUrl && me.phone && me.gender ? 3 : 2);
  const [phone, setPhone] = useState(localPart(me.phone));
  const [personalEmail, setPersonalEmail] = useState(me.personalEmail ?? "");
  const [gender, setGender] = useState(me.gender ?? "");
  const [ecName, setEcName] = useState(me.emergencyName ?? "");
  const [ecRelation, setEcRelation] = useState(me.emergencyRelation ?? "");
  const [ecPhone, setEcPhone] = useState(localPart(me.emergencyPhone));
  const [photo, setPhoto] = useState<string | null>(me.photoUrl);

  const save = useMutation({
    mutationFn: (complete: boolean) =>
      api("/me", {
        method: "PATCH",
        body: {
          ...(phone.trim() && { phone: withCode(phone) }),
          personalEmail: personalEmail.trim(),
          ...(gender && { gender }),
          ...(ecName.trim().length >= 2 && { emergencyName: ecName.trim() }),
          ...(ecRelation && { emergencyRelation: ecRelation }),
          ...(ecPhone.trim() && { emergencyPhone: withCode(ecPhone) }),
          complete,
        },
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["me"] }),
  });

  const upload = useMutation({
    mutationFn: async (file: File) => {
      const blob = await shrinkImage(file, 512);
      return api<{ photoUrl: string }>("/me/photo", { form: formWithFile(blob, "photo.jpg") });
    },
    onSuccess: (r) => {
      setPhoto(r.photoUrl);
      qc.invalidateQueries({ queryKey: ["me"] });
    },
  });

  async function next() {
    await save.mutateAsync(false);
    setStep((s) => s + 1);
  }
  async function finish() {
    await save.mutateAsync(true);
    await qc.refetchQueries({ queryKey: ["me"] });
    navigate("/", { replace: true });
  }

  const step2Ready = Boolean(photo && phone.trim().length >= 7 && gender);
  const step3Ready = ecName.trim().length >= 2 && ecRelation && ecPhone.trim().length >= 7;
  const missing3 = ecName.trim().length < 2 ? "Add your emergency contact's name to continue" : !ecRelation ? "Choose how they're related to you to continue" : ecPhone.trim().length < 7 ? "Add their phone number to continue" : null;
  const missing2 = !photo ? "Add a profile photo to continue" : phone.trim().length < 7 ? "Add your phone number to continue" : !gender ? "Choose your gender to continue" : null;

  return (
    <div className="ph">
      <header className="top steps">
        <div className="segs" role="progressbar" aria-valuenow={step} aria-valuemin={1} aria-valuemax={3} aria-label={`Step ${step} of 3`}>
          {[1, 2, 3].map((n) => <span key={n} className={n <= step ? "on" : undefined} />)}
        </div>
        <div className="row">
          {step > 1 && (
            <button className="ib edge" aria-label="Back" onClick={() => setStep((s) => s - 1)}><Icon name="back" /></button>
          )}
          <div style={{ flex: 1, minWidth: 0 }}>
            <p className="hi">Step {step} of 3 · {HINTS[step - 1]}</p>
            <h1>{TITLES[step - 1]}</h1>
          </div>
        </div>
      </header>
      <main className="bd">

        {step === 1 && (
          <>
            <div className="r8 sp">
              <p className="p muted">HR filled these in. Spot a mistake? Tell HR.</p>
              <span className="st gry"><Icon name="lock" size="s" />Set by HR</span>
            </div>
            <section className="card" style={{ gap: 0, padding: "0 16px" }} aria-label="Set by HR, read only">
              {[
                ["Work email", me.email],
                ["Employee ID", me.employeeCode],
                ["Designation", me.designation],
                ["Department", me.department],
                ["Reporting manager", me.managerName ?? "Not set yet"],
                ["Date of joining", longYearDate(me.joiningDate)],
                ["Employment type", EMPLOYMENT_LABELS[me.employmentType as EmploymentType] ?? me.employmentType],
              ].map(([label, value], i, all) => (
                <div key={label} className="row sp" style={{ minHeight: 56, borderBottom: i < all.length - 1 ? "1px solid var(--lavender)" : 0 }}>
                  <div className="col" style={{ gap: 0, minWidth: 0 }}>
                    <p className="s">{label}</p>
                    <p className="p" style={{ overflowWrap: "anywhere" }}>{value}</p>
                  </div>
                  <Icon name="lock" size="s" />
                </div>
              ))}
            </section>
          </>
        )}

        {step === 2 && (
          <>
            <div className="row">
              <label style={{ cursor: "pointer", borderRadius: 999, boxShadow: photo ? undefined : "inset 0 0 0 2px var(--navy)" }} className="av lg">
                {photo ? <Avatar name={me.name} photoUrl={photo} size="lg" /> : <Icon name="camera" />}
                <input type="file" accept="image/*" className="sr" onChange={(e) => e.target.files?.[0] && upload.mutate(e.target.files[0])} />
              </label>
              <div className="col" style={{ gap: 8 }}>
                <p className="t3">Profile photo <span className="req" aria-hidden="true">*</span></p>
                <label className="btn sec sm" style={{ cursor: "pointer" }}>
                  {upload.isPending ? <Spinner /> : <Icon name="upload" size="s" />}
                  {photo ? "Change photo" : "Upload photo"}
                  <input type="file" accept="image/*" className="sr" onChange={(e) => e.target.files?.[0] && upload.mutate(e.target.files[0])} />
                </label>
              </div>
            </div>
            <ErrorText error={upload.error} />
            <Field label="Phone" required htmlFor="ph">
              <div className="row" style={{ gap: 8 }}>
                <span className="in" style={{ width: 88, flex: "none", cursor: "default" }}>+91</span>
                <input className="in" id="ph" value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" autoComplete="tel-national" placeholder="98220 41736" />
              </div>
            </Field>
            <Field label="Personal email (optional)" htmlFor="em">
              <input className="in" id="em" value={personalEmail} onChange={(e) => setPersonalEmail(e.target.value)} placeholder="name@example.com" inputMode="email" />
            </Field>
            <div className="f">
              <p className="fl" id="gl">Gender <span className="req" aria-hidden="true">*</span></p>
              <div className="r8 wrap" role="radiogroup" aria-labelledby="gl">
                {GENDERS.map((g) => (
                  <button key={g} type="button" role="radio" aria-checked={gender === g} className={cx("chip", gender === g && "sel")} onClick={() => setGender(g)}>
                    {GENDER_LABELS[g]}
                  </button>
                ))}
              </div>
              <p className="hint">Only you and HR can see this.</p>
            </div>
            <p className="s"><span className="req">*</span> Required</p>
          </>
        )}

        {step === 3 && (
          <>
            <p className="p muted">Who should we call if something happens at work?</p>
            <Field label="Full name" required htmlFor="cn">
              <input className="in" id="cn" value={ecName} onChange={(e) => setEcName(e.target.value)} autoComplete="off" />
            </Field>
            <div className="f">
              <p className="fl" id="rl">Relation <span className="req" aria-hidden="true">*</span></p>
              <div className="r8 wrap" role="radiogroup" aria-labelledby="rl">
                {RELATIONS.map((r) => (
                  <button key={r} type="button" role="radio" aria-checked={ecRelation === r} className={cx("chip", ecRelation === r && "sel")} onClick={() => setEcRelation(r)}>
                    {r}
                  </button>
                ))}
              </div>
            </div>
            <Field label="Phone" required htmlFor="cp">
              <div className="row" style={{ gap: 8 }}>
                <span className="in" style={{ width: 88, flex: "none", cursor: "default" }}>+91</span>
                <input className="in" id="cp" value={ecPhone} onChange={(e) => setEcPhone(e.target.value)} inputMode="tel" />
              </div>
            </Field>
            {step3Ready && (
              <Banner tone="ok"><p className="p">All set. You can edit these later in Profile.</p></Banner>
            )}
          </>
        )}
        <ErrorText error={save.error} />
      </main>
      <div className="foot round">
        {step === 1 && <button className="btn busy" onClick={next} disabled={save.isPending}>{save.isPending && <Spinner white />}Next: About you</button>}
        {step === 2 && (
          <>
            {missing2 && <p className="hint"><Icon name="info" size="s" />{missing2}</p>}
            <button className="btn busy" onClick={next} disabled={!step2Ready || save.isPending}>{save.isPending && <Spinner white />}Next: Emergency contact</button>
          </>
        )}
        {step === 3 && (
          <>
            {missing3 && <p className="hint"><Icon name="info" size="s" />{missing3}</p>}
            <button className="btn busy" onClick={finish} disabled={!step3Ready || save.isPending}>{save.isPending && <Spinner white />}Finish setup</button>
          </>
        )}
      </div>
    </div>
  );
}
