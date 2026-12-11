// Leave-type configurator for HR and the super-admin: create, edit and delete leave types
// without the tech team. A type either uses the shared yearly balance (Casual, Sick) or has
// its own allowance: so many days every month, quarter, half-year or year.
import { leaveName } from "@venxr/shared/src/leave";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { EMPLOYMENT_LABELS, EMPLOYMENT_TYPES, LEAVE_FREQUENCIES, LEAVE_FREQUENCY_LABELS } from "@venxr/shared";
import { api, ApiError } from "../../lib/api";
import { ErrorText, Field, Icon, Sheet, Spinner, cx, useToast } from "../../components/kit";

export type Frequency = (typeof LEAVE_FREQUENCIES)[number];
export interface LeaveTypeRow {
  id: string; name: string; noticeDays: number; maxDays: number | null; halfDayAllowed: boolean; documentAfterDays: number | null;
  backdateDays: number; active: boolean; quotaDays: number | null; frequency: Frequency | null; employmentTypes: string[];
  genders: string[] | null; afterProbation: boolean;
}

const PER: Record<Frequency, string> = { monthly: "a month", quarterly: "a quarter", half_yearly: "every 6 months", yearly: "a year" };

export function allowanceText(t: LeaveTypeRow): string {
  return t.quotaDays === null || !t.frequency ? "Shared yearly balance" : `${t.quotaDays} ${t.quotaDays === 1 ? "day" : "days"} ${PER[t.frequency]}`;
}

export function whoText(t: LeaveTypeRow): string {
  const all = EMPLOYMENT_TYPES.every((e) => t.employmentTypes.includes(e));
  const kinds = all ? "Everyone" : t.employmentTypes.map((e) => EMPLOYMENT_LABELS[e as keyof typeof EMPLOYMENT_LABELS] ?? e).join(", ");
  const g = t.genders?.length ? (t.genders.length === 1 ? (t.genders[0] === "female" ? " · women" : t.genders[0] === "male" ? " · men" : " · non-binary") : " · some genders") : "";
  return `${kinds}${g}${t.afterProbation ? " · after probation" : ""}`;
}

type Form = {
  name: string; own: boolean; quotaDays: string; frequency: Frequency; employmentTypes: string[]; gender: "" | "female" | "male";
  afterProbation: boolean; noticeDays: string; maxDays: string; halfDayAllowed: boolean; documentAfterDays: string; active: boolean;
};

const fromRow = (t: LeaveTypeRow | null): Form => ({
  name: t?.name ?? "",
  own: t ? t.quotaDays !== null : true,
  quotaDays: t?.quotaDays != null ? String(t.quotaDays) : "",
  frequency: t?.frequency ?? "yearly",
  employmentTypes: t?.employmentTypes ?? [...EMPLOYMENT_TYPES],
  gender: (t?.genders?.length === 1 ? t.genders[0] : "") as Form["gender"],
  afterProbation: t?.afterProbation ?? false,
  noticeDays: String(t?.noticeDays ?? 0),
  maxDays: t?.maxDays != null ? String(t.maxDays) : "",
  halfDayAllowed: t?.halfDayAllowed ?? false,
  documentAfterDays: t?.documentAfterDays != null ? String(t.documentAfterDays) : "",
  active: t?.active ?? true,
});

export function LeaveTypeSheet({ type, onClose }: { type: LeaveTypeRow | null; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState<Form>(fromRow(type));
  const [confirmDelete, setConfirmDelete] = useState(false);
  const up = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["hr-leave-types"] });
    qc.invalidateQueries({ queryKey: ["leave-overview"] });
  };

  const quota = Number(f.quotaDays);
  const problem =
    f.name.trim().length < 2 ? "Add a name"
    : f.own && (!f.quotaDays || !(quota > 0) || !Number.isInteger(quota * 2)) ? "Add how many days (whole or half days)"
    : f.employmentTypes.length === 0 ? "Pick at least one employment type"
    : null;

  const body = () => ({
    name: f.name.trim(),
    quotaDays: f.own ? quota : null,
    frequency: f.own ? f.frequency : null,
    employmentTypes: f.employmentTypes,
    genders: f.gender ? [f.gender] : null,
    afterProbation: f.afterProbation,
    noticeDays: Math.max(0, Math.floor(Number(f.noticeDays) || 0)),
    maxDays: f.maxDays === "" ? null : Math.max(1, Math.floor(Number(f.maxDays) || 1)),
    halfDayAllowed: f.halfDayAllowed,
    documentAfterDays: f.documentAfterDays === "" ? null : Math.max(1, Math.floor(Number(f.documentAfterDays) || 1)),
    ...(type ? { active: f.active } : {}),
  });

  const save = useMutation({
    mutationFn: () => (type ? api(`/hr/leave-types/${type.id}`, { method: "PATCH", body: body() }) : api("/hr/leave-types", { body: body() })),
    onSuccess: () => { refresh(); toast({ text: type ? `${f.name.trim()} saved. Applies from the next request.` : `${leaveName(f.name, true)} added. People can apply for it now.`, wide: true }); onClose(); },
  });
  const del = useMutation({
    mutationFn: () => api<{ removed: boolean }>(`/hr/leave-types/${type!.id}`, { method: "DELETE" }),
    onSuccess: (r) => { refresh(); toast({ text: r.removed ? `${type!.name} deleted` : `${type!.name} deleted. Past requests keep its name.`, wide: true }); onClose(); },
  });
  const nameErr = save.error instanceof ApiError ? (save.error.details?.fields?.name as string | undefined) : undefined;

  return (
    <Sheet title={type ? `Edit ${type.name}` : "New leave type"} onClose={onClose}>
      <Field label="Name" required htmlFor="lt-name" error={nameErr}>
        <input id="lt-name" className="in" value={f.name} maxLength={40} onChange={(e) => up("name", e.target.value)} placeholder="e.g. Mental health" autoFocus={!type} />
      </Field>

      <div className="f">
        <p className="fl">How many days</p>
        <div className="r8 wrap" role="radiogroup" aria-label="Allowance">
          <button type="button" role="radio" aria-checked={f.own} className={cx("chip", f.own && "sel")} onClick={() => up("own", true)}>Its own allowance</button>
          <button type="button" role="radio" aria-checked={!f.own} className={cx("chip", !f.own && "sel")} onClick={() => up("own", false)}>Uses the shared yearly balance</button>
        </div>
        {f.own ? (
          <div className="row" style={{ gap: 8, marginTop: 8 }}>
            <input className="in" style={{ width: 96, flex: "none" }} inputMode="decimal" aria-label="Days" value={f.quotaDays} onChange={(e) => up("quotaDays", e.target.value.replace(/[^0-9.]/g, ""))} placeholder="Days" />
            <select className="in" aria-label="How often" value={f.frequency} onChange={(e) => up("frequency", e.target.value as Frequency)}>
              {LEAVE_FREQUENCIES.map((k) => <option key={k} value={k}>{LEAVE_FREQUENCY_LABELS[k]}</option>)}
            </select>
          </div>
        ) : (
          <p className="hint">Takes days from the same 24-a-year balance as Casual and Sick.</p>
        )}
        {f.own && <p className="hint">Unused days lapse at the end of each period. Periods follow the April–March leave year.</p>}
      </div>

      <div className="f">
        <p className="fl">Employment type <span className="req" aria-hidden="true">*</span></p>
        <div className="r8 wrap">
          {EMPLOYMENT_TYPES.map((e) => {
            const on = f.employmentTypes.includes(e);
            return (
              <button key={e} type="button" aria-pressed={on} className={cx("chip", on && "sel")} onClick={() => up("employmentTypes", on ? f.employmentTypes.filter((x) => x !== e) : [...f.employmentTypes, e])}>
                {on && <Icon name="check" size="s" />}{EMPLOYMENT_LABELS[e]}
              </button>
            );
          })}
        </div>
      </div>

      <div className="f">
        <p className="fl">Who can take it</p>
        <div className="r8 wrap" role="radiogroup" aria-label="Gender">
          {([["", "Everyone"], ["female", "Women only"], ["male", "Men only"]] as const).map(([k, l]) => (
            <button key={k} type="button" role="radio" aria-checked={f.gender === k} className={cx("chip", f.gender === k && "sel")} onClick={() => up("gender", k)}>{l}</button>
          ))}
        </div>
        <label className="r8" style={{ cursor: "pointer", marginTop: 8 }}>
          <input type="checkbox" checked={f.afterProbation} onChange={(e) => up("afterProbation", e.target.checked)} />
          <span className="p">Only after probation ends</span>
        </label>
      </div>

      <div className="row" style={{ gap: 8, alignItems: "flex-start" }}>
        <Field label="Minimum notice (days)" htmlFor="lt-notice" hint="0 = can be applied for the same day.">
          <input id="lt-notice" className="in" inputMode="numeric" value={f.noticeDays} onChange={(e) => up("noticeDays", e.target.value.replace(/\D/g, ""))} />
        </Field>
        <Field label="Most days per request" htmlFor="lt-max" hint="Empty = no limit.">
          <input id="lt-max" className="in" inputMode="numeric" value={f.maxDays} onChange={(e) => up("maxDays", e.target.value.replace(/\D/g, ""))} placeholder="No limit" />
        </Field>
      </div>
      <div className="row" style={{ gap: 8, alignItems: "flex-start" }}>
        <Field label="Certificate needed after (days)" htmlFor="lt-doc" hint="Empty = never.">
          <input id="lt-doc" className="in" inputMode="numeric" value={f.documentAfterDays} onChange={(e) => up("documentAfterDays", e.target.value.replace(/\D/g, ""))} placeholder="Never" />
        </Field>
        <div className="f" style={{ flex: 1 }}>
          <p className="fl">Half days</p>
          <label className="r8" style={{ cursor: "pointer", minHeight: 48 }}>
            <input type="checkbox" checked={f.halfDayAllowed} onChange={(e) => up("halfDayAllowed", e.target.checked)} />
            <span className="p">Allow half days</span>
          </label>
        </div>
      </div>
      {type && (
        <label className="r8" style={{ cursor: "pointer" }}>
          <input type="checkbox" checked={f.active} onChange={(e) => up("active", e.target.checked)} />
          <span className="p">Turned on (people can apply for it)</span>
        </label>
      )}

      <ErrorText error={save.error ?? del.error} />
      {problem && <p className="hint"><Icon name="info" size="s" />{problem}</p>}
      <button className="btn busy" disabled={Boolean(problem) || save.isPending} onClick={() => save.mutate()}>
        {save.isPending ? <Spinner white /> : <Icon name="check" />}{type ? "Save changes" : "Add leave type"}
      </button>
      {type && (confirmDelete ? (
        <div className="r8" style={{ gap: 8 }}>
          <button className="btn sec" style={{ flex: 1 }} onClick={() => setConfirmDelete(false)}>Keep it</button>
          <button className="btn danger" style={{ flex: 1 }} disabled={del.isPending} onClick={() => del.mutate()}>{del.isPending ? <Spinner white /> : <Icon name="trash" />}Yes, delete</button>
        </div>
      ) : (
        <button className="btn sec" style={{ color: "var(--coral-ink)" }} onClick={() => setConfirmDelete(true)}><Icon name="trash" />Delete {type.name}</button>
      ))}
    </Sheet>
  );
}
