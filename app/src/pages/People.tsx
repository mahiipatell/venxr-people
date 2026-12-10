// Directory and profiles. Tapping a person opens their profile; managers and reports are links.
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Mail, Phone, Search } from "lucide-react";
import { GENDER_LABELS } from "@venxr/shared/src/constants";
import { shortDate } from "@venxr/shared/src/dates";
import { api } from "../lib/api";
import { useMe } from "../lib/auth";
import { Page } from "../components/Layout";
import { Avatar, Button, Card, Empty, ErrorNote, Input, Skeleton } from "../components/ui";

export function People() {
  const navigate = useNavigate();
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);
  const list = useInfiniteQuery({
    queryKey: ["people", debounced],
    queryFn: ({ pageParam }) => api<{ people: any[]; nextCursor: string | null }>(`/people?q=${encodeURIComponent(debounced)}${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ""}`),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const people = list.data?.pages.flatMap((p) => p.people) ?? [];
  return (
    <Page title="People">
      <div className="relative">
        <Search size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-muted" aria-hidden />
        <Input className="pl-11" placeholder="Search name, team or role" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search people" />
      </div>
      <div className="mt-4">
        {list.isPending ? (
          <Skeleton className="h-64" />
        ) : list.error ? (
          <ErrorNote error={list.error} />
        ) : people.length === 0 ? (
          <Empty title="No one matches that search" />
        ) : (
          <Card className="divide-y divide-lavender p-0">
            {people.map((p) => (
              <button key={p.id} onClick={() => navigate(`/people/${p.id}`)} className="flex w-full items-center gap-3 px-4 py-3 text-left active:bg-lavender/40">
                <Avatar name={p.name} url={p.photoUrl} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-navy">{p.name}</span>
                  <span className="block truncate text-xs text-muted">
                    {p.designation} · {p.department}
                  </span>
                </span>
              </button>
            ))}
          </Card>
        )}
        {list.hasNextPage && (
          <Button variant="secondary" full className="mt-3" loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>
            Show more
          </Button>
        )}
      </div>
    </Page>
  );
}

export function Profile() {
  const { id } = useParams();
  const me = useMe();
  const navigate = useNavigate();
  const q = useQuery({ queryKey: ["person", id], queryFn: () => api<any>(`/people/${id}`) });
  const p = q.data;
  return (
    <Page title={p?.name ?? "Profile"} back>
      {q.isPending ? (
        <Skeleton className="h-64" />
      ) : q.error ? (
        <ErrorNote error={q.error} />
      ) : (
        <>
          <div className="flex flex-col items-center text-center">
            <Avatar name={p.name} url={p.photoUrl} size={96} />
            <h2 className="mt-3 font-heading text-xl font-bold text-navy">{p.name}</h2>
            <p className="text-sm text-muted">
              {p.designation} · {p.department}
            </p>
          </div>
          <Card className="mt-5 divide-y divide-lavender p-0">
            <Row label="Email" value={<a className="inline-flex items-center gap-1 underline" href={`mailto:${p.email}`}><Mail size={14} />{p.email}</a>} />
            {p.phone && <Row label="Phone" value={<a className="inline-flex items-center gap-1 underline" href={`tel:${p.phone}`}><Phone size={14} />{p.phone}</a>} />}
            <Row label="Joined" value={`${shortDate(p.joiningDate)} ${p.joiningDate.slice(0, 4)}`} />
            <Row label="Manager" value={p.managerId ? <Link className="underline" to={`/people/${p.managerId}`}>{p.managerName}</Link> : "None"} />
            {p.gender && <Row label="Gender" value={GENDER_LABELS[p.gender as keyof typeof GENDER_LABELS]} />}
            {p.emergencyName && <Row label="Emergency contact" value={`${p.emergencyName} (${p.emergencyRelation}) · ${p.emergencyPhone}`} />}
          </Card>
          {p.reports?.length > 0 && (
            <>
              <h3 className="mb-2 mt-6 font-heading text-base font-medium text-navy">Reports to {p.name.split(" ")[0]} ({p.reports.length})</h3>
              <Card className="divide-y divide-lavender p-0">
                {p.reports.map((r: any) => (
                  <button key={r.id} onClick={() => navigate(`/people/${r.id}`)} className="flex w-full items-center gap-3 px-4 py-3 text-left">
                    <Avatar name={r.name} url={r.photoUrl} size={36} />
                    <span>
                      <span className="block text-sm font-medium text-navy">{r.name}</span>
                      <span className="block text-xs text-muted">{r.designation}</span>
                    </span>
                  </button>
                ))}
              </Card>
            </>
          )}
          {me.isHR && (
            <Button variant="secondary" full className="mt-6" onClick={() => navigate(`/admin/employees/${p.id}`)}>
              Open in HR admin
            </Button>
          )}
        </>
      )}
    </Page>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 px-4 py-3 text-sm">
      <span className="text-muted">{label}</span>
      <span className="text-right font-medium text-navy">{value}</span>
    </div>
  );
}
