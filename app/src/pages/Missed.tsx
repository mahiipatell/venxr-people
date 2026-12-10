// Missed check-out (design: E03 form). The employee says when they left; HR approves.
import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { clock, dayTitle } from "../lib/format";
import { Banner, EmptyState, Field, Icon, Skeleton, Spinner, TopBar, cx, useToast } from "../components/kit";
import type { Today } from "./Home";

const REASONS = ["Forgot to check out", "Phone died", "Left from client site", "Other"];
const HOURS = Array.from({ length: 12 }, (_, i) => i + 1);
const MINUTES = [0, 15, 30, 45];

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
        <section className="card" style={{ flexDirection: "row", alignItems: "center", gap: 16, padding: 16 }}>
          <span className="ico m wait" style={{ background: "var(--amber-bg)" }}><Icon name="clock" /></span>
          <div className="col" style={{ gap: 0 }}>
            <p className="p b">{dayTitle(day.workDate)}</p>
            <p className="s">Checked in at {clock(day.inAt)} · no check-out</p>
          </div>
        </section>

        <div className="f">
          <span className="fl" id="tl">When did you leave?<span className="req" aria-hidden="true">*</span></span>
          <div className="row" style={{ gap: 8 }} role="group" aria-labelledby="tl">
            <select className="in" aria-label="Hour" value={hour} onChange={(e) => setHour(Number(e.target.value))}>
              {HOURS.map((h) => <option key={h} value={h}>{h}</option>)}
            </select>
            <select className="in" aria-label="Minute" value={minute} onChange={(e) => setMinute(Number(e.target.value))}>
              {MINUTES.map((m) => <option key={m} value={m}>{String(m).padStart(2, "0")}</option>)}
            </select>
            <div className="seg" style={{ flex: "none", padding: 4 }} role="radiogroup" aria-label="AM or PM">
              <button role="radio" aria-checked={!pm} className={!pm ? "on" : ""} onClick={() => setPm(false)}>AM</button>
              <button role="radio" aria-checked={pm} className={pm ? "on" : ""} onClick={() => setPm(true)}>PM</button>
            </div>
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

        <Field label={reason === "Other" ? "Note" : "Note (optional)"} required={reason === "Other"} htmlFor="note">
          <input id="note" className="in" maxLength={300} placeholder="Left at 6:30 after the client call" value={note} onChange={(e) => setNote(e.target.value)} />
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
