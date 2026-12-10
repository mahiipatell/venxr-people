// Badges (brief M4): the company feed, giving a badge (HR and managers for their line) or
// nominating someone (everyone else), and the badge list on a profile.
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "../lib/api";
import { useMe } from "../lib/auth";
import { ago, longYearDate } from "../lib/format";
import { Avatar, EmptyState, ErrorState, ErrorText, Field, Icon, Sheet, Skeleton, Spinner, TopBar, cx, useToast, type IconName } from "../components/kit";

export interface Badge { id: string; name: string; icon: string; description: string; active: boolean; awarded?: number }

export function BadgeIcon({ icon, size = 40 }: { icon: string; size?: number }) {
  return (
    <span className="badge-ico" style={{ width: size, height: size }} aria-hidden="true">
      <Icon name={icon as IconName} size={size >= 40 ? undefined : "s"} />
    </span>
  );
}

export default function Badges() {
  const me = useMe();
  const [giving, setGiving] = useState(false);
  const feed = useInfiniteQuery({
    queryKey: ["badge-feed"],
    queryFn: ({ pageParam }) => api<{ items: any[]; next: string | null }>(`/badges/feed${pageParam ? `?before=${encodeURIComponent(pageParam)}` : ""}`),
    initialPageParam: "",
    getNextPageParam: (last) => last.next ?? undefined,
  });
  const items = feed.data?.pages.flatMap((p) => p.items) ?? [];
  const canAward = me.isHR || me.isManager;
  return (
    <>
      <TopBar title="Badges" sub="Recognition from across Venxr" back />
      <main className="bd">
        <button className="btn" onClick={() => setGiving(true)}><Icon name="star" />{canAward ? "Give a badge" : "Nominate someone"}</button>
        {!canAward && <p className="hint" style={{ marginTop: -8 }}><Icon name="info" size="s" />Their manager approves it before it shows here.</p>}
        {feed.isPending ? (
          <><Skeleton h={120} /><Skeleton h={120} /></>
        ) : feed.error ? (
          <ErrorState title="Couldn't load badges" onRetry={() => feed.refetch()} />
        ) : items.length === 0 ? (
          <EmptyState icon="star" title="No badges yet" body="Be the first to recognise someone's work." />
        ) : (
          <div className="list">
            {items.map((i) => (
              <article key={i.id} className="card" style={{ gap: 8, padding: 16 }}>
                <div className="row" style={{ gap: 12, alignItems: "flex-start" }}>
                  <BadgeIcon icon={i.icon} />
                  <div className="col" style={{ gap: 0, flex: 1, minWidth: 0 }}>
                    <p className="p"><Link to={`/people/${i.userId}`} className="b" style={{ color: "inherit" }}>{i.userName}</Link> got <span className="b">{i.badgeName}</span></p>
                    <p className="s">{i.designation} · {ago(i.awardedAt)}</p>
                  </div>
                </div>
                <blockquote className="quote">“{i.citation}”</blockquote>
                <p className="s">{i.viaNomination ? `Nominated by ${i.givenByName ?? "a colleague"}` : `From ${i.givenByName ?? "HR"}`}</p>
              </article>
            ))}
            {feed.hasNextPage && (
              <button className="btn sec" disabled={feed.isFetchingNextPage} onClick={() => feed.fetchNextPage()}>{feed.isFetchingNextPage && <Spinner />}Show more</button>
            )}
          </div>
        )}
      </main>
      {giving && <GiveSheet canAward={canAward} onClose={() => setGiving(false)} />}
    </>
  );
}

export function GiveSheet({ canAward, onClose, to }: { canAward: boolean; onClose: () => void; to?: { id: string; name: string } }) {
  const me = useMe();
  const qc = useQueryClient();
  const toast = useToast();
  const badges = useQuery({ queryKey: ["badges"], queryFn: () => api<{ badges: Badge[] }>("/badges") });
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);
  const people = useQuery({
    queryKey: ["people", debounced, "pick"],
    queryFn: () => api<{ people: any[] }>(`/people?q=${encodeURIComponent(debounced)}`),
    enabled: !to && debounced.length > 0,
  });
  const [person, setPerson] = useState<{ id: string; name: string } | null>(to ?? null);
  const [badgeId, setBadgeId] = useState("");
  const [citation, setCitation] = useState("");
  const give = useMutation({
    mutationFn: () => api<{ status: string }>("/badges/award", { body: { badgeId, userId: person!.id, citation: citation.trim() } }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["badge-feed"] });
      qc.invalidateQueries({ queryKey: ["badges-of"] });
      toast({
        text: r.status === "awarded" ? `${person!.name.split(" ")[0]} got the badge. They've been told.` : `Nomination sent. ${person!.name.split(" ")[0]}'s manager decides.`,
        wide: true,
      });
      onClose();
    },
  });
  const active = useMemo(() => (badges.data?.badges ?? []).filter((b) => b.active), [badges.data]);
  const err = give.error instanceof ApiError ? give.error : null;
  const ready = person && badgeId && citation.trim().length >= 5;
  return (
    <Sheet title={canAward ? "Give a badge" : "Nominate someone"} onClose={onClose}>
      <form className="col" style={{ gap: 16, maxHeight: "70vh", overflow: "auto" }} onSubmit={(e) => { e.preventDefault(); if (ready) give.mutate(); }}>
        <Field label="Who" required htmlFor="bp">
          {person ? (
            <div className="li" style={{ padding: "8px 16px" }}>
              <span className="p b" style={{ flex: 1 }}>{person.name}</span>
              {!to && <button type="button" className="lnk" onClick={() => setPerson(null)}>Change</button>}
            </div>
          ) : (
            <>
              <input id="bp" className="in" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Type a name" autoComplete="off" />
              {people.data && (
                <div className="list" style={{ maxHeight: 220, overflow: "auto" }}>
                  {people.data.people.filter((p) => p.id !== me.id).slice(0, 8).map((p) => (
                    <button type="button" key={p.id} className="li" style={{ padding: "8px 16px", textAlign: "left", cursor: "pointer" }} onClick={() => setPerson({ id: p.id, name: p.name })}>
                      <Avatar name={p.name} photoUrl={p.photoUrl} size="sm" />
                      <span className="col" style={{ gap: 0 }}><span className="p b">{p.name}</span><span className="s">{p.designation}</span></span>
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </Field>
        <div className="f">
          <p className="fl" id="bb">Badge <span className="req" aria-hidden="true">*</span></p>
          {badges.isPending ? <Skeleton h={80} /> : (
            <div className="badge-grid" role="radiogroup" aria-labelledby="bb">
              {active.map((b) => (
                <button type="button" key={b.id} role="radio" aria-checked={badgeId === b.id} className={cx("badge-pick", badgeId === b.id && "on")} onClick={() => setBadgeId(b.id)}>
                  <BadgeIcon icon={b.icon} size={32} />
                  <span className="p b" style={{ fontSize: 13, lineHeight: "18px" }}>{b.name}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <Field label="Why" required htmlFor="bc" hint="One line on what they did. Everyone sees this.">
          <textarea id="bc" className="in" value={citation} maxLength={300} onChange={(e) => setCitation(e.target.value)} placeholder="e.g. Stayed late to fix the client report before the pitch" />
        </Field>
        {err && <ErrorText error={err} />}
        <button className="btn" disabled={!ready || give.isPending}>{give.isPending ? <Spinner white /> : <Icon name="star" />}{canAward ? "Give badge" : "Send nomination"}</button>
      </form>
    </Sheet>
  );
}

/** Badges someone has received, for profiles. */
export function BadgeShelf({ userId, name }: { userId: string; name: string }) {
  const q = useQuery({ queryKey: ["badges-of", userId], queryFn: () => api<{ items: any[] }>(`/badges/of/${userId}`) });
  if (q.isPending || q.error || q.data.items.length === 0) return null;
  return (
    <section className="col" style={{ gap: 8 }}>
      <h3 className="t3">{name.split(" ")[0]}'s badges · {q.data.items.length}</h3>
      <div className="list">
        {q.data.items.map((b) => (
          <div key={b.id} className="li" style={{ padding: "12px 16px", alignItems: "flex-start" }}>
            <BadgeIcon icon={b.icon} size={36} />
            <span className="col" style={{ gap: 0, flex: 1, minWidth: 0 }}>
              <span className="p b">{b.badgeName}</span>
              <span className="s">“{b.citation}”</span>
              <span className="s">{b.givenByName ? `From ${b.givenByName} · ` : ""}{longYearDate(String(b.awardedAt).slice(0, 10))}</span>
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}
