// My requests (design: E07): leave, WFH / On duty and missed check-outs, by status.
import { leaveName } from "@venxr/shared/src/leave";
import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { shortDate } from "@venxr/shared/src/dates";
import { api, fileUrl } from "../lib/api";
import { useMe } from "../lib/auth";
import { clock, dayList, dayRange, days, longYearDate, shortDay } from "../lib/format";
import { formWithFile, shrinkImage } from "../lib/image";
import { ErrorState, EmptyState, Icon, RequestStatus, Skeleton, Spinner, TopBar, type IconName, useToast } from "../components/kit";

type Tab = "pending" | "approved" | "rejected";
interface Item {
  key: string;
  kind: "leave" | "day" | "correction";
  status: string;
  icon: IconName;
  title: string;
  when: string;
  sort: string;
  raw: any;
}

export default function MyRequests() {
  const [tab, setTab] = useState<Tab>("pending");
  const leave = useQuery({ queryKey: ["leave-mine"], queryFn: () => api<any[]>("/leave/mine") });
  const daysQ = useQuery({ queryKey: ["days-mine"], queryFn: () => api<{ requests: any[] }>("/days/mine") });
  const corr = useQuery({ queryKey: ["my-corrections"], queryFn: () => api<{ corrections: any[] }>("/attendance/corrections") });

  const loading = leave.isPending || daysQ.isPending || corr.isPending;
  const failed = leave.error || daysQ.error || corr.error;

  const items: Item[] = [
    ...(leave.data ?? []).map((l) => ({
      key: `l${l.id}`,
      kind: "leave" as const,
      status: l.status,
      icon: "cal" as IconName,
      title: `${leaveName(l.typeName, true)} · ${l.half !== "none" ? `half day (${l.half === "first" ? "10:00–2:30" : "2:30–7:00"})` : days(l.days)}`,
      when: dayRange(l.startDate, l.endDate),
      sort: l.startDate,
      raw: l,
    })),
    ...(daysQ.data?.requests ?? []).map((r) => ({
      key: `d${r.groupId}`,
      kind: "day" as const,
      status: r.status,
      icon: (r.kind === "on_duty" ? "briefcase" : r.kind === "wh_wfh" ? "heart" : "home") as IconName,
      title: `${r.kind === "on_duty" ? "On duty" : r.kind === "wh_wfh" ? "Women Wellness WFH" : r.kind === "wed_swap" ? "Wednesday swap" : "Extended WFH"} · ${days(r.dates.length)}`,
      when: dayList(r.dates),
      sort: r.dates[0],
      raw: r,
    })),
    ...(corr.data?.corrections ?? []).map((c) => ({
      key: `c${c.id}`,
      kind: "correction" as const,
      status: c.status,
      icon: "clock" as IconName,
      title: "Missed check-out",
      when: `${shortDay(c.workDate)} · left at ${clock(c.finalOutAt ?? c.requestedOutAt)}`,
      sort: c.workDate,
      raw: c,
    })),
  ].sort((a, b) => b.sort.localeCompare(a.sort));

  const count = (t: Tab) => items.filter((i) => i.status === t).length;
  const shown = items.filter((i) => i.status === tab);

  return (
    <>
      <TopBar title="My requests" />
      <main className="bd pb">
        <div className="seg" role="tablist" aria-label="Status">
          {(["pending", "approved", "rejected"] as Tab[]).map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? "on" : ""} onClick={() => setTab(t)}>
              {t[0]!.toUpperCase() + t.slice(1)}<span className="n">{loading || failed ? "–" : count(t)}</span>
            </button>
          ))}
        </div>
        {loading ? (
          <div className="col" aria-busy="true" style={{ gap: 16 }}>
            {[0, 1, 2].map((k) => (
              <div key={k} className="card" style={{ gap: 16 }}>
                <div className="row"><Skeleton w={40} h={40} round /><div className="col" style={{ gap: 8, flex: 1 }}><Skeleton h={16} w="70%" /><Skeleton h={16} w="45%" /></div></div>
                <Skeleton h={16} w="60%" />
              </div>
            ))}
          </div>
        ) : failed ? (
          <ErrorState
            title="Couldn't load your requests"
            onRetry={() => {
              leave.refetch();
              daysQ.refetch();
              corr.refetch();
            }}
          />
        ) : shown.length === 0 ? (
          <EmptyState icon="inbox" title={`No ${tab} requests`} body={tab === "pending" ? "Leave and WFH requests waiting for approval show up here." : tab === "approved" ? "Approved leave and WFH show up here." : "Nothing has been turned down."}>
            <div className="col" style={{ gap: 8, width: "100%" }}>
              <Link to="/leave" className="btn">Apply leave</Link>
              <Link to="/wfh" className="btn sec">Request WFH</Link>
            </div>
          </EmptyState>
        ) : (
          shown.map((i) => <RequestCard key={i.key} item={i} />)
        )}
      </main>
    </>
  );
}

function RequestCard({ item }: { item: Item }) {
  const qc = useQueryClient();
  const toast = useToast();
  const r = item.raw;
  const todayStr = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

  const cancel = useMutation({
    mutationFn: () =>
      item.kind === "leave"
        ? api(`/leave/${r.id}/cancel`, { body: {} })
        : item.kind === "day"
          ? api(`/days/${r.groupId}/cancel`, { body: {} })
          : api(`/attendance/corrections/${r.id}/cancel`, { body: {} }),
    onSuccess: () => {
      toast({ text: "Request cancelled" });
      for (const k of ["leave-mine", "leave-overview", "days-mine", "my-corrections", "today"]) qc.invalidateQueries({ queryKey: [k] });
    },
  });
  const upload = useMutation({
    mutationFn: async (file: File) => {
      const blob = file.type === "application/pdf" ? file : await shrinkImage(file, 1600);
      return api(`/leave/${r.id}/document`, { form: formWithFile(blob, file.type === "application/pdf" ? "certificate.pdf" : "certificate.jpg") });
    },
    onSuccess: () => {
      toast({ text: "Certificate added" });
      qc.invalidateQueries({ queryKey: ["leave-mine"] });
    },
  });

  const top = useMe().role === "superadmin";
  const canCancel =
    item.kind === "leave"
      ? r.status === "pending" || (r.status === "approved" && r.startDate > todayStr)
      : item.kind === "day"
        ? ["pending", "approved"].includes(r.status) && r.dates.some((d: string) => d >= todayStr)
        : r.status === "pending";

  const hrName = top ? "you · open Approvals to decide" : "HR";
  let line: string | null = null;
  if (item.status === "pending") {
    if (item.kind === "correction") line = "Waiting for HR · day shows Incomplete until then";
    else if (item.kind === "leave") line = `Waiting for ${r.approverName ?? hrName} · ${days(r.days)} held from your balance`;
    else line = `Waiting for ${r.approverName ?? hrName}`;
  } else if (item.status === "approved") {
    if (item.kind === "day" && r.autoApproved) line = "Approved instantly";
    else line = `Approved${r.decidedByName ? ` by ${r.decidedByName}` : ""}${r.decidedAt ? ` on ${shortDate(String(r.decidedAt).slice(0, 10))}` : ""}`;
  }

  return (
    <article className="card" style={{ gap: 8 }}>
      <div className="row" style={{ alignItems: "flex-start" }}>
        <span className="ico" style={{ width: 40, height: 40 }}><Icon name={item.icon} /></span>
        <div className="col" style={{ gap: 0, flex: 1, minWidth: 0 }}>
          <h3 className="t3" style={{ fontWeight: 700 }}>{item.title}</h3>
          <p className="p">{item.when}</p>
        </div>
        <RequestStatus status={item.status} />
      </div>
      {r.reason && item.kind !== "correction" && <p className="p muted">{r.reason}</p>}
      {line && <p className="s">{line}</p>}
      {item.status === "rejected" && r.comment && (
        <blockquote className="quote">
          “{r.comment}”
          <span className="s" style={{ display: "block" }}>{r.decidedByName ?? "HR"}{r.decidedAt ? `, ${longYearDate(String(r.decidedAt).slice(0, 10))}` : ""}</span>
        </blockquote>
      )}
      {item.kind === "leave" && r.documentUrl && (
        <a className="lnk" href={fileUrl(r.documentUrl)!} target="_blank" rel="noreferrer"><Icon name="file" size="s" /> Medical certificate</a>
      )}
      {item.kind === "leave" && r.documentNeeded && (
        <p className={r.documentOverdue ? "errt" : "hint"}>
          <Icon name={r.documentOverdue ? "warn" : "info"} size="s" />
          {r.documentOverdue
            ? `Medical certificate overdue (was due ${shortDate(r.documentDueDate)}). Add it now or speak to HR.`
            : `Add a medical certificate by ${shortDate(r.documentDueDate)}.`}
        </p>
      )}
      {(upload.error || cancel.error) && <p className="errt" role="alert"><Icon name="warn" size="s" />{(upload.error ?? cancel.error)!.message}</p>}
      <div className="r8 wrap">
        {item.kind === "leave" && r.documentNeeded && (
          <>
            <label className="btn sm" style={{ cursor: "pointer" }}>
              {upload.isPending ? <Spinner white /> : <Icon name="camera" size="s" />}Photo of certificate
              <input type="file" className="sr" accept="image/*" capture="environment" onChange={(e) => e.target.files?.[0] && upload.mutate(e.target.files[0])} />
            </label>
            <label className="btn sm sec" style={{ cursor: "pointer" }}>
              <Icon name="upload" size="s" />Choose file
              <input type="file" className="sr" accept="image/*,application/pdf" onChange={(e) => e.target.files?.[0] && upload.mutate(e.target.files[0])} />
            </label>
          </>
        )}
        {canCancel && (
          <button className="btn sm sec" disabled={cancel.isPending} onClick={() => cancel.mutate()}>
            {cancel.isPending ? <Spinner /> : null}Cancel request
          </button>
        )}
        {item.status === "rejected" && item.kind !== "correction" && (
          <Link className="btn sm sec" to={item.kind === "leave" ? "/leave" : `/wfh?kind=${r.kind}`}>Request new dates</Link>
        )}
      </div>
    </article>
  );
}
