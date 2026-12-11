// Apply leave (design: E06) — one screen: type, dates (picked on a calendar sheet), duration, reason.
// The server quotes every change, so the rules shown here are the rules it enforces.
import { leaveName } from "@venxr/shared/src/leave";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { addDays, eachDate, isWeekend, shortDate } from "@venxr/shared/src/dates";
import { api, ApiError } from "../lib/api";
import { useMe } from "../lib/auth";
import { dayRange, days } from "../lib/format";
import { formWithFile, shrinkImage } from "../lib/image";
import { Banner, ErrorState, Field, Icon, MonthGrid, PhotoOrFile, Sheet, Skeleton, Spinner, TopBar, cx, useToast } from "../components/kit";

export interface LeaveType {
  id: string;
  code: string;
  name: string;
  noticeDays: number;
  maxDays: number | null;
  halfDayAllowed: boolean;
  documentAfterDays: number | null;
  backdateDays: number;
  /** Set when the type has its own allowance instead of the shared balance. */
  own?: { left: number; used: number; of: number; word: string; periodEnd: string } | null;
  unpaid?: boolean;
  noticeFromDays?: number;
}
export interface Overview {
  today: string;
  types: LeaveType[];
  balance: { credited: number; carriedOver: number; used: number; adjustments: number; balance: number; held: number; available: number; yearStart: string; yearEnd: string };
  holidays: { date: string; name: string }[];
}
type Half = "none" | "first" | "second";

export default function ApplyLeave() {
  const overview = useQuery({ queryKey: ["leave-overview"], queryFn: () => api<Overview>("/leave/overview") });
  return (
    <>
      <TopBar title="Apply leave" back />
      {overview.isPending ? (
        <main className="bd">
          <Skeleton w="40%" h={24} />
          <div className="r8"><Skeleton w={120} h={40} round /><Skeleton w={120} h={40} round /></div>
          <Skeleton h={56} /><Skeleton h={56} /><Skeleton h={88} />
        </main>
      ) : overview.error ? (
        <main className="bd"><ErrorState title="Couldn't load leave types" onRetry={() => overview.refetch()} /></main>
      ) : (
        <LeaveForm overview={overview.data} />
      )}
    </>
  );
}

function LeaveForm({ overview }: { overview: Overview }) {
  const me = useMe();
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const types = useMemo(() => [...overview.types].sort((a, b) => (a.code === "casual" ? -1 : b.code === "casual" ? 1 : a.name.localeCompare(b.name))), [overview.types]);
  const [typeId, setTypeId] = useState(types[0]?.id ?? "");
  const type = types.find((t) => t.id === typeId);
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [half, setHalf] = useState<Half>("none");
  const [reason, setReason] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [picking, setPicking] = useState(false);
  // Who covers a manager's approvals while they're away (design E13: "Who approves while you're away?").
  const [cover, setCover] = useState<"manager" | "hr">("manager");
  const routing = useQuery({
    queryKey: ["leave-routing"],
    queryFn: () => api<{ approverName: string | null; toHR: boolean; managerName: string | null; managerAwayUntil: string | null; isManager: boolean; waitingForMe: number }>("/leave/routing"),
    staleTime: 60_000,
  });
  const rt = routing.data;

  const earliest = type ? ((type.noticeDays > 0 && (type.noticeFromDays ?? 1) <= 1) ? addDays(overview.today, type.noticeDays) : addDays(overview.today, -type.backdateDays)) : overview.today;
  // Changing the type can make the picked dates invalid; clear them so the person picks again.
  useEffect(() => {
    if (start && start < earliest) {
      setStart("");
      setEnd("");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typeId]);

  const single = Boolean(start) && start === end;
  const effectiveHalf: Half = single && type?.halfDayAllowed ? half : "none";
  const quote = useQuery({
    queryKey: ["quote", typeId, start, end, effectiveHalf],
    queryFn: () => api<{ days: number; available: number; after: number; documentRequired: boolean }>("/leave/quote", { body: { leaveTypeId: typeId, startDate: start, endDate: end, half: effectiveHalf } }),
    enabled: Boolean(typeId && start && end),
    retry: false,
  });

  const submit = useMutation({
    mutationFn: async () => {
      const r = await api<{ id: string; documentRequired: boolean }>("/leave", { body: { leaveTypeId: typeId, startDate: start, endDate: end, half: effectiveHalf, reason: reason.trim(), ...(rt?.isManager && effectiveHalf === "none" ? { cover } : {}) } });
      if (file) {
        // The request is saved first; a failed upload can be retried from My requests.
        try {
          const blob = file.type === "application/pdf" ? file : await shrinkImage(file, 1600);
          await api(`/leave/${r.id}/document`, { form: formWithFile(blob, file.type === "application/pdf" ? "certificate.pdf" : "certificate.jpg") });
        } catch {
          return { ...r, uploadFailed: true };
        }
      }
      return { ...r, uploadFailed: false };
    },
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["leave-mine"] });
      qc.invalidateQueries({ queryKey: ["leave-overview"] });
      toast({
        text: r.uploadFailed
          ? "Request sent. The certificate didn't upload. Add it from My requests."
          : r.documentRequired && !file
            ? "Request sent. Add the certificate within 2 days."
            : `Request sent to ${rt ? (rt.approverName?.split(" ")[0] ?? "HR") : me.managerName?.split(" ")[0] ?? "HR"}`,
        tone: r.uploadFailed ? "info" : "ok",
        wide: true,
      });
      navigate("/requests", { replace: true });
    },
  });

  const quoteError = quote.error instanceof ApiError ? quote.error : null;
  const datesError = quoteError && ["NOTICE", "TOO_LATE", "TOO_LONG", "OVERLAP", "DAY_CLASH", "NO_WORKING_DAYS", "CROSSES_YEAR_END", "BEFORE_JOINING", "BAD_DATES"].includes(quoteError.code);
  const approverFirst = rt ? (rt.toHR ? "HR" : rt.approverName?.split(" ")[0]) : me.managerName?.split(" ")[0] ?? "HR";
  const approver = `Send to ${approverFirst ?? "HR"}`;
  const blocker = !start
    ? "Pick your dates to continue"
    : quoteError
      ? datesError
        ? "Fix the dates to continue"
        : quoteError.message
      : reason.trim().length < 3
        ? "Add a reason to continue"
        : null;

  return (
    <>
      <main className="bd">
        {rt?.managerAwayUntil && (
          <Banner tone="info" icon="info" role="status">
            <p className="p">
              <span className="b">{rt.managerName?.split(" ")[0]} is on leave until {shortDate(rt.managerAwayUntil)}.</span>{" "}
              This goes to {rt.toHR ? "HR" : rt.approverName}, who covers for them.
            </p>
          </Banner>
        )}
        <section className="col" style={{ gap: 8 }} aria-labelledby="lt">
          <h2 id="lt" className="fl">Leave type<span className="req" aria-hidden="true">*</span></h2>
          <div className="r8 wrap" role="radiogroup" aria-labelledby="lt">
            {types.map((t) => (
              <button key={t.id} role="radio" aria-checked={t.id === typeId} className={cx("chip", t.id === typeId && "sel")} onClick={() => setTypeId(t.id)}>
                {t.name}
              </button>
            ))}
            {/* Women's health: 2 WFH days a month for women only, today only, no approval. Not shown to men. */}
            {me.gender === "female" && (
              <button className="chip" onClick={() => navigate("/wfh?kind=wh_wfh")}><Icon name="heart" size="s" />Women's health</button>
            )}
          </div>
          <p className="hint">
            {type?.unpaid
              ? "No balance. Only while on probation or once your earned leave is used up; salary is deducted."
              : type?.own
              ? `${type.own.left} of ${type.own.of} ${type.name} ${type.own.of === 1 ? "day" : "days"} left ${type.own.word}. Unused days don't carry over.`
              : (() => {
                  const shared = types.filter((t) => !t.own && !t.unpaid);
                  return `${overview.balance.available} ${overview.balance.available === 1 ? "day" : "days"} available.${shared.length > 1 ? ` ${shared.map((t) => t.name).join(" and ")} share one balance.` : ""}`;
                })()}
          </p>
        </section>

        <div className="row" style={{ gap: 16 }}>
          {(["From", "To"] as const).map((label) => {
            const value = label === "From" ? start : end;
            return (
              <div className="f" style={{ flex: 1 }} key={label}>
                <span className="fl">{label}<span className="req" aria-hidden="true">*</span></span>
                <button className={cx("in", !value && "ph-t", datesError && "err")} onClick={() => setPicking(true)} aria-label={`${label} date${value ? `: ${shortDate(value)}` : ""}. Pick dates`}>
                  {value ? shortDate(value) : "Pick"}
                  <Icon name="cal" />
                </button>
              </div>
            );
          })}
        </div>
        {datesError && <p className="errt" role="alert" style={{ marginTop: -8 }}><Icon name="warn" size="s" />{quoteError!.message}</p>}
        {type && type.noticeDays > 0 && !datesError && (
          <p className="hint" style={{ marginTop: -8 }}>{(type.noticeFromDays ?? 1) > 1 ? `${type.name} of ${type.noticeFromDays}+ days needs ${type.noticeDays} days' notice.` : `${type.name} needs ${type.noticeDays} days' notice. Earliest: ${shortDate(earliest)}.`}</p>
        )}

        {single && type?.halfDayAllowed && (
          <div className="f">
            <span className="fl">Duration</span>
            <div className="seg" role="radiogroup" aria-label="Duration">
              {([["none", "Full day"], ["first", "10:00–2:30"], ["second", "2:30–7:00"]] as const).map(([v, l]) => (
                <button key={v} role="radio" aria-checked={half === v} className={half === v ? "on" : ""} onClick={() => setHalf(v)}>{l}</button>
              ))}
            </div>
          </div>
        )}

        {rt?.isManager && effectiveHalf === "none" && (
          <section className="col" style={{ gap: 8 }} aria-labelledby="cv">
            <h2 id="cv" className="fl">Who approves your team while you're away?</h2>
            {rt.managerName ? (
              <div className="seg" role="radiogroup" aria-labelledby="cv">
                {([["manager", rt.managerName.split(" ")[0]], ["hr", "HR"]] as const).map(([v, l]) => (
                  <button key={v} role="radio" aria-checked={cover === v} className={cover === v ? "on" : ""} onClick={() => setCover(v)}>{l}</button>
                ))}
              </div>
            ) : null}
            <p className="hint">Their requests go to {cover === "hr" || !rt.managerName ? "HR" : rt.managerName.split(" ")[0]} on the days you're on leave, then come back to you.</p>
            {rt.waitingForMe > 0 && (
              <Banner tone="warn" icon="warn">
                <p className="p"><span className="b">{rt.waitingForMe} {rt.waitingForMe === 1 ? "request is" : "requests are"} waiting for you.</span> Decide {rt.waitingForMe === 1 ? "it" : "them"} before you go, or {rt.waitingForMe === 1 ? "it moves" : "they move"} to your cover once your leave starts.</p>
                <Link to="/approvals" className="btn sm sec" style={{ alignSelf: "flex-start" }}>Open approvals</Link>
              </Banner>
            )}
          </section>
        )}

        <Field label="Reason" required htmlFor="reason" hint={`${approverFirst ?? "Your manager"} sees this.`}>
          <textarea id="reason" className="in" maxLength={500} placeholder="Family function in Jaipur" value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>

        {quote.data?.documentRequired && (
          <div className="f">
            <span className="fl">Medical certificate</span>
            <PhotoOrFile file={file} onFile={setFile} />
            <p className="hint"><Icon name="info" size="s" />Needed for {leaveName(type?.name ?? "")} longer than {type?.documentAfterDays} days. You can also add it within 2 days from My requests.</p>
          </div>
        )}

        {quote.data && (
          <Banner tone="info" role="status">
            <p className="p">
              <span className="b">This uses {days(quote.data.days)}.</span> {quote.data.after} left after approval. Until then, {days(quote.data.days)} {quote.data.days === 1 ? "shows" : "show"} as held.
            </p>
          </Banner>
        )}
        {quoteError?.code === "TOO_LONG" && (
          <Banner tone="bad" icon="warn" role="status">
            <p className="p"><span className="b">Pick {type?.maxDays} {type?.maxDays === 1 ? "day" : "days"} or fewer.</span> For a longer break, send two requests or talk to your manager.</p>
          </Banner>
        )}
        {(quoteError?.code === "OVERLAP" || quoteError?.code === "DAY_CLASH") && (
          <Banner tone="bad" icon="warn" role="status">
            <p className="p"><span className="b">These dates are taken.</span> Pick another date, or cancel the other request first from My requests.</p>
          </Banner>
        )}
        {quoteError && !datesError && <Banner tone="bad" role="alert"><p className="p">{quoteError.message}</p></Banner>}
        {submit.error && <Banner tone="bad" role="alert"><p className="p">{submit.error.message}</p></Banner>}
      </main>

      <footer className="foot">
        {blocker && start && <p className="errt" style={{ justifyContent: "center" }}><Icon name="warn" size="s" />{blocker}</p>}
        <button className="btn busy" disabled={Boolean(blocker) || quote.isFetching || submit.isPending} onClick={() => submit.mutate()}>
          {submit.isPending ? <><Spinner white />Sending…</> : approver}
        </button>
      </footer>

      {picking && (
        <DatePicker
          today={overview.today}
          earliest={earliest}
          holidays={overview.holidays}
          type={type}
          start={start}
          end={end}
          onClose={() => setPicking(false)}
          onUse={(s, e) => {
            setStart(s);
            setEnd(e);
            setHalf("none");
            setPicking(false);
          }}
        />
      )}
    </>
  );
}

/** "Pick dates" sheet: tap the first day, then the last. Days before the earliest allowed date are crossed out. */
function DatePicker({
  today,
  earliest,
  holidays,
  type,
  start,
  end,
  onClose,
  onUse,
}: {
  today: string;
  earliest: string;
  holidays: { date: string; name: string }[];
  type: LeaveType | undefined;
  start: string;
  end: string;
  onClose: () => void;
  onUse: (start: string, end: string) => void;
}) {
  const [a, setA] = useState(start);
  const [b, setB] = useState(end);
  const [month, setMonth] = useState((start || (earliest > today ? earliest : today)).slice(0, 7));
  const holidaySet = useMemo(() => new Set(holidays.map((h) => h.date)), [holidays]);
  const count = a && b ? eachDate(a, b).filter((d) => !isWeekend(d) && !holidaySet.has(d)).length : 0;

  function tap(d: string) {
    if (!a || (a && b)) {
      setA(d);
      setB("");
    } else if (d < a) {
      setA(d);
    } else {
      setB(d);
    }
  }
  const lo = a;
  const hi = b || a;
  return (
    <Sheet title="Pick dates" onClose={onClose}>
      <MonthGrid
        month={month}
        onMonth={setMonth}
        minMonth={(earliest < today ? earliest : today).slice(0, 7)}
        cell={(d, day) => {
          const past = d < earliest;
          const off = isWeekend(d) || holidaySet.has(d);
          const sel = lo && d >= lo && d <= hi;
          return (
            <button
              className={cx("d", past && "past", !past && off && "off", d === today && "today", sel && "sel")}
              disabled={past}
              aria-pressed={Boolean(sel)}
              aria-label={`${shortDate(d)}${holidaySet.has(d) ? `, ${holidays.find((h) => h.date === d)?.name}` : ""}${past ? ", not available" : ""}`}
              onClick={() => tap(d)}
            >
              {day}
            </button>
          );
        }}
      />
      <p className="hint">
        <Icon name="info" size="s" />
        {type && type.noticeDays > 0 && (type.noticeFromDays ?? 1) <= 1 ? `${type.name} needs ${type.noticeDays} days' notice. Earliest: ${shortDate(earliest)}.` : "Tap the first day, then the last. Weekends and holidays aren't counted."}
      </p>
      <button className="btn" disabled={!a} onClick={() => onUse(a, b || a)}>
        {a ? `Use ${dayRange(a, b || a).replace(/^\w+ /, "").replace(/ to \w+ /, " to ")} · ${days(count || (b ? 0 : isWeekend(a) || holidaySet.has(a) ? 0 : 1))}` : "Pick a day"}
      </button>
    </Sheet>
  );
}
