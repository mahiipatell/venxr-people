// Team: approvals inbox, today's board, attendance by day (with CSV export) and the leave calendar.
import { useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Download, FileText, Inbox } from "lucide-react";
import { addDays, addMonths, eachDate, firstOfMonth, lastOfMonth, monthName, shortDate } from "@venxr/shared/src/dates";
import { api, downloadCsv, fileUrl } from "../lib/api";
import { useMe } from "../lib/auth";
import { dateRange, days, hoursMinutes, time } from "../lib/format";
import { Page, useApprovals } from "../components/Layout";
import { Avatar, Button, Card, Chip, Empty, ErrorNote, Field, Input, Segmented, Sheet, Skeleton, StatusChip, Textarea, cx, useToast } from "../components/ui";

type Tab = "approvals" | "today" | "attendance" | "calendar";

export default function Team() {
  const { tab = "approvals" } = useParams();
  const navigate = useNavigate();
  return (
    <Page title="Team">
      <div className="-mx-4 overflow-x-auto px-4">
        <Segmented
          value={tab as Tab}
          onChange={(t) => navigate(`/team/${t}`, { replace: true })}
          options={[
            { value: "approvals", label: "Approvals" },
            { value: "today", label: "Today" },
            { value: "attendance", label: "Attendance" },
            { value: "calendar", label: "Calendar" },
          ]}
        />
      </div>
      <div className="mt-4">
        {tab === "approvals" && <Approvals />}
        {tab === "today" && <TodayBoard />}
        {tab === "attendance" && <Attendance />}
        {tab === "calendar" && <Calendar />}
      </div>
    </Page>
  );
}

function Approvals() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useApprovals(true);
  const [rejecting, setRejecting] = useState<any | null>(null);
  const [comment, setComment] = useState("");

  const decide = useMutation({
    mutationFn: ({ item, action, comment }: { item: any; action: "approve" | "reject"; comment?: string }) =>
      api(`/approvals/${item.kind === "leave" ? "leave" : "day"}/${item.id}/${action}`, { body: { comment: comment ?? "" } }),
    onMutate: async ({ item }) => {
      // Optimistic: the card disappears at once; it comes back if the server says no.
      await qc.cancelQueries({ queryKey: ["approvals"] });
      const prev = qc.getQueryData<{ items: any[] }>(["approvals"]);
      qc.setQueryData(["approvals"], { items: (prev?.items ?? []).filter((i) => i.id !== item.id) });
      return { prev };
    },
    onError: (err: any, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(["approvals"], ctx.prev);
      toast(err.message);
    },
    onSuccess: (_d, v) => toast(v.action === "approve" ? "Approved" : "Rejected"),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ["approvals"] });
      qc.invalidateQueries({ queryKey: ["team-calendar"] });
    },
  });

  if (q.isPending) return <Skeleton className="h-40" />;
  if (q.error) return <ErrorNote error={q.error} />;
  if (!q.data?.items.length) return <Empty icon={<Inbox size={36} strokeWidth={1.75} />} title="You're all caught up" body="New leave, WFH and On duty requests from your team appear here." />;

  return (
    <div className="space-y-3">
      {q.data.items.map((item) => (
        <Card key={`${item.kind}-${item.id}`}>
          <div className="flex items-center gap-3">
            <Avatar name={item.userName} url={item.photoUrl} />
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium text-navy">{item.userName}</p>
              <p className="truncate text-xs text-muted">{item.designation}</p>
            </div>
            {item.hrQueue && <Chip tone="lilac">HR queue</Chip>}
          </div>
          <div className="mt-3">
            {item.kind === "leave" ? (
              <>
                <p className="font-medium text-navy">
                  {item.typeName} leave · {item.half !== "none" ? "half day" : days(item.days)}
                </p>
                <p className="text-sm text-muted">{dateRange(item.startDate, item.endDate)}</p>
                <p className="mt-1 text-xs text-muted">
                  Balance {item.balance} → {Math.round((item.balance - item.days) * 10) / 10} after
                </p>
              </>
            ) : (
              <>
                <p className="font-medium text-navy">{item.label}</p>
                <p className="text-sm text-muted">{item.dates.map(shortDate).join(", ")}</p>
              </>
            )}
            {item.reason && <p className="mt-2 text-sm text-graphite">“{item.reason}”</p>}
            {item.documentUrl && (
              <a href={fileUrl(item.documentUrl)!} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-navy underline">
                <FileText size={16} /> Medical certificate
              </a>
            )}
            {item.documentNeeded && <p className="mt-2 text-xs text-muted">Medical certificate not added yet (allowed within 2 days).</p>}
          </div>
          <div className="mt-4 grid grid-cols-2 gap-3">
            <Button variant="danger" onClick={() => { setRejecting(item); setComment(""); }}>
              Reject
            </Button>
            <Button onClick={() => decide.mutate({ item, action: "approve" })}>Approve</Button>
          </div>
        </Card>
      ))}
      <Sheet open={Boolean(rejecting)} onClose={() => setRejecting(null)} title="Reject request">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            decide.mutate({ item: rejecting, action: "reject", comment });
            setRejecting(null);
          }}
        >
          <Field label="Comment" hint="They'll see this, so say why.">
            <Textarea required minLength={3} autoFocus placeholder="Overlaps the client launch. Can you move it a week?" value={comment} onChange={(e) => setComment(e.target.value)} />
          </Field>
          <Button full variant="primary" type="submit" disabled={comment.trim().length < 3}>
            Reject
          </Button>
        </form>
      </Sheet>
    </div>
  );
}

const GROUPS = [
  { key: "in_office", label: "In office", tone: "emerald" },
  { key: "wfh", label: "WFH", tone: "sky" },
  { key: "on_duty", label: "On duty", tone: "periwinkle" },
  { key: "on_leave", label: "On leave", tone: "amber" },
  { key: "not_in", label: "Not checked in yet", short: "Not in yet", tone: "lavender" },
] as const;

function TodayBoard() {
  const navigate = useNavigate();
  const q = useQuery({ queryKey: ["team-today"], queryFn: () => api<{ people: any[] }>("/team/today"), refetchInterval: 30_000 });
  if (q.isPending) return <Skeleton className="h-40" />;
  if (q.error) return <ErrorNote error={q.error} />;
  const people = q.data.people;
  return (
    <div>
      <div className="grid grid-cols-3 gap-2">
        {GROUPS.map((g) => (
          <div key={g.key} className="rounded-2xl border border-lavender bg-white p-3">
            <Chip tone={g.tone}>{"short" in g ? g.short : g.label}</Chip>
            <p className="mt-1 font-heading text-2xl font-bold text-navy">{people.filter((p) => p.group === g.key).length}</p>
          </div>
        ))}
      </div>
      {GROUPS.map((g) => {
        const list = people.filter((p) => p.group === g.key);
        if (!list.length) return null;
        return (
          <section key={g.key}>
            <h2 className="mb-2 mt-6 font-heading text-base font-medium text-navy">
              {g.label} ({list.length})
            </h2>
            <Card className="divide-y divide-lavender p-0">
              {list.map((p) => (
                <button key={p.id} onClick={() => navigate(`/people/${p.id}`)} className="flex w-full items-center gap-3 px-4 py-3 text-left">
                  <Avatar name={p.name} url={p.photoUrl} size={36} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-navy">{p.name}</span>
                    <span className="block truncate text-xs text-muted">
                      {p.checkedIn ? `Since ${time(p.checkedInAt)}${p.locationName ? ` · ${p.locationName}` : ""}` : g.key === "wfh" || g.key === "on_duty" ? "Not checked in yet" : p.designation}
                      {p.halfDayLeave ? ` · half-day leave` : ""}
                    </span>
                  </span>
                  {p.workingNow && <span className="h-2.5 w-2.5 rounded-full bg-emerald" aria-label="Working now" />}
                </button>
              ))}
            </Card>
          </section>
        );
      })}
    </div>
  );
}

function Attendance() {
  const me = useMe();
  const toast = useToast();
  const [date, setDate] = useState(() => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }));
  const [exporting, setExporting] = useState(false);
  const [range, setRange] = useState({ from: firstOfMonth(date), to: date });
  const [busy, setBusy] = useState(false);
  const q = useQuery({ queryKey: ["team-attendance", date], queryFn: () => api<{ rows: any[] }>(`/team/attendance?date=${date}`) });

  return (
    <div>
      <div className="flex items-end gap-2">
        <button className="mb-1 rounded-full p-2 text-navy active:bg-lavender" onClick={() => setDate(addDays(date, -1))} aria-label="Previous day">
          <ChevronLeft />
        </button>
        <div className="flex-1">
          <Input type="date" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
        </div>
        <button className="mb-1 rounded-full p-2 text-navy active:bg-lavender" onClick={() => setDate(addDays(date, 1))} aria-label="Next day">
          <ChevronRight />
        </button>
      </div>
      <Button variant="secondary" full className="mt-3" onClick={() => setExporting(true)}>
        <Download size={18} /> Export CSV
      </Button>
      <div className="mt-4">
        {q.isPending ? (
          <Skeleton className="h-40" />
        ) : q.error ? (
          <ErrorNote error={q.error} />
        ) : (
          <Card className="divide-y divide-lavender p-0">
            {q.data.rows.map((r) => (
              <div key={r.id} className="flex items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-navy">{r.name}</p>
                  <p className="truncate text-xs text-muted">
                    {r.firstIn ? `${time(r.firstIn)} – ${r.openNow ? "now" : time(r.lastOut)}` : "No check-in"}
                    {r.modes.length ? ` · ${r.modes.map((m: string) => (m === "wfh" ? "WFH" : m === "on_duty" ? "On duty" : r.locations[0] ?? "Office")).join(", ")}` : ""}
                  </p>
                </div>
                {r.incomplete ? <StatusChip status="incomplete" /> : r.corrected ? <StatusChip status="corrected" /> : r.firstIn ? (
                  <span className="text-sm font-medium text-navy">{hoursMinutes(r.minutes)}</span>
                ) : null}
              </div>
            ))}
            {q.data.rows.length === 0 && <Empty title="No one in your team yet" />}
          </Card>
        )}
      </div>
      <Sheet open={exporting} onClose={() => setExporting(false)} title="Export attendance">
        <div className="space-y-4">
          <p className="text-sm text-muted">One row per person per working day{me.isHR ? ", for everyone in your view" : ", for your reporting line"}. Up to 3 months at a time.</p>
          <div className="grid grid-cols-2 gap-3">
            <Field label="From">
              <Input type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} />
            </Field>
            <Field label="To">
              <Input type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} />
            </Field>
          </div>
          <Button
            full
            loading={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await downloadCsv(`/team/attendance.csv?from=${range.from}&to=${range.to}`, `venxr-attendance-${range.from}-to-${range.to}.csv`);
                setExporting(false);
              } catch (e: any) {
                toast(e.message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <Download size={18} /> Download CSV
          </Button>
        </div>
      </Sheet>
    </div>
  );
}

function Calendar() {
  const [month, setMonth] = useState(() => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }).slice(0, 7));
  const start = `${month}-01`;
  const q = useQuery({ queryKey: ["team-calendar", month], queryFn: () => api<{ leave: any[]; holidays: any[] }>(`/team/calendar?month=${month}`) });
  const [selected, setSelected] = useState<string | null>(null);

  const cells = useMemo(() => {
    const dates = eachDate(start, lastOfMonth(start));
    const lead = (new Date(`${start}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday first
    return [...Array(lead).fill(null), ...dates];
  }, [start]);

  const onDay = (d: string) => (q.data?.leave ?? []).filter((l) => l.startDate <= d && l.endDate >= d);
  const holiday = (d: string) => q.data?.holidays.find((h) => h.date === d);
  const list = selected ? onDay(selected) : q.data?.leave ?? [];

  return (
    <div>
      <div className="flex items-center justify-between">
        <button className="rounded-full p-2 text-navy active:bg-lavender" onClick={() => { setMonth(addMonths(start, -1).slice(0, 7)); setSelected(null); }} aria-label="Previous month">
          <ChevronLeft />
        </button>
        <h2 className="font-heading font-bold text-navy">
          {monthName(start)} {start.slice(0, 4)}
        </h2>
        <button className="rounded-full p-2 text-navy active:bg-lavender" onClick={() => { setMonth(addMonths(start, 1).slice(0, 7)); setSelected(null); }} aria-label="Next month">
          <ChevronRight />
        </button>
      </div>
      <div className="mt-2 flex gap-2 text-xs">
        <Chip tone="emerald">Approved</Chip>
        <Chip tone="amber">Pending</Chip>
        <Chip tone="lilac">Holiday</Chip>
      </div>
      <div className="mt-3 grid grid-cols-7 gap-1 text-center text-xs text-muted">
        {["M", "T", "W", "T", "F", "S", "S"].map((d, i) => (
          <span key={i}>{d}</span>
        ))}
      </div>
      <div className="mt-1 grid grid-cols-7 gap-1">
        {cells.map((d, i) =>
          d ? (
            <button
              key={d}
              onClick={() => setSelected(selected === d ? null : d)}
              className={cx("flex aspect-square flex-col items-center rounded-lg border p-1 text-xs", selected === d ? "border-navy bg-lavender" : "border-lavender bg-white", holiday(d) && "bg-lilac/40")}
            >
              <span className="text-navy">{Number(d.slice(8))}</span>
              <span className="mt-auto flex flex-wrap justify-center gap-0.5">
                {onDay(d).slice(0, 3).map((l) => (
                  <span key={l.id} className={cx("h-1.5 w-1.5 rounded-full", l.status === "approved" ? "bg-emerald" : "bg-amber")} />
                ))}
              </span>
            </button>
          ) : (
            <span key={`x${i}`} />
          ),
        )}
      </div>
      <h3 className="mb-2 mt-5 font-heading text-base font-medium text-navy">{selected ? shortDate(selected) : "This month"}</h3>
      {selected && holiday(selected) && <p className="mb-2 text-sm text-navy">Holiday: {holiday(selected)!.name}</p>}
      {q.isPending ? (
        <Skeleton className="h-20" />
      ) : list.length ? (
        <Card className="divide-y divide-lavender p-0">
          {list.map((l) => (
            <div key={l.id} className="flex items-center gap-3 px-4 py-3">
              <span className={cx("h-3 w-3 rounded-full", l.status === "approved" ? "bg-emerald" : "bg-amber")} aria-hidden />
              <div className="flex-1">
                <p className="text-sm font-medium text-navy">{l.name}</p>
                <p className="text-xs text-muted">
                  {dateRange(l.startDate, l.endDate)} · {l.typeName} · {l.half !== "none" ? "half day" : days(l.days)}
                </p>
              </div>
              <StatusChip status={l.status} />
            </div>
          ))}
        </Card>
      ) : (
        <p className="text-sm text-muted">No leave {selected ? "on this day" : "this month"}.</p>
      )}
    </div>
  );
}
