// Missed check-out (design: E03 form). The employee says when they left; HR approves.
import { useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { clock, dayTitle } from "../lib/format";
import { Banner, EmptyState, Field, Icon, Skeleton, Spinner, TopBar, cx, useToast } from "../components/kit";
import type { Today } from "./Home";

const REASONS = ["Forgot to check out", "Phone died", "Left from client site", "Other"];
const HOURS = Array.from({ length: 12 }, (_, i) => i + 1);
const MINUTES = Array.from({ length: 12 }, (_, i) => i * 5);

export default function MissedCheckout() {
  const { id } = useParams();
  const today = useQuery({ queryKey: ["today"], queryFn: () => api<Today>("/attendance/today") });
  const day = today.data?.missedCheckouts.find((m) => m.id === id);
  return (
    <>
      <TopBar title="Missed check-out" sub="Goes to HR for approval" back />
      {today.isPending ? (
        <main className="bd"><Skeleton h={96} /><Skeleton h={160} /><Skeleton h={56} /></main>
      ) : !day ? (
        <main className="bd">
          <EmptyState icon="check" tone="ok" title="Nothing to fix" body="This day is already sorted, or it's older than 3 days. For older days, contact HR." />
        </main>
      ) : (
        <MissedForm day={day} />
      )}
    </>
  );
}

function MissedForm({ day }: { day: { id: string; workDate: string; inAt: string } }) {
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const [hour, setHour] = useState(6);
  const [minute, setMinute] = useState(30);
  const [pm, setPm] = useState(true);
  const [reason, setReason] = useState(REASONS[0]!);
  const [note, setNote] = useState("");

  const h24 = (hour % 12) + (pm ? 12 : 0);
  const outTime = `${String(h24).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  const label = `${hour}:${String(minute).padStart(2, "0")} ${pm ? "PM" : "AM"}`;
  const fullReason = note.trim() ? `${reason}. ${note.trim()}` : reason;

  const send = useMutation({
    mutationFn: () => api(`/attendance/${day.id}/correction`, { body: { outTime, reason: fullReason } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["today"] });
      qc.invalidateQueries({ queryKey: ["my-corrections"] });
      toast({ text: "Sent to HR" });
      navigate("/", { replace: true });
    },
  });

  return (
    <>
      <main className="bd">
        <div className="li" style={{ cursor: "default" }}>
          <Icon name="cal" />
          <div className="col" style={{ gap: 0 }}>
            <p className="t3">{dayTitle(day.workDate)}</p>
            <p className="s">Checked in {clock(day.inAt)}</p>
          </div>
        </div>

        <div className="f">
          <span className="fl" id="tl">What time did you leave?<span className="req" aria-hidden="true">*</span></span>
          <div className="wheelbox" role="group" aria-labelledby="tl">
            <div className="band" aria-hidden="true" />
            <Wheel label="Hour" values={HOURS} value={hour} onChange={setHour} fmt={(v) => String(v)} />
            <Wheel label="Minute" values={MINUTES} value={minute} onChange={setMinute} fmt={(v) => String(v).padStart(2, "0")} />
            <Wheel label="AM or PM" values={[0, 1]} value={pm ? 1 : 0} onChange={(v) => setPm(v === 1)} fmt={(v) => (v ? "PM" : "AM")} />
          </div>
        </div>

        <div className="f">
          <span className="fl" id="rl">Reason<span className="req" aria-hidden="true">*</span></span>
          <div className="r8 wrap" role="radiogroup" aria-labelledby="rl">
            {REASONS.map((r) => (
              <button key={r} role="radio" aria-checked={r === reason} className={cx("chip", r === reason && "sel")} onClick={() => setReason(r)}>{r}</button>
            ))}
          </div>
        </div>

        <Field label={reason === "Other" ? "Note for HR" : "Note for HR (optional)"} required={reason === "Other"} htmlFor="note">
          <textarea id="note" className="in" maxLength={300} placeholder="Anything HR should know" value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        {send.error && <Banner tone="bad" role="alert"><p className="p">{send.error.message}</p></Banner>}
      </main>
      <footer className="foot">
        <button className="btn busy" disabled={send.isPending || (reason === "Other" && note.trim().length < 3)} onClick={() => send.mutate()}>
          {send.isPending ? <><Spinner white />Sending…</> : `Send to HR · ${label}`}
        </button>
        <p className="s" style={{ textAlign: "center" }}>{dayTitle(day.workDate).split(", ")[1]} counts as Incomplete (0 min) until HR approves.</p>
      </footer>
    </>
  );
}

const ROW = 56;

/** Scroll wheel (design: E03 missed check-out form): three rows, the middle one is picked. */
function Wheel({ label, values, value, onChange, fmt }: { label: string; values: number[]; value: number; onChange: (v: number) => void; fmt: (v: number) => string }) {
  const ref = useRef<HTMLDivElement>(null);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => {
    const i = values.indexOf(value);
    if (ref.current && i >= 0) ref.current.scrollTop = i * ROW;
    // Only on first render: after that the wheel drives the value.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const go = (i: number) => {
    const v = values[Math.max(0, Math.min(values.length - 1, i))]!;
    onChange(v);
    ref.current?.scrollTo({ top: values.indexOf(v) * ROW, behavior: "smooth" });
  };
  return (
    <div
      ref={ref}
      className="wheel"
      role="listbox"
      aria-label={label}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
          e.preventDefault();
          go(values.indexOf(value) + (e.key === "ArrowDown" ? 1 : -1));
        }
      }}
      onScroll={() => {
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(() => {
          const v = values[Math.max(0, Math.min(values.length - 1, Math.round((ref.current?.scrollTop ?? 0) / ROW)))]!;
          if (v !== value) onChange(v);
        }, 90);
      }}
    >
      <div className="pad" aria-hidden="true" />
      {values.map((v) => (
        <button key={v} type="button" role="option" aria-selected={v === value} className={v === value ? "on" : undefined} onClick={() => go(values.indexOf(v))}>
          {fmt(v)}
        </button>
      ))}
      <div className="pad" aria-hidden="true" />
    </div>
  );
}
