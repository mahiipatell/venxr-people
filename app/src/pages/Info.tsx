// Notifications (design: E08) and HR policies.
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { ago, longYearDate, todayIST } from "../lib/format";
import { Markdown } from "../components/Markdown";
import { EmptyState, ErrorState, Icon, Skeleton, TopBar } from "../components/kit";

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
  const tone = (n: any) => (/reject|declin|overdue|incomplete|missed/i.test(n.title) ? "bad" : /approv|cleared|welcome/i.test(n.title) ? "ok" : "");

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
      <main className="bd">
        {q.isPending ? (
          <><Skeleton h={72} /><Skeleton h={72} /></>
        ) : q.error ? (
          <ErrorState title="Couldn't load notifications" onRetry={() => q.refetch()} />
        ) : q.data.items.length === 0 ? (
          <EmptyState icon="bell" title="No notifications yet" body="Approvals, reminders and updates from HR show up here." />
        ) : (
          groups.map(([label, list]) =>
            list.length ? (
              <section key={label} className="col" style={{ gap: 8 }}>
                <h2 className="s b" style={{ color: "var(--navy)" }}>{label}</h2>
                <div className="list">
                  {list.map((n) => (
                    <button
                      key={n.id}
                      className="li"
                      style={{ alignItems: "flex-start" }}
                      onClick={() => {
                        if (!n.readAt) markAll.mutate();
                        if (n.link) navigate(n.link.replace(/^\/team\/approvals$/, "/approvals"));
                      }}
                    >
                      <span className={`ico m ${tone(n)}`}><Icon name={tone(n) === "bad" ? "warn" : tone(n) === "ok" ? "check" : "bell"} /></span>
                      <span className="col" style={{ gap: 0, flex: 1, minWidth: 0 }}>
                        <span className={n.readAt ? "p" : "p b"}>{n.title}</span>
                        {n.body && <span className="s">{n.body}</span>}
                        <span className="s">{ago(n.createdAt)}</span>
                      </span>
                      {!n.readAt && <span aria-label="Unread" style={{ width: 8, height: 8, borderRadius: 999, background: "var(--navy)", marginTop: 8, flex: "none" }} />}
                    </button>
                  ))}
                </div>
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
                  <span className="s">{p.snippet ? `…${p.snippet}…` : `${p.category} · v${p.version}`}</span>
                </span>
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
  const { slug } = useParams();
  const q = useQuery({ queryKey: ["policy", slug], queryFn: () => api<any>(`/policies/${slug}`) });
  return (
    <>
      <TopBar title={q.data?.title ?? "Policy"} sub={q.data ? `Version ${q.data.version} · from ${longYearDate(q.data.effectiveFrom)}` : undefined} back />
      <main className="bd">
        {q.isPending ? <Skeleton h={320} /> : q.error ? <ErrorState title="Couldn't load this policy" onRetry={() => q.refetch()} /> : (
          <article className="card md">
            <Markdown text={q.data.body} />
          </article>
        )}
      </main>
    </>
  );
}
