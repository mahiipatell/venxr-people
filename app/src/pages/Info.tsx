// Notifications (design: E08) and HR policies.
import { lazy, Suspense, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { ago, longYearDate, todayIST } from "../lib/format";
import { Markdown } from "../components/Markdown";
import { Banner, EmptyState, ErrorState, Icon, Skeleton, Spinner, Status, TopBar, useToast, type IconName } from "../components/kit";

const PdfView = lazy(() => import("../components/PdfView"));

export function Notifications() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const q = useQuery({ queryKey: ["notifications"], queryFn: () => api<{ items: any[]; unread: number }>("/notifications") });
  const markAll = useMutation({
    mutationFn: () => api("/notifications/read", { body: {} }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["notifications"] }),
  });
  const today = todayIST();
  const isToday = (iso: string) => new Date(new Date(iso).getTime() + 330 * 60_000).toISOString().slice(0, 10) === today;
  const groups: [string, any[]][] = [
    ["Today", (q.data?.items ?? []).filter((n) => isToday(n.createdAt))],
    ["Earlier", (q.data?.items ?? []).filter((n) => !isToday(n.createdAt))],
  ];
  const markOne = useMutation({
    mutationFn: (id: string) => api("/notifications/read", { body: { id } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["notifications"] }),
  });
  // Design E08: a green tick for approvals and completions, a red cross for rejections, amber for nudges.
  const kind = (n: any): { tone: string; icon: IconName } =>
    /reject|declin|sent back|cancel/i.test(n.title)
      ? { tone: "bad", icon: "x" }
      : /overdue|incomplete|missed|forgot|reminder|waiting|due/i.test(n.title)
        ? { tone: "wait", icon: "clock" }
        : /approv|complete|cleared|welcome|agreed|added your|confirmed|rated|got /i.test(n.title)
          ? { tone: "ok", icon: "check" }
          : { tone: "", icon: "bell" };
  const when = (iso: string, todayGroup: boolean) =>
    todayGroup
      ? new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" }).toUpperCase()
      : new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });

  return (
    <>
      <TopBar
        title="Notifications"
        back
        right={
          q.data?.unread ? (
            <button className="lnk" style={{ color: "var(--sky)", fontSize: 14 }} onClick={() => markAll.mutate()}>Mark all read</button>
          ) : <span />
        }
      />
      <main className="bd pb" style={{ gap: 8 }}>
        {q.isPending ? (
          <><Skeleton h={72} /><Skeleton h={72} /></>
        ) : q.error ? (
          <ErrorState title="Couldn't load notifications" onRetry={() => q.refetch()} />
        ) : q.data.items.length === 0 ? (
          <EmptyState icon="bell" title="No notifications yet" body="Approvals, reminders and updates from HR show up here." />
        ) : (
          groups.map(([label, list], gi) =>
            list.length ? (
              <section key={label} className="col" style={{ gap: 8, marginTop: gi > 0 && groups[0][1].length ? 8 : 0 }}>
                <h2 className="s b" style={{ color: "var(--navy)" }}>{label}</h2>
                {list.map((n) => {
                  const k = kind(n);
                  return (
                    <button
                      key={n.id}
                      className={`li note${n.readAt ? " read" : ""}`}
                      onClick={() => {
                        if (!n.readAt) markOne.mutate(n.id);
                        if (n.link) navigate(n.link.replace(/^\/team\/approvals$/, "/approvals"));
                      }}
                    >
                      <span aria-label={n.readAt ? undefined : "Unread"} className="udot" style={{ background: n.readAt ? "transparent" : "var(--navy)" }} />
                      <span className={`ico ${k.tone}`} style={{ width: 40, height: 40, borderRadius: 999 }}><Icon name={k.icon} size="s" /></span>
                      <span className="col" style={{ gap: 0, flex: 1, minWidth: 0 }}>
                        <span className={n.readAt ? "p" : "p b"}>{n.title}{n.body && !/^\s*$/.test(n.body) ? <span className="nb">{` ${n.body}`}</span> : null}</span>
                        <span className="s">{when(n.createdAt, label === "Today")}</span>
                      </span>
                    </button>
                  );
                })}
              </section>
            ) : null,
          )
        )}
      </main>
    </>
  );
}

export function Policies() {
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);
  const list = useQuery({ queryKey: ["policies", debounced], queryFn: () => api<{ policies: any[] }>(`/policies?q=${encodeURIComponent(debounced)}`) });
  return (
    <>
      <TopBar title="HR policies" back />
      <main className="bd">
        <label className="search" style={{ width: "100%" }}>
          <Icon name="search" />
          <input type="search" placeholder="Search policies" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search policies" />
        </label>
        {list.isPending ? (
          <><Skeleton h={72} /><Skeleton h={72} /></>
        ) : list.error ? (
          <ErrorState title="Couldn't load policies" onRetry={() => list.refetch()} />
        ) : list.data.policies.length === 0 ? (
          <EmptyState icon="book" title="Nothing matches" body="Try another word, like leave, WFH or holiday." />
        ) : (
          <div className="list">
            {list.data.policies.map((p) => (
              <Link key={p.slug} to={`/policies/${p.slug}`} className="li">
                <span className="ico m"><Icon name="book" /></span>
                <span className="col" style={{ gap: 0, flex: 1, minWidth: 0 }}>
                  <span className="p b">{p.title}</span>
                  <span className="s">{p.snippet ? `…${p.snippet}…` : `${p.category} · version ${p.version}${p.hasPdf ? " · PDF" : ""}`}</span>
                </span>
                {p.acked ? <Status tone="ok">Read</Status> : null}
                <Icon name="next" />
              </Link>
            ))}
          </div>
        )}
      </main>
    </>
  );
}

export function PolicyDetail() {
  const { slug, version } = useParams();
  const qc = useQueryClient();
  const toast = useToast();
  const [showVersions, setShowVersions] = useState(false);
  const current = useQuery({ queryKey: ["policy", slug], queryFn: () => api<any>(`/policies/${slug}`) });
  const old = useQuery({ queryKey: ["policy", slug, "v", version], queryFn: () => api<any>(`/policies/${slug}/versions/${version}`), enabled: Boolean(version) });
  const ack = useMutation({
    mutationFn: () => api(`/policies/${slug}/ack`, { body: {} }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["policy", slug] });
      qc.invalidateQueries({ queryKey: ["policies"] });
      toast({ text: "Thanks. HR can see you've read it." });
    },
  });
  const c = current.data;
  const isOld = Boolean(version) && c && Number(version) !== c.version;
  const shown = isOld ? old.data : c;
  const loading = current.isPending || (isOld && old.isPending);
  const error = current.error ?? (isOld ? old.error : null);
  const earlier = (c?.versions ?? []).filter((v: any) => v.version !== c?.version);
  return (
    <>
      <TopBar title={c?.title ?? "Policy"} sub={shown ? `v${shown.version} · from ${longYearDate(shown.effectiveFrom)}` : undefined} back />
      <main className="bd">
        {loading ? <Skeleton h={320} /> : error ? <ErrorState title="Couldn't load this policy" onRetry={() => { current.refetch(); old.refetch(); }} /> : (
          <>
            {isOld ? (
              <Banner tone="warn" icon="info">
                <p className="p"><span className="b">This is an old version (v{shown.version}).</span> <Link className="lnk" to={`/policies/${slug}`}>Read the current one (v{c.version})</Link></p>
              </Banner>
            ) : c.version > 1 && c.changeNote ? (
              <Banner tone="info" icon="info" role="status">
                <p className="p"><span className="b">New in v{c.version}:</span> {c.changeNote}</p>
              </Banner>
            ) : null}
            {shown.body && (
              <article className="card md">
                <Markdown text={shown.body} />
              </article>
            )}
            {shown.fileUrl && (
              <Suspense fallback={<div className="center" style={{ padding: 40 }}><Spinner /></div>}>
                <PdfView url={shown.fileUrl} title={c.title} />
              </Suspense>
            )}
            {(earlier.length > 0 || shown.fileUrl) && (
              <div className="row sp">
                {earlier.length > 0 ? (
                  <button className="lnk" aria-expanded={showVersions} onClick={() => setShowVersions(!showVersions)}>Earlier versions ({earlier.length})</button>
                ) : <span />}
                {shown.fileUrl && (
                  <a className="btn sm sec" href={shown.fileUrl} target="_blank" rel="noreferrer" download><Icon name="download" size="s" />PDF</a>
                )}
              </div>
            )}
            {showVersions && (
              <div className="list">
                {c.versions.map((v: any) => (
                  <Link key={v.version} to={v.version === c.version ? `/policies/${slug}` : `/policies/${slug}/v/${v.version}`} className="li" style={{ padding: "8px 16px" }}>
                    <span className="col" style={{ gap: 0, flex: 1 }}>
                      <span className="p b">v{v.version}{v.version === c.version ? " · current" : ""}</span>
                      <span className="s">From {longYearDate(v.effectiveFrom)}{v.changeNote ? ` · ${v.changeNote}` : ""}</span>
                    </span>
                    <Icon name="next" size="s" />
                  </Link>
                ))}
              </div>
            )}
          </>
        )}
      </main>
      {c && !isOld && !loading && !error && (
        <div className="foot">
          {c.ackedAt ? (
            <p className="r8 s" style={{ justifyContent: "center", color: "var(--green-ink, #035E46)", minHeight: 40 }}><Icon name="check" size="s" />You confirmed you read v{c.version} on {longYearDate(String(c.ackedAt).slice(0, 10))}.</p>
          ) : (
            <button className="btn" disabled={ack.isPending} onClick={() => ack.mutate()}>{ack.isPending ? <Spinner white /> : null}I have read this</button>
          )}
        </div>
      )}
    </>
  );
}
