// HR: define badges (name, icon, description), edit them, and switch them off (brief M4).
import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BADGE_ICONS } from "@venxr/shared/src/schemas";
import { api } from "../../lib/api";
import { ErrorText, Field, Icon, Sheet, Skeleton, Spinner, Status, cx, useToast } from "../../components/kit";
import { BadgeIcon, type Badge } from "../Badges";
import { Head } from "./Admin";

export function BadgeAdmin() {
  const q = useQuery({ queryKey: ["badges"], queryFn: () => api<{ badges: Badge[] }>("/badges") });
  const [editing, setEditing] = useState<Badge | "new" | null>(null);
  return (
    <>
      <Head
        title="Badges"
        sub="Managers give these to people in their team; anyone can nominate. Awarded badges show on profiles and in the Badges feed."
        actions={<><Link to="/badges" className="btn sec sm">See the feed</Link><button className="btn sm" onClick={() => setEditing("new")}><Icon name="plus" size="s" />New badge</button></>}
      />
      {q.isPending ? <Skeleton h={240} /> : q.error ? <ErrorText error={q.error} /> : (
        <div className="tw">
          <table className="t">
            <thead><tr><th>Badge</th><th>Description</th><th>Given</th><th>Status</th><th><span className="sr">Edit</span></th></tr></thead>
            <tbody>
              {q.data.badges.map((b) => (
                <tr key={b.id}>
                  <td><div className="cell"><BadgeIcon icon={b.icon} size={36} /><span className="b">{b.name}</span></div></td>
                  <td>{b.description || "–"}</td>
                  <td>{b.awarded ?? 0}</td>
                  <td>{b.active ? <Status tone="ok">On</Status> : <Status tone="gry">Off</Status>}</td>
                  <td><button className="ib" aria-label={`Edit ${b.name}`} onClick={() => setEditing(b)}><Icon name="edit" /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && <BadgeSheet badge={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function BadgeSheet({ badge, onClose }: { badge: Badge | null; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState(badge?.name ?? "");
  const [icon, setIcon] = useState(badge?.icon ?? "star");
  const [description, setDescription] = useState(badge?.description ?? "");
  const [active, setActive] = useState(badge?.active ?? true);
  const save = useMutation({
    mutationFn: () =>
      badge
        ? api(`/hr/badges/${badge.id}`, { method: "PATCH", body: { name: name.trim(), icon, description: description.trim(), active } })
        : api("/hr/badges", { body: { name: name.trim(), icon, description: description.trim() } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["badges"] });
      toast({ text: badge ? "Badge saved" : `${name.trim()} is ready to give` });
      onClose();
    },
  });
  return (
    <Sheet title={badge ? `Edit ${badge.name}` : "New badge"} onClose={onClose}>
      <form className="col" style={{ gap: 16 }} onSubmit={(e) => { e.preventDefault(); if (name.trim().length >= 2) save.mutate(); }}>
        <Field label="Name" required htmlFor="bn"><input id="bn" className="in" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder="e.g. Client hero" /></Field>
        <div className="f">
          <p className="fl" id="bi">Icon</p>
          <div className="r8 wrap" role="radiogroup" aria-labelledby="bi">
            {BADGE_ICONS.map((i) => (
              <button type="button" key={i} role="radio" aria-checked={icon === i} aria-label={i} className={cx("badge-pick", icon === i && "on")} style={{ padding: 8 }} onClick={() => setIcon(i)}>
                <BadgeIcon icon={i} size={36} />
              </button>
            ))}
          </div>
        </div>
        <Field label="What it's for" htmlFor="bd"><input id="bd" className="in" value={description} maxLength={200} onChange={(e) => setDescription(e.target.value)} placeholder="e.g. Went the extra mile for a client" /></Field>
        {badge && (
          <label className="r8" style={{ cursor: "pointer" }}>
            <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} style={{ width: 20, height: 20 }} />
            <span className="p">On: people can give this badge. Turning it off keeps badges already given.</span>
          </label>
        )}
        <ErrorText error={save.error} />
        <button className="btn" disabled={name.trim().length < 2 || save.isPending}>{save.isPending && <Spinner white />}{badge ? "Save" : "Create badge"}</button>
      </form>
    </Sheet>
  );
}
