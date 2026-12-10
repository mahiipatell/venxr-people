// Organisation hierarchy (brief M7): who reports to whom, as a tree you can open and close,
// search, and tap through to a profile. A Departments view groups the same people by team.
import { Fragment, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { useMe } from "../lib/auth";
import { Avatar, EmptyState, ErrorState, Icon, Skeleton, TopBar, cx } from "../components/kit";

interface P {
  id: string;
  name: string;
  designation: string;
  department: string;
  managerId: string | null;
  photoUrl: string | null;
}

export default function OrgChart() {
  const me = useMe();
  const q = useQuery({ queryKey: ["org"], queryFn: () => api<{ people: P[] }>("/people/org"), staleTime: 60_000 });
  const [view, setView] = useState<"tree" | "dept">("tree");
  const [search, setSearch] = useState("");
  const people = q.data?.people ?? [];

  const { byId, kids, roots, countBelow } = useMemo(() => {
    const byId = new Map(people.map((p) => [p.id, p]));
    const kids = new Map<string, P[]>();
    const roots: P[] = [];
    for (const p of people) {
      if (p.managerId && byId.has(p.managerId)) {
        const list = kids.get(p.managerId) ?? [];
        list.push(p);
        kids.set(p.managerId, list);
      } else roots.push(p);
    }
    // Bigger teams first at the top, then by name.
    const below = new Map<string, number>();
    const count = (id: string, seen = new Set<string>()): number => {
      if (below.has(id)) return below.get(id)!;
      if (seen.has(id)) return 0;
      seen.add(id);
      const n = (kids.get(id) ?? []).reduce((s, k) => s + 1 + count(k.id, seen), 0);
      below.set(id, n);
      return n;
    };
    for (const p of people) count(p.id);
    roots.sort((a, b) => (below.get(b.id)! - below.get(a.id)!) || a.name.localeCompare(b.name));
    return { byId, kids, roots, countBelow: below };
  }, [people]);

  const chainOf = (id: string) => {
    const out: P[] = [];
    let cur = byId.get(id)?.managerId ?? null;
    while (cur && byId.has(cur) && out.length < 20) {
      out.unshift(byId.get(cur)!);
      cur = byId.get(cur)!.managerId;
    }
    return out;
  };

  // Open by default: the top level, and the path down to me.
  const [open, setOpen] = useState<Set<string> | null>(null);
  const opened = open ?? new Set<string>([...roots.map((r) => r.id), ...chainOf(me.id).map((c) => c.id)]);
  const toggle = (id: string) => {
    const next = new Set(opened);
    next.has(id) ? next.delete(id) : next.add(id);
    setOpen(next);
  };
  const allOpen = () => setOpen(new Set(people.filter((p) => kids.has(p.id)).map((p) => p.id)));
  const findMe = () => {
    setSearch("");
    setView("tree");
    setOpen(new Set([...opened, ...chainOf(me.id).map((c) => c.id)]));
    setTimeout(() => document.getElementById(`org-${me.id}`)?.scrollIntoView({ block: "center", behavior: "smooth" }), 50);
  };

  const term = search.trim().toLowerCase();
  const matches = term
    ? people.filter((p) => `${p.name} ${p.designation} ${p.department}`.toLowerCase().includes(term)).slice(0, 50)
    : [];

  const departments = useMemo(() => {
    const m = new Map<string, P[]>();
    for (const p of people) m.set(p.department || "No department", [...(m.get(p.department || "No department") ?? []), p]);
    return [...m.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  }, [people]);

  const renderNode = (p: P, depth: number) => {
    const children = (kids.get(p.id) ?? []).slice().sort((a, b) => a.name.localeCompare(b.name));
    const isOpen = opened.has(p.id);
    const total = countBelow.get(p.id) ?? 0;
    return (
      <li key={p.id} className="org-li">
        <div id={`org-${p.id}`} className={cx("org-node", p.id === me.id && "me")}>
          <Link to={`/people/${p.id}`} className="org-who">
            <Avatar name={p.name} photoUrl={p.photoUrl} size="sm" />
            <span className="col" style={{ gap: 0, minWidth: 0 }}>
              <span className="p b ell">{p.name}{p.id === me.id && <span className="s"> · you</span>}</span>
              <span className="s ell">{p.designation}</span>
            </span>
          </Link>
          {children.length > 0 && (
            <button className="org-tog" aria-expanded={isOpen} aria-label={`${isOpen ? "Hide" : "Show"} ${children.length} ${children.length === 1 ? "person" : "people"} reporting to ${p.name}`} onClick={() => toggle(p.id)}>
              <span>{children.length}{total > children.length ? <span className="s"> · {total}</span> : null}</span>
              <Icon name={isOpen ? "down" : "next"} size="s" />
            </button>
          )}
        </div>
        {isOpen && children.length > 0 && (
          <ul className="org-kids">
            {children.map((c) => renderNode(c, depth + 1))}
          </ul>
        )}
      </li>
    );
  };

  return (
    <>
      <TopBar title="Org chart" sub={q.data ? `${people.length} people · tap a name for their profile` : " "} back />
      <main className="bd">
        <div className="seg" role="tablist" aria-label="Org chart view">
          <button role="tab" aria-selected={view === "tree"} className={cx(view === "tree" && "on")} onClick={() => setView("tree")}>Reporting lines</button>
          <button role="tab" aria-selected={view === "dept"} className={cx(view === "dept" && "on")} onClick={() => setView("dept")}>Departments</button>
        </div>
        <label className="search" style={{ width: "100%" }}>
          <Icon name="search" />
          <input type="search" placeholder="Search by name, role or team" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search the org chart" />
        </label>
        {q.isPending ? (
          <><Skeleton h={64} /><Skeleton h={64} /><Skeleton h={64} /></>
        ) : q.error ? (
          <ErrorState title="Couldn't load the org chart" onRetry={() => q.refetch()} />
        ) : term ? (
          matches.length === 0 ? (
            <EmptyState icon="search" title="No one matches" body="Try a first name, a role or a team." />
          ) : (
            <div className="list">
              {matches.map((p) => {
                const chain = chainOf(p.id);
                return (
                  <Link key={p.id} to={`/people/${p.id}`} className="li" style={{ padding: "8px 16px" }}>
                    <Avatar name={p.name} photoUrl={p.photoUrl} />
                    <span className="col" style={{ gap: 0, flex: 1, minWidth: 0 }}>
                      <span className="p b">{p.name}</span>
                      <span className="s">{p.designation} · {p.department}</span>
                      <span className="s ell">{chain.length ? `Reports to ${chain.map((c) => c.name.split(" ")[0]).join(" › ")}` : "Top of the chart"}</span>
                    </span>
                  </Link>
                );
              })}
            </div>
          )
        ) : view === "tree" ? (
          <>
            <div className="r8 sp">
              <button className="lnk" onClick={findMe}><Icon name="target" size="s" /> Find me</button>
              <span className="r8">
                <button className="lnk" onClick={allOpen}>Open all</button>
                <span className="s">·</span>
                <button className="lnk" onClick={() => setOpen(new Set())}>Close all</button>
              </span>
            </div>
            <ul className="org-root">
              {roots.map((r) => renderNode(r, 0))}
            </ul>
            <p className="hint"><Icon name="info" size="s" />The number shows direct reports; the second number counts everyone below them.</p>
          </>
        ) : (
          departments.map(([dept, list]) => (
            <Fragment key={dept}>
              <h2 className="s b" style={{ color: "var(--navy)" }}>{dept} · {list.length}</h2>
              <div className="list">
                {list.map((p) => {
                  const mgr = p.managerId ? byId.get(p.managerId) : null;
                  return (
                    <Link key={p.id} to={`/people/${p.id}`} className="li" style={{ padding: "8px 16px" }}>
                      <Avatar name={p.name} photoUrl={p.photoUrl} size="sm" />
                      <span className="col" style={{ gap: 0, flex: 1, minWidth: 0 }}>
                        <span className="p b">{p.name}</span>
                        <span className="s ell">{p.designation}{mgr ? ` · reports to ${mgr.name}` : ""}</span>
                      </span>
                    </Link>
                  );
                })}
              </div>
            </Fragment>
          ))
        )}
      </main>
    </>
  );
}
