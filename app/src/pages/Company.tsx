// Company tab (design E10): People (your reporting line, teams, search), Badges (the
// recognition feed) and Policies (search, filter by category, read and acknowledge).
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { useMe } from "../lib/auth";
import { ago, longYearDate } from "../lib/format";
import { Avatar, EmptyState, ErrorState, Icon, Skeleton, TopBar, cx, type IconName } from "../components/kit";
import { GiveSheet } from "./Badges";

type OrgPerson = { id: string; name: string; designation: string; department: string; managerId: string | null; photoUrl: string | null };

const TABS = [
  { key: "people", label: "People", to: "/company" },
  { key: "badges", label: "Badges", to: "/company/badges" },
  { key: "policies", label: "Policies", to: "/company/policies" },
] as const;

export default function Company() {
  const { tab = "people" } = useParams();
  const navigate = useNavigate();
  const org = useQuery({ queryKey: ["org"], queryFn: () => api<{ people: OrgPerson[] }>("/people/org"), staleTime: 5 * 60_000 });
  const count = org.data?.people.length;
  return (
    <>
      <TopBar title="Company" sub={count ? `Venxr · ${count} ${count === 1 ? "person" : "people"}` : "Venxr"} />
      <main className="bd pb">
        <div className="seg" role="tablist" aria-label="Company">
          {TABS.map((t) => (
            <button key={t.key} role="tab" aria-selected={tab === t.key} className={tab === t.key ? "on" : ""} onClick={() => navigate(t.to, { replace: true })}>
              {t.label}
            </button>
          ))}
        </div>
        {tab === "badges" ? <BadgesTab /> : tab === "policies" ? <PoliciesTab /> : <PeopleTab org={org} />}
      </main>
    </>
  );
}

function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <label className="in find" role="search">
      <Icon name="search" size="s" />
      <input type="search" value={value} placeholder={placeholder} aria-label={placeholder} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

function useDebounced(v: string, ms = 250) {
  const [d, setD] = useState(v);
  useEffect(() => {
    const t = setTimeout(() => setD(v.trim()), ms);
    return () => clearTimeout(t);
  }, [v, ms]);
  return d;
}

function PersonLi({ p, sub, me, to }: { p: { id: string; name: string; photoUrl?: string | null }; sub: string; me?: boolean; to?: string }) {
  return (
    <Link to={to ?? `/people/${p.id}`} className="li" style={{ padding: "8px 16px", ...(me ? { boxShadow: "inset 0 0 0 2px var(--navy)" } : {}) }}>
      <Avatar name={p.name} photoUrl={p.photoUrl} tint={me ? "l2" : "l3"} />
      <span className="col" style={{ gap: 0, flex: 1, minWidth: 0 }}>
        <span className="p b ell" style={{ color: "var(--navy)" }}>{me ? "You" : p.name}</span>
        <span className="s ell">{sub}</span>
      </span>
      <Icon name="next" size="s" />
    </Link>
  );
}

function PeopleTab({ org }: { org: ReturnType<typeof useQuery<{ people: OrgPerson[] }>> }) {
  const me = useMe();
  const [params, setParams] = useSearchParams();
  const team = params.get("team");
  const [q, setQ] = useState("");
  const debounced = useDebounced(q);
  const mine = useQuery({ queryKey: ["person", me.id], queryFn: () => api<any>(`/people/${me.id}`) });
  const found = useQuery({
    queryKey: ["people-search", debounced],
    queryFn: () => api<{ people: any[] }>(`/people?q=${encodeURIComponent(debounced)}`),
    enabled: debounced.length > 0,
  });
  const teams = useMemo(() => {
    const by = new Map<string, number>();
    for (const p of org.data?.people ?? []) by.set(p.department || "Other", (by.get(p.department || "Other") ?? 0) + 1);
    return [...by.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [org.data]);

  return (
    <>
      <SearchBox value={q} onChange={setQ} placeholder="Search by name, team or role" />
      {debounced ? (
        found.isPending ? <Skeleton h={160} /> : found.error ? <ErrorState title="Couldn't search" onRetry={() => found.refetch()} /> : found.data!.people.length === 0 ? (
          <EmptyState icon="search" title="No one matches" body="Try a first name, a team like Product, or a role." />
        ) : (
          <div className="list">
            {found.data!.people.map((p) => <PersonLi key={p.id} p={p} me={p.id === me.id} to={p.id === me.id ? "/profile" : undefined} sub={[p.designation, p.department].filter(Boolean).join(" · ")} />)}
          </div>
        )
      ) : team ? (
        <section className="col" style={{ gap: 16 }} aria-labelledby="tm">
          <div className="row sp">
            <p className="fl" id="tm">{team} · {(org.data?.people ?? []).filter((p) => (p.department || "Other") === team).length} people</p>
            <button className="lnk" style={{ fontSize: 12 }} onClick={() => setParams({}, { replace: true })}>All teams</button>
          </div>
          <div className="list">
            {(org.data?.people ?? []).filter((p) => (p.department || "Other") === team).map((p) => (
              <PersonLi key={p.id} p={p} me={p.id === me.id} to={p.id === me.id ? "/profile" : undefined} sub={p.designation} />
            ))}
          </div>
        </section>
      ) : (
        <>
          <section className="col" style={{ gap: 16 }} aria-labelledby="yl">
            <div className="row sp">
              <p className="fl" id="yl">Your reporting line</p>
              <Link to="/org" className="lnk" style={{ fontSize: 12 }}>Org chart</Link>
            </div>
            {mine.isPending ? <Skeleton h={160} /> : mine.error ? <ErrorState title="Couldn't load your reporting line" onRetry={() => mine.refetch()} /> : (
              <div className="col" style={{ gap: 16 }}>
                {[...(mine.data.chain ?? []), null].map((c: any, i: number, all: any[]) => (
                  <div key={c?.id ?? "me"} style={{ position: "relative" }}>
                    {c ? (
                      <PersonLi p={c} sub={i === all.length - 2 ? `${c.designation} · your manager` : c.designation} />
                    ) : (
                      <PersonLi p={{ id: me.id, name: me.name, photoUrl: me.photoUrl }} me to="/profile" sub={me.designation ?? ""} />
                    )}
                    {c && <span aria-hidden="true" className="chainline" />}
                  </div>
                ))}
              </div>
            )}
          </section>
          {mine.data?.reports?.length > 0 && (
            <section className="col" style={{ gap: 8 }} aria-labelledby="rp">
              <p className="fl" id="rp">Reports to you · {mine.data.reports.length}</p>
              <div className="list">
                {mine.data.reports.map((r: any) => <PersonLi key={r.id} p={r} sub={r.designation} />)}
              </div>
            </section>
          )}
          <p className="fl">Teams</p>
          {org.isPending ? <Skeleton h={112} /> : (
            <div className="list">
              {teams.map(([name, n]) => (
                <button key={name} className="li" style={{ padding: "8px 16px", minHeight: 48, border: 0, width: "100%", cursor: "pointer", textAlign: "left" }} onClick={() => setParams({ team: name })}>
                  <span className="p b" style={{ flex: 1, color: "var(--navy)" }}>{name}</span>
                  <span className="s">{n} {n === 1 ? "person" : "people"}</span>
                  <Icon name="next" size="s" />
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </>
  );
}

function monthOf(iso: string) {
  return new Date(iso).toLocaleDateString("en-GB", { month: "short", timeZone: "Asia/Kolkata" });
}

function BadgesTab() {
  const me = useMe();
  const [giving, setGiving] = useState(false);
  const mine = useQuery({ queryKey: ["badges", "of", me.id], queryFn: () => api<{ items: any[] }>(`/badges/of/${me.id}`) });
  const feed = useQuery({ queryKey: ["badges", "feed"], queryFn: () => api<{ items: any[] }>("/badges/feed") });
  const n = mine.data?.items.length ?? 0;
  const latest = mine.data?.items[0];
  const canAward = me.isHR || me.isManager;
  return (
    <>
      {mine.data && (
        <div className="card" style={{ flexDirection: "row", alignItems: "center", gap: 16, background: "var(--lil-bg)", boxShadow: "none" }}>
          <span className="sq" style={{ background: "#fff" }}><Icon name="award" /></span>
          <p className="p" style={{ flex: 1 }}>
            {n > 0 ? (
              <><span className="b">You have {n} {n === 1 ? "badge" : "badges"}.</span> {latest.badgeName}{latest.givenByName ? `, from ${latest.givenByName.split(" ")[0]}` : ""} in {monthOf(latest.awardedAt)}.</>
            ) : (
              <><span className="b">No badges yet.</span> {canAward ? "Recognise someone on your team." : "Nominate a teammate who helped you."}</>
            )}
          </p>
        </div>
      )}
      {feed.isPending ? <><Skeleton h={120} /><Skeleton h={120} /></> : feed.error ? <ErrorState title="Couldn't load badges" onRetry={() => feed.refetch()} /> : feed.data!.items.length === 0 ? (
        <EmptyState icon="award" title="No badges given yet" body="When someone is recognised, it shows up here for everyone." />
      ) : (
        feed.data!.items.map((b) => (
          <article key={b.id} className="card" style={{ gap: 8 }}>
            <div className="row" style={{ gap: 16, alignItems: "flex-start" }}>
              <span className="sq lil" style={{ width: 48, height: 48 }}><Icon name={(b.icon || "award") as IconName} /></span>
              <div className="col" style={{ gap: 0, flex: 1, minWidth: 0 }}>
                <p className="p"><Link to={`/people/${b.userId}`} className="b" style={{ color: "inherit", textDecoration: "none" }}>{b.userName}</Link> got <span className="b">{b.badgeName}</span></p>
                <p className="s">{b.givenByName ? `from ${b.givenByName} · ` : ""}{ago(b.awardedAt)}</p>
              </div>
            </div>
            {b.citation && <p className="p quote">"{b.citation}"</p>}
          </article>
        ))
      )}
      <button className="btn sec" onClick={() => setGiving(true)}><Icon name="award" size="s" />{canAward ? "Give a badge" : "Nominate for a badge"}</button>
      {giving && <GiveSheet canAward={canAward} onClose={() => setGiving(false)} />}
    </>
  );
}

function PoliciesTab() {
  const [q, setQ] = useState("");
  const [cat, setCat] = useState<string | null>(null);
  const debounced = useDebounced(q);
  const list = useQuery({ queryKey: ["policies", debounced], queryFn: () => api<{ policies: any[] }>(`/policies?q=${encodeURIComponent(debounced)}`) });
  const all = useQuery({ queryKey: ["policies", ""], queryFn: () => api<{ policies: any[] }>("/policies") });
  const cats = [...new Set((all.data?.policies ?? []).map((p) => p.category as string))].sort();
  const shown = (list.data?.policies ?? []).filter((p) => !cat || p.category === cat);
  return (
    <>
      <SearchBox value={q} onChange={setQ} placeholder="Search policies" />
      {cats.length > 1 && (
        <div className="r8 hscroll" role="group" aria-label="Filter by category">
          <button className={cx("chip", !cat && "sel")} aria-pressed={!cat} onClick={() => setCat(null)}>All</button>
          {cats.map((c) => <button key={c} className={cx("chip", cat === c && "sel")} aria-pressed={cat === c} onClick={() => setCat(cat === c ? null : c)}>{c}</button>)}
        </div>
      )}
      {list.isPending ? <><Skeleton h={72} /><Skeleton h={72} /></> : list.error ? <ErrorState title="Couldn't load policies" onRetry={() => list.refetch()} /> : shown.length === 0 ? (
        <EmptyState icon="book" title="Nothing matches" body="Try another word, like leave, WFH or holiday." />
      ) : (
        <div className="list">
          {shown.map((p) => (
            <Link key={p.slug} to={`/policies/${p.slug}`} className="li">
              <span className="sq"><Icon name="file" /></span>
              <span className="col" style={{ gap: 0, flex: 1, minWidth: 0 }}>
                <span className="p b" style={{ color: "var(--navy)" }}>{p.title}</span>
                <span className="s">{p.snippet ? `…${p.snippet}…` : `v${p.version} · from ${longYearDate(p.effectiveFrom)}`}</span>
              </span>
              {!p.acked ? <span className="st nv">{p.version > 1 ? "Updated" : "New"}</span> : <Icon name="next" size="s" />}
            </Link>
          ))}
        </div>
      )}
    </>
  );
}

export function HowToStart() {
  return (
    <>
      <TopBar title="How to start" back />
      <main className="bd pb">
        <section className="card" style={{ gap: 8 }}>
          <h2 className="t3">1. Check in every day</h2>
          <p className="p">On Home, tap <b>Check in</b> inside the office. The first time, allow location: it's read only when you tap Check in or Check out. Tap <b>Check out</b> when you finish; you can check out anywhere.</p>
        </section>
        <section className="card" style={{ gap: 8 }}>
          <h2 className="t3">2. Wednesdays are WFH</h2>
          <p className="p">Every Wednesday you can check in from anywhere, no request needed. Need to be in office on a Wednesday? Swap it for another day that week under <b>Request WFH → Swap Wed</b>.</p>
        </section>
        <section className="card" style={{ gap: 8 }}>
          <h2 className="t3">3. Leave</h2>
          <p className="p">You get 24 earned leaves for the year, all available from the start: take them whenever you like (joining mid-year gets 2 for each month left; 1 a month while on probation or as an intern). Leave of 3 or more days needs a week's notice. Half days (10:00–2:30 or 2:30–7:00) are for earned leave only. Tap <b>Apply leave</b> on Home.</p>
        </section>
        <section className="card" style={{ gap: 8 }}>
          <h2 className="t3">4. Extended WFH and Women's health</h2>
          <p className="p"><b>Extended WFH</b> is one stretch, asked a week ahead, approved by your manager (7 working days until 31 March 2027). <b>Women's health WFH</b>: up to 2 days a month, on the day itself, no approval; your manager only hears that you're working from home.</p>
        </section>
        <section className="card" style={{ gap: 8 }}>
          <h2 className="t3">5. Who approves</h2>
          <p className="p">Requests go to your manager. If they're on leave, it goes to whoever covers for them. Track everything under <b>Requests</b>; you'll get a notification when it's decided.</p>
        </section>
        <section className="card" style={{ gap: 8 }}>
          <h2 className="t3">6. Something wrong?</h2>
          <p className="p">No login code: check Junk. Outside the office radius: step near a window and retry. Forgot to check out: the app asks you the next morning. Anything else: <b>Menu → Report a problem</b>.</p>
        </section>
      </main>
    </>
  );
}
