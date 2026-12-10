// Expense claims (brief M5): claim with a receipt photo, follow Submitted → Approved → Paid,
// and (Finance/HR) see every claim by month and status with a CSV export.
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { EXPENSE_CATEGORIES } from "@venxr/shared/src/schemas";
import { api, ApiError, downloadCsv } from "../lib/api";
import { useMe } from "../lib/auth";
import { shrinkImage } from "../lib/image";
import { longYearDate, todayIST } from "../lib/format";
import { EmptyState, ErrorState, ErrorText, Field, Icon, Sheet, Skeleton, Spinner, Status, TopBar, cx, useToast } from "../components/kit";
import { API_URL } from "../lib/api";

export const inr = (n: number) => `₹${n.toLocaleString("en-IN", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
const STATUS: Record<string, ["ok" | "bad" | "wait" | "nav" | "gry", string]> = {
  submitted: ["wait", "Submitted"],
  approved: ["nav", "Approved"],
  paid: ["ok", "Paid"],
  rejected: ["bad", "Rejected"],
  cancelled: ["gry", "Cancelled"],
};

export default function Expenses() {
  const me = useMe();
  const [tab, setTab] = useState<"mine" | "all">("mine");
  const [claiming, setClaiming] = useState(false);
  const finance = me.isHR || me.isFinance;
  return (
    <>
      <TopBar title="Expenses" sub="Claim it, track it, get paid" back />
      <main className="bd">
        {finance && (
          <div className="seg" role="tablist" aria-label="Claims">
            <button role="tab" aria-selected={tab === "mine"} className={cx(tab === "mine" && "on")} onClick={() => setTab("mine")}>My claims</button>
            <button role="tab" aria-selected={tab === "all"} className={cx(tab === "all" && "on")} onClick={() => setTab("all")}>All claims</button>
          </div>
        )}
        {tab === "mine" ? (
          <>
            <button className="btn" onClick={() => setClaiming(true)}><Icon name="plus" />New claim</button>
            <MyClaims />
          </>
        ) : (
          <AllClaims compact />
        )}
      </main>
      {claiming && <ClaimSheet onClose={() => setClaiming(false)} />}
    </>
  );
}

function MyClaims() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["expenses", "mine"], queryFn: () => api<{ claims: any[] }>("/expenses/mine") });
  const cancel = useMutation({
    mutationFn: (id: string) => api(`/expenses/${id}/cancel`, { body: {} }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["expenses"] }); toast({ text: "Claim cancelled" }); },
  });
  if (q.isPending) return <><Skeleton h={140} /><Skeleton h={140} /></>;
  if (q.error) return <ErrorState title="Couldn't load your claims" onRetry={() => q.refetch()} />;
  if (q.data.claims.length === 0) return <EmptyState icon="wallet" title="No claims yet" body="Spent money on travel, a client meeting or supplies? Claim it here with a photo of the receipt." />;
  return (
    <div className="list">
      {q.data.claims.map((c) => (
        <article key={c.id} className="card" style={{ gap: 12, padding: 16 }}>
          <div className="row" style={{ alignItems: "flex-start" }}>
            <span className="ico" style={{ width: 40, height: 40 }}><Icon name="wallet" /></span>
            <div className="col" style={{ gap: 0, flex: 1, minWidth: 0 }}>
              <h3 className="t3" style={{ fontWeight: 700 }}>{inr(c.amount)} · {c.category}</h3>
              <p className="s">{longYearDate(String(c.spentOn).slice(0, 10))} · {c.description}</p>
            </div>
            <Status tone={STATUS[c.status]![0]}>{STATUS[c.status]![1]}</Status>
          </div>
          {c.status !== "cancelled" && <Tracker c={c} />}
          {c.status === "rejected" && <p className="quote">“{c.rejectReason}” · {c.rejectedByName}</p>}
          <div className="r8 sp">
            {c.receiptUrl ? <a className="lnk" href={`${API_URL}${c.receiptUrl}`} target="_blank" rel="noreferrer">See receipt</a> : <span />}
            {c.status === "submitted" && <button className="btn sm sec" disabled={cancel.isPending} onClick={() => cancel.mutate(c.id)}>Cancel claim</button>}
          </div>
        </article>
      ))}
    </div>
  );
}

/** Submitted → Approved → Paid, with who did each step. */
function Tracker({ c }: { c: any }) {
  const steps = [
    { label: "Submitted", done: true, sub: longYearDate(String(c.createdAt).slice(0, 10)) },
    { label: "Approved", done: Boolean(c.approvedAt), sub: c.approvedByName ?? (c.status === "submitted" ? (c.approverName ? `Waiting for ${c.approverName.split(" ")[0]}` : "Waiting for HR") : "") },
    { label: "Paid", done: Boolean(c.paidAt), sub: c.paidAt ? (c.paymentRef ? `Ref ${c.paymentRef}` : longYearDate(String(c.paidAt).slice(0, 10))) : c.status === "approved" ? "Finance pays next" : "" },
  ];
  const rejectedAt = c.status === "rejected" ? (c.approvedAt ? 2 : 1) : -1;
  return (
    <ol className="track" aria-label="Claim progress">
      {steps.map((s, i) => (
        <li key={s.label} className={cx(s.done && "done", i === rejectedAt && "bad")}>
          <span className="dotx" aria-hidden="true">{i === rejectedAt ? <Icon name="x" size="s" /> : s.done ? <Icon name="check" size="s" /> : null}</span>
          <span className="col" style={{ gap: 0 }}>
            <span className="s b">{i === rejectedAt ? "Rejected" : s.label}</span>
            {s.sub && i !== rejectedAt && <span className="s">{s.sub}</span>}
          </span>
        </li>
      ))}
    </ol>
  );
}

function ClaimSheet({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const me = useMe();
  const [category, setCategory] = useState<string>("");
  const [amount, setAmount] = useState("");
  const [spentOn, setSpentOn] = useState(todayIST());
  const [description, setDescription] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [key] = useState(() => crypto.randomUUID());
  const send = useMutation({
    mutationFn: async () => {
      const form = new FormData();
      const blob = file!.type.startsWith("image/") ? await shrinkImage(file!, 2000, 0.85) : file!;
      form.append("receipt", blob, file!.name.replace(/\.(heic|heif)$/i, ".jpg"));
      form.append("category", category);
      form.append("amount", amount);
      form.append("spentOn", spentOn);
      form.append("description", description.trim());
      return api<any>("/expenses", { form, idempotencyKey: key });
    },
    onSuccess: (c) => {
      qc.invalidateQueries({ queryKey: ["expenses"] });
      toast({ text: `Claim for ${inr(c.amount)} sent to ${me.managerName ? me.managerName.split(" ")[0] : "HR"}`, wide: true });
      onClose();
    },
  });
  const err = send.error instanceof ApiError ? send.error : null;
  const n = Number(amount);
  const amountOk = amount !== "" && n > 0 && n <= 1_000_000 && /^\d+(\.\d{1,2})?$/.test(amount);
  const ready = category && amountOk && spentOn && spentOn <= todayIST() && description.trim().length >= 3 && file;
  return (
    <Sheet title="New claim" onClose={onClose}>
      <form className="col" style={{ gap: 16, maxHeight: "72vh", overflow: "auto" }} onSubmit={(e) => { e.preventDefault(); if (ready) send.mutate(); }}>
        <div className="f">
          <p className="fl" id="ec">Category <span className="req" aria-hidden="true">*</span></p>
          <div className="r8 wrap" role="radiogroup" aria-labelledby="ec">
            {EXPENSE_CATEGORIES.map((c) => (
              <button type="button" key={c} role="radio" aria-checked={category === c} className={cx("chip", category === c && "sel")} onClick={() => setCategory(c)}>{c}</button>
            ))}
          </div>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <Field label="Amount (₹)" required htmlFor="ea">
            <input id="ea" className={cx("in", amount !== "" && !amountOk && "err")} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))} placeholder="e.g. 450" />
          </Field>
          <Field label="Date spent" required htmlFor="ed">
            <input id="ed" type="date" className="in" max={todayIST()} value={spentOn} onChange={(e) => setSpentOn(e.target.value)} />
          </Field>
        </div>
        <Field label="What was it for" required htmlFor="ew">
          <input id="ew" className="in" value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} placeholder="e.g. Cab to the client office in Baner" />
        </Field>
        <Field label="Receipt" required htmlFor="er" hint="A photo or a PDF. Only you, your manager, Finance and HR can see it.">
          <label className="in" style={{ borderStyle: "dashed", justifyContent: "center", gap: 8, cursor: "pointer" }}>
            <input id="er" type="file" accept="image/*,application/pdf" className="sr" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            <Icon name={file ? "file" : "camera"} size="s" />
            <span className="b">{file ? file.name : "Take a photo or choose a file"}</span>
          </label>
        </Field>
        {err && <ErrorText error={err} />}
        <button className="btn" disabled={!ready || send.isPending}>{send.isPending ? <Spinner white /> : <Icon name="check" />}Send claim{amountOk ? ` · ${inr(n)}` : ""}</button>
      </form>
    </Sheet>
  );
}

/** Finance / HR: every claim by month and status, totals and CSV. */
export function AllClaims({ compact }: { compact?: boolean }) {
  const [month, setMonth] = useState(todayIST().slice(0, 7));
  const [status, setStatus] = useState("");
  const q = useQuery({
    queryKey: ["expenses", "all", month, status],
    queryFn: () => api<{ claims: any[]; totals: { count: number; amount: number; toPay: number } }>(`/expenses/all?month=${month}&status=${status}`),
  });
  return (
    <section className="col" style={{ gap: 16 }}>
      <div className="row wrap" style={{ gap: 8 }}>
        <input type="month" className="in" style={{ width: compact ? "100%" : 200 }} aria-label="Month" value={month} onChange={(e) => setMonth(e.target.value)} />
        <select className="in" style={{ width: compact ? "100%" : 200 }} aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All statuses</option>
          {Object.entries(STATUS).map(([k, [, l]]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <button className="btn sec sm" onClick={() => downloadCsv(`/expenses/all.csv?month=${month}&status=${status}`, `venxr-expenses-${month}${status ? `-${status}` : ""}.csv`)}><Icon name="download" size="s" />Export CSV</button>
      </div>
      {q.isPending ? <Skeleton h={200} /> : q.error ? <ErrorState title="Couldn't load claims" onRetry={() => q.refetch()} /> : (
        <>
          <div className="row" style={{ gap: 8 }}>
            <div className="tile" style={{ flex: 1, gap: 0 }}><span className="n">{q.data.totals.count}</span><span className="s">claims</span></div>
            <div className="tile" style={{ flex: 1, gap: 0 }}><span className="n">{inr(q.data.totals.amount)}</span><span className="s">total</span></div>
            <div className="tile" style={{ flex: 1, gap: 0 }}><span className="n">{inr(q.data.totals.toPay)}</span><span className="s">to pay</span></div>
          </div>
          {q.data.claims.length === 0 ? <EmptyState icon="wallet" title="No claims" body="Nothing matches this month and status." /> : (
            <div className="list">
              {q.data.claims.map((c) => (
                <div key={c.id} className="li" style={{ padding: "12px 16px", alignItems: "flex-start" }}>
                  <span className="col" style={{ gap: 0, flex: 1, minWidth: 0 }}>
                    <span className="p b">{c.userName} · {inr(c.amount)}</span>
                    <span className="s">{c.category} · {longYearDate(String(c.spentOn).slice(0, 10))} · {c.description}</span>
                    {c.receiptUrl && <a className="lnk" style={{ fontSize: 12 }} href={`${API_URL}${c.receiptUrl}`} target="_blank" rel="noreferrer">Receipt</a>}
                  </span>
                  <Status tone={STATUS[c.status]![0]}>{STATUS[c.status]![1]}</Status>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );
}

/** Approvals inbox card: approve/reject a submitted claim, or pay/reject an approved one. */
export function ExpenseCard({ c }: { c: any }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [mode, setMode] = useState<"" | "reject" | "pay">("");
  const [text, setText] = useState("");
  const act = useMutation({
    mutationFn: (action: "approve" | "reject" | "pay") =>
      api(`/expenses/${c.id}/${action}`, { body: action === "reject" ? { comment: text.trim() } : action === "pay" ? { reference: text.trim() } : {} }),
    onSuccess: (_r, action) => {
      qc.invalidateQueries({ queryKey: ["expenses"] });
      toast({ text: action === "approve" ? `Approved ${inr(c.amount)} for ${c.userName.split(" ")[0]}. Finance pays next.` : action === "pay" ? `Marked ${inr(c.amount)} paid` : "Claim rejected. They've been told.", wide: true });
    },
  });
  const toPay = c.status === "approved";
  return (
    <article className="card" style={{ gap: 12, padding: 16 }}>
      <div className="row" style={{ alignItems: "flex-start" }}>
        <span className="ico" style={{ width: 40, height: 40 }}><Icon name="wallet" /></span>
        <div className="col" style={{ gap: 0, flex: 1, minWidth: 0 }}>
          <h3 className="t3" style={{ fontWeight: 700 }}>{c.userName} · {inr(c.amount)}</h3>
          <p className="s">{c.category} · {longYearDate(String(c.spentOn).slice(0, 10))}</p>
          <p className="s">{toPay ? `Approved by ${c.approvedByName}. Ready to pay.` : c.hrQueue ? "No manager, so HR approves" : "Expense claim"}</p>
        </div>
        <Status tone={toPay ? "nav" : "wait"}>{toPay ? "To pay" : "Expense"}</Status>
      </div>
      <p className="quote">“{c.description}”</p>
      {c.receiptUrl && <a className="lnk" href={`${API_URL}${c.receiptUrl}`} target="_blank" rel="noreferrer">See receipt</a>}
      {mode ? (
        <div className="col" style={{ gap: 8 }}>
          <input className="in" value={text} onChange={(e) => setText(e.target.value)} placeholder={mode === "reject" ? "Why? They'll see this." : "Payment reference (optional), e.g. UTR number"} autoFocus />
          <div className="row" style={{ gap: 8 }}>
            <button className="btn sm sec" style={{ flex: 1 }} onClick={() => { setMode(""); setText(""); }}>Back</button>
            {mode === "reject"
              ? <button className="btn sm danger" style={{ flex: 1 }} disabled={text.trim().length < 3 || act.isPending} onClick={() => act.mutate("reject")}>Reject</button>
              : <button className="btn sm ok" style={{ flex: 1 }} disabled={act.isPending} onClick={() => act.mutate("pay")}>Mark paid</button>}
          </div>
        </div>
      ) : (
        <div className="row" style={{ gap: 8 }}>
          <button className="btn sm no" style={{ flex: 1 }} onClick={() => setMode("reject")}><Icon name="x" size="s" />Reject</button>
          {toPay
            ? <button className="btn sm ok" style={{ flex: 1 }} onClick={() => setMode("pay")}><Icon name="check" size="s" />Mark paid</button>
            : <button className="btn sm ok" style={{ flex: 1 }} disabled={act.isPending} onClick={() => act.mutate("approve")}><Icon name="check" size="s" />Approve</button>}
        </div>
      )}
      {act.error && <p className="errt"><Icon name="warn" size="s" />{act.error.message}</p>}
    </article>
  );
}
