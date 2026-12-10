// Requests: leave balance, applying for leave / WFH / On duty / women's health days, and history.
import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarPlus, FileUp, HeartPulse, House, Briefcase, Plus, X } from "lucide-react";
import { addDays, isWeekend, shortDate } from "@venxr/shared/src/dates";
import { api, fileUrl } from "../lib/api";
import { useMe } from "../lib/auth";
import { dateRange, days } from "../lib/format";
import { formWithFile, shrinkImage } from "../lib/image";
import { Page } from "../components/Layout";
import { Button, Card, Chip, Empty, ErrorNote, Field, Input, Segmented, Select, Sheet, Skeleton, StatusChip, Textarea, useToast } from "../components/ui";

interface LeaveType {
  id: string;
  code: string;
  name: string;
  noticeDays: number;
  maxDays: number | null;
  halfDayAllowed: boolean;
  documentAfterDays: number | null;
  backdateDays: number;
}
interface Overview {
  today: string;
  types: LeaveType[];
  balance: { credited: number; carriedOver: number; used: number; adjustments: number; balance: number; held: number; available: number; yearStart: string; yearEnd: string };
  holidays: { date: string; name: string }[];
}
type DayKind = "wfh" | "wh_wfh" | "on_duty";

export default function Requests() {
  const me = useMe();
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState<"leave" | "days">("leave");
  const overview = useQuery({ queryKey: ["leave-overview"], queryFn: () => api<Overview>("/leave/overview") });
  const leave = useQuery({ queryKey: ["leave-mine"], queryFn: () => api<any[]>("/leave/mine") });
  const dayReqs = useQuery({ queryKey: ["days-mine"], queryFn: () => api<{ requests: any[]; usage: any }>("/days/mine") });

  const open = params.get("new");
  const close = () => setParams({}, { replace: true });
  const openForm = (k: string) => setParams({ new: k }, { replace: true });

  useEffect(() => {
    if (open && open !== "leave") setTab("days");
  }, [open]);

  const b = overview.data?.balance;
  const usage = dayReqs.data?.usage;

  return (
    <Page title="Requests">
      {!b ? (
        <Skeleton className="h-36" />
      ) : (
        <Card>
          <div className="flex items-end justify-between">
            <div>
              <p className="text-sm text-muted">Leave available</p>
              <p className="font-heading text-4xl font-bold text-navy">{b.available}</p>
            </div>
            <div className="text-right text-xs text-muted">
              <p>Casual and sick share this balance.</p>
              <p>Adds 2 days on the 1st of each month.</p>
            </div>
          </div>
          <div className="mt-3 grid grid-cols-4 gap-2 text-center text-xs">
            <Stat label="Earned" value={b.credited} />
            <Stat label="Carried" value={b.carriedOver} />
            <Stat label="Used" value={b.used} />
            <Stat label="Pending" value={b.held} />
          </div>
          {b.adjustments !== 0 && <p className="mt-2 text-xs text-muted">Includes {b.adjustments > 0 ? "+" : ""}{b.adjustments} from HR.</p>}
          {usage && (
            <div className="mt-3 flex flex-wrap gap-2">
              <Chip tone="periwinkle">WFH this month: {usage.wfh.used} of {usage.wfh.limit}</Chip>
              {usage.whWfh && <Chip tone="lilac">Women's health: {usage.whWfh.used} of {usage.whWfh.limit}</Chip>}
            </div>
          )}
        </Card>
      )}

      <div className="mt-4 grid grid-cols-2 gap-3">
        <Button onClick={() => openForm("leave")}>
          <CalendarPlus size={18} /> Leave
        </Button>
        <Button variant="secondary" onClick={() => openForm("wfh")}>
          <House size={18} /> WFH
        </Button>
        <Button variant="secondary" onClick={() => openForm("on_duty")}>
          <Briefcase size={18} /> On duty
        </Button>
        {me.gender === "female" && (
          <Button variant="secondary" onClick={() => openForm("wh_wfh")}>
            <HeartPulse size={18} /> Health day
          </Button>
        )}
      </div>

      <div className="mt-6">
        <Segmented value={tab} onChange={setTab} options={[{ value: "leave", label: "Leave" }, { value: "days", label: "WFH and On duty" }]} />
      </div>

      <div className="mt-4 space-y-3">
        {tab === "leave" ? (
          leave.isPending ? (
            <Skeleton className="h-20" />
          ) : leave.data?.length ? (
            leave.data.map((l) => <LeaveItem key={l.id} item={l} today={overview.data?.today ?? ""} />)
          ) : (
            <Empty title="No leave yet" body="Your leave requests and their status show up here." />
          )
        ) : dayReqs.isPending ? (
          <Skeleton className="h-20" />
        ) : dayReqs.data?.requests.length ? (
          dayReqs.data.requests.map((r) => <DayItem key={r.groupId} item={r} today={overview.data?.today ?? ""} />)
        ) : (
          <Empty title="No WFH or On duty requests yet" />
        )}
      </div>

      {overview.data && <LeaveSheet open={open === "leave"} onClose={close} overview={overview.data} />}
      {overview.data && (
        <DaySheet
          kind={open === "wfh" || open === "on_duty" || open === "wh_wfh" ? (open as DayKind) : null}
          onClose={close}
          today={overview.data.today}
          usage={usage}
        />
      )}
    </Page>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl bg-arctic py-2">
      <p className="font-heading text-base font-bold text-navy">{value}</p>
      <p className="text-muted">{label}</p>
    </div>
  );
}

function LeaveItem({ item, today }: { item: any; today: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const cancel = useMutation({
    mutationFn: () => api(`/leave/${item.id}/cancel`, { body: {} }),
    onSuccess: () => {
      toast("Leave cancelled");
      qc.invalidateQueries({ queryKey: ["leave-mine"] });
      qc.invalidateQueries({ queryKey: ["leave-overview"] });
    },
  });
  const upload = useMutation({
    mutationFn: async (file: File) => {
      const blob = file.type === "application/pdf" ? file : await shrinkImage(file, 1600);
      return api(`/leave/${item.id}/document`, { form: formWithFile(blob, file.type === "application/pdf" ? "document.pdf" : "document.jpg") });
    },
    onSuccess: () => {
      toast("Document added");
      qc.invalidateQueries({ queryKey: ["leave-mine"] });
    },
  });
  const canCancel = item.status === "pending" || (item.status === "approved" && item.startDate > today);
  return (
    <Card>
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="font-medium text-navy">
            {item.typeName} · {item.half !== "none" ? `half day (${item.half} half)` : days(item.days)}
          </p>
          <p className="text-sm text-muted">{dateRange(item.startDate, item.endDate)}</p>
        </div>
        <StatusChip status={item.status} />
      </div>
      <p className="mt-2 text-sm text-graphite">{item.reason}</p>
      {item.status === "pending" && item.approverName && <p className="mt-1 text-xs text-muted">Waiting for {item.approverName}</p>}
      {item.status === "pending" && !item.approverName && <p className="mt-1 text-xs text-muted">Waiting for HR</p>}
      {item.comment && <p className="mt-1 text-xs text-muted">{item.decidedByName}: "{item.comment}"</p>}
      {item.documentUrl && (
        <a href={fileUrl(item.documentUrl)!} target="_blank" rel="noreferrer" className="mt-2 inline-block text-sm font-medium text-navy underline">
          View document
        </a>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {item.documentNeeded && (
          <label className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-full border border-amber bg-white px-4 text-sm font-bold text-navy">
            <FileUp size={16} /> {upload.isPending ? "Uploading…" : "Add medical certificate"}
            <input type="file" accept="image/*,application/pdf" className="sr-only" onChange={(e) => e.target.files?.[0] && upload.mutate(e.target.files[0])} />
          </label>
        )}
        {canCancel && (
          <Button size="sm" variant="danger" loading={cancel.isPending} onClick={() => cancel.mutate()}>
            Cancel
          </Button>
        )}
      </div>
      <ErrorNote error={cancel.error ?? upload.error} />
    </Card>
  );
}

function DayItem({ item, today }: { item: any; today: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const cancel = useMutation({
    mutationFn: () => api(`/days/${item.groupId}/cancel`, { body: {} }),
    onSuccess: () => {
      toast("Cancelled");
      qc.invalidateQueries({ queryKey: ["days-mine"] });
      qc.invalidateQueries({ queryKey: ["today"] });
    },
  });
  const label = item.kind === "on_duty" ? "On duty" : item.kind === "wh_wfh" ? "Women's health day (WFH)" : "WFH";
  const future = item.dates.some((d: string) => d >= today);
  return (
    <Card>
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="font-medium text-navy">{label}</p>
          <p className="text-sm text-muted">{item.dates.map(shortDate).join(", ")}</p>
        </div>
        <StatusChip status={item.status} />
      </div>
      {item.reason && <p className="mt-2 text-sm text-graphite">{item.reason}</p>}
      {item.comment && <p className="mt-1 text-xs text-muted">{item.decidedByName}: "{item.comment}"</p>}
      {future && ["pending", "approved"].includes(item.status) && (
        <Button size="sm" variant="danger" className="mt-3" loading={cancel.isPending} onClick={() => cancel.mutate()}>
          Cancel
        </Button>
      )}
      <ErrorNote error={cancel.error} />
    </Card>
  );
}

function LeaveSheet({ open, onClose, overview }: { open: boolean; onClose: () => void; overview: Overview }) {
  const qc = useQueryClient();
  const toast = useToast();
  const types = overview.types;
  const [typeId, setTypeId] = useState(types.find((t) => t.code === "sick")?.id ?? types[0]?.id ?? "");
  const type = types.find((t) => t.id === typeId);
  const minDate = type ? (type.noticeDays > 0 ? addDays(overview.today, type.noticeDays) : addDays(overview.today, -type.backdateDays)) : overview.today;
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [half, setHalf] = useState<"none" | "first" | "second">("none");
  const [reason, setReason] = useState("");
  const [docPrompt, setDocPrompt] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setStart("");
      setEnd("");
      setHalf("none");
      setReason("");
      setDocPrompt(null);
    }
  }, [open]);
  useEffect(() => {
    if (start && (!end || end < start)) setEnd(start);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [start]);

  const single = start && start === end;
  const effectiveHalf = single && type?.halfDayAllowed ? half : "none";
  const quote = useQuery({
    queryKey: ["quote", typeId, start, end, effectiveHalf],
    queryFn: () => api("/leave/quote", { body: { leaveTypeId: typeId, startDate: start, endDate: end, half: effectiveHalf } }),
    enabled: open && Boolean(typeId && start && end && end >= start),
    retry: false,
  });

  const submit = useMutation({
    mutationFn: () => api("/leave", { body: { leaveTypeId: typeId, startDate: start, endDate: end, half: effectiveHalf, reason } }),
    onSuccess: (r: any) => {
      qc.invalidateQueries({ queryKey: ["leave-mine"] });
      qc.invalidateQueries({ queryKey: ["leave-overview"] });
      toast("Leave request sent");
      if (r.documentRequired) setDocPrompt(r.id);
      else onClose();
    },
  });

  const weekendStart = start && isWeekend(start);

  return (
    <Sheet open={open} onClose={onClose} title={docPrompt ? "Add a medical certificate" : "Apply for leave"}>
      {docPrompt ? (
        <div className="space-y-4">
          <p className="text-sm text-graphite">Sick leave over 3 days needs a medical certificate. You can add it now or within 2 days from your request list.</p>
          <Button full onClick={onClose}>
            I'll add it from my requests
          </Button>
        </div>
      ) : (
        <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); submit.mutate(); }}>
          <Field label="Type">
            <Select value={typeId} onChange={(e) => setTypeId(e.target.value)}>
              {[...types].sort((a, b) => (a.code === "sick" ? -1 : b.code === "sick" ? 1 : 0)).map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </Select>
          </Field>
          {type && type.noticeDays > 0 && (
            <p className="-mt-2 text-xs text-muted">{type.name} leave needs {type.noticeDays} days' notice. The earliest date is {shortDate(minDate)}.</p>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Field label="From">
              <Input type="date" required min={minDate} value={start} onChange={(e) => setStart(e.target.value)} />
            </Field>
            <Field label="To">
              <Input type="date" required min={start || minDate} value={end} onChange={(e) => setEnd(e.target.value)} />
            </Field>
          </div>
          {weekendStart && <p className="text-xs text-muted">That's a weekend. Weekends and holidays aren't counted.</p>}
          {single && type?.halfDayAllowed && (
            <Segmented
              value={half}
              onChange={setHalf}
              options={[
                { value: "none", label: "Full day" },
                { value: "first", label: "First half" },
                { value: "second", label: "Second half" },
              ]}
            />
          )}
          <Field label="Reason">
            <Textarea required minLength={3} placeholder="Family function" value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
          {quote.data && (
            <div className="rounded-xl bg-lavender px-4 py-3 text-sm text-navy">
              Uses <b>{days(quote.data.days)}</b>. You'll have <b>{quote.data.after}</b> left after approval.
              {quote.data.documentRequired && <span className="mt-1 block text-xs">A medical certificate is needed for this one.</span>}
            </div>
          )}
          <ErrorNote error={quote.error ?? submit.error} />
          <Button full type="submit" loading={submit.isPending} disabled={!quote.data || reason.trim().length < 3}>
            Send request
          </Button>
        </form>
      )}
    </Sheet>
  );
}

function DaySheet({ kind, onClose, today, usage }: { kind: DayKind | null; onClose: () => void; today: string; usage: any }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [dates, setDates] = useState<string[]>([]);
  const [pick, setPick] = useState(today);
  const [reason, setReason] = useState("");
  useEffect(() => {
    if (kind) {
      setDates([]);
      setPick(today);
      setReason("");
    }
  }, [kind, today]);

  const submit = useMutation({
    mutationFn: () => api("/days", { body: { kind, dates, reason } }),
    onSuccess: (r: any) => {
      qc.invalidateQueries({ queryKey: ["days-mine"] });
      qc.invalidateQueries({ queryKey: ["today"] });
      toast(r.status === "approved" ? "Approved. Check in from home on that day." : "Request sent");
      onClose();
    },
  });
  if (!kind) return null;
  const title = kind === "wfh" ? "Request WFH" : kind === "on_duty" ? "Request On duty" : "Women's health day";
  const left =
    kind === "wfh" && usage ? usage.wfh.limit - usage.wfh.used : kind === "wh_wfh" && usage?.whWfh ? usage.whWfh.limit - usage.whWfh.used : null;

  return (
    <Sheet open onClose={onClose} title={title}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); submit.mutate(); }}>
        {kind === "wh_wfh" && (
          <p className="rounded-xl bg-lilac/40 px-4 py-3 text-sm text-navy">
            Approved instantly, with no manager step. Your manager and team only see "WFH". Only you and HR see the reason.
          </p>
        )}
        {kind === "on_duty" && <p className="text-sm text-muted">For travel or client meetings away from any office. Your manager approves.</p>}
        {left !== null && <p className="text-sm text-muted">{left} left this month.</p>}
        <Field label="Dates">
          <div className="flex gap-2">
            <Input type="date" min={today} value={pick} onChange={(e) => setPick(e.target.value)} />
            <Button
              type="button"
              variant="secondary"
              onClick={() => pick && !dates.includes(pick) && setDates([...dates, pick].sort())}
              aria-label="Add date"
            >
              <Plus size={18} />
            </Button>
          </div>
        </Field>
        <div className="flex flex-wrap gap-2">
          {dates.map((d) => (
            <button key={d} type="button" onClick={() => setDates(dates.filter((x) => x !== d))} className="inline-flex items-center gap-1 rounded-full bg-periwinkle px-3 py-1 text-sm text-navy">
              {shortDate(d)} <X size={14} />
            </button>
          ))}
          {dates.length === 0 && <p className="text-xs text-muted">Add one or more dates.</p>}
        </div>
        {kind !== "wh_wfh" && (
          <Field label="Reason">
            <Textarea required minLength={3} placeholder={kind === "wfh" ? "Plumber visit at home" : "Client meeting in Mumbai"} value={reason} onChange={(e) => setReason(e.target.value)} />
          </Field>
        )}
        <ErrorNote error={submit.error} />
        <Button full type="submit" loading={submit.isPending} disabled={dates.length === 0 || (kind !== "wh_wfh" && reason.trim().length < 3)}>
          {kind === "wh_wfh" ? "Confirm" : "Send request"}
        </Button>
      </form>
    </Sheet>
  );
}
