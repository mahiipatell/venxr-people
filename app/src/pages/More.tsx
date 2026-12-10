// More: profile, policies, notifications, and the admin area for HR and super-admins.
import { Link, useNavigate, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Bell, ChevronRight, ClipboardCheck, FileText, LogOut, MapPin, Search, Settings2, UserRound, Users } from "lucide-react";
import { shortDate } from "@venxr/shared/src/dates";
import { api } from "../lib/api";
import { useAuth, useMe } from "../lib/auth";
import { ago } from "../lib/format";
import { Page, useNotifications } from "../components/Layout";
import { Avatar, Card, Empty, ErrorNote, Input, Skeleton } from "../components/ui";
import { Markdown } from "../components/Markdown";

export function More() {
  const me = useMe();
  const { signOut } = useAuth();
  const navigate = useNavigate();
  return (
    <Page title="More">
      <Card onClick={() => navigate(`/people/${me.id}`)} className="flex items-center gap-3">
        <Avatar name={me.name} url={me.photoUrl} size={52} />
        <span className="flex-1">
          <span className="block font-heading font-bold text-navy">{me.name}</span>
          <span className="block text-xs text-muted">{me.designation}</span>
        </span>
        <ChevronRight className="text-navy" />
      </Card>

      <Menu
        items={[
          { to: "/onboarding", icon: UserRound, label: "Edit my details" },
          { to: "/policies", icon: FileText, label: "HR policies" },
          { to: "/notifications", icon: Bell, label: "Notifications" },
        ]}
      />

      {me.isHR && (
        <>
          <h2 className="mb-2 mt-6 font-heading text-base font-medium text-navy">HR admin</h2>
          <Menu
            items={[
              { to: "/admin/employees", icon: Users, label: "Employees and CSV import" },
              { to: "/admin/corrections", icon: ClipboardCheck, label: "Missed check-outs" },
              { to: "/admin/leave", icon: Settings2, label: "Leave rules and holidays" },
              ...(me.isSuperadmin ? [{ to: "/admin/locations", icon: MapPin, label: "Office locations" }] : []),
            ]}
          />
        </>
      )}

      <button onClick={signOut} className="mt-6 flex w-full items-center justify-center gap-2 rounded-full border border-coral bg-white py-3 font-bold text-navy">
        <LogOut size={18} /> Log out
      </button>
      <p className="mt-4 text-center text-xs text-muted">Venxr People · v1.0</p>
    </Page>
  );
}

function Menu({ items }: { items: { to: string; icon: any; label: string }[] }) {
  return (
    <Card className="mt-4 divide-y divide-lavender p-0">
      {items.map((i) => (
        <Link key={i.to} to={i.to} className="flex items-center gap-3 px-4 py-4 text-navy active:bg-lavender/40">
          <i.icon size={22} strokeWidth={2} />
          <span className="flex-1 text-sm font-medium">{i.label}</span>
          <ChevronRight size={18} />
        </Link>
      ))}
    </Card>
  );
}

export function Policies() {
  const navigate = useNavigate();
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);
  const list = useQuery({ queryKey: ["policies", debounced], queryFn: () => api<{ policies: any[] }>(`/policies?q=${encodeURIComponent(debounced)}`) });
  return (
    <Page title="HR policies" back>
      <div className="relative">
        <Search size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-muted" aria-hidden />
        <Input className="pl-11" placeholder="Search policies, for example “notice”" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search policies" />
      </div>
      <div className="mt-4 space-y-3">
        {list.isPending ? (
          <Skeleton className="h-40" />
        ) : list.data?.policies.length ? (
          list.data.policies.map((p) => (
            <Card key={p.slug} onClick={() => navigate(`/policies/${p.slug}`)}>
              <p className="text-xs text-muted">{p.category}</p>
              <p className="font-medium text-navy">{p.title}</p>
              {p.snippet && <p className="mt-1 line-clamp-2 text-xs text-graphite">…{p.snippet.replace(/[#*>]/g, "")}…</p>}
            </Card>
          ))
        ) : (
          <Empty title="No policy matches that search" />
        )}
      </div>
    </Page>
  );
}

export function PolicyDetail() {
  const { slug } = useParams();
  const q = useQuery({ queryKey: ["policy", slug], queryFn: () => api<any>(`/policies/${slug}`) });
  return (
    <Page title={q.data?.title ?? "Policy"} back>
      {q.isPending ? (
        <Skeleton className="h-64" />
      ) : q.error ? (
        <ErrorNote error={q.error} />
      ) : (
        <article>
          <p className="text-xs text-muted">
            {q.data.category} · Effective {shortDate(q.data.effectiveFrom)} {q.data.effectiveFrom.slice(0, 4)} · Version {q.data.version}
          </p>
          <div className="mt-4">
            <Markdown text={q.data.body} />
          </div>
        </article>
      )}
    </Page>
  );
}

export function Notifications() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const notes = useNotifications();
  const markRead = useMutation({
    mutationFn: () => api("/notifications/read", { body: {} }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["notifications"] }),
  });
  useEffect(() => {
    if (notes.data?.unread) markRead.mutate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notes.data?.unread]);
  return (
    <Page title="Notifications" back>
      {notes.isPending ? (
        <Skeleton className="h-40" />
      ) : notes.data?.items.length ? (
        <Card className="divide-y divide-lavender p-0">
          {notes.data.items.map((n) => (
            <button key={n.id} onClick={() => n.link && navigate(n.link)} className="flex w-full gap-3 px-4 py-3 text-left">
              {!n.readAt && <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full bg-sky" aria-label="Unread" />}
              <span className="flex-1">
                <span className="block text-sm font-medium text-navy">{n.title}</span>
                {n.body && <span className="block text-sm text-graphite">{n.body}</span>}
                <span className="block text-xs text-muted">{ago(n.createdAt)}</span>
              </span>
            </button>
          ))}
        </Card>
      ) : (
        <Empty icon={<Bell size={36} strokeWidth={1.75} />} title="No notifications yet" body="Approvals and updates on your requests appear here." />
      )}
    </Page>
  );
}
