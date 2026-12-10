// HR: policy document centre (brief M6). Upload a PDF as a new policy or as a new version
// (the old one is kept), hide or show a policy, and see who has read the current version.
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "../../lib/api";
import { longYearDate, todayIST } from "../../lib/format";
import { Avatar, ErrorText, Field, Icon, Sheet, Skeleton, Spinner, Status, cx, useToast } from "../../components/kit";
import { Head } from "./Admin";

interface Row {
  slug: string;
  title: string;
  category: string;
  effectiveFrom: string;
  version: number;
  active: boolean;
  hasPdf: boolean;
  readBy: number;
  people: number;
}

export function PolicyAdmin() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["hr-policies"], queryFn: () => api<{ policies: Row[] }>("/hr/policies") });
  const [form, setForm] = useState<{ mode: "new" } | { mode: "version"; row: Row } | null>(null);
  const [reads, setReads] = useState<Row | null>(null);
  const visibility = useMutation({
    mutationFn: (r: Row) => api(`/hr/policies/${r.slug}/visibility`, { body: { active: !r.active } }),
    onSuccess: (_x, r) => {
      qc.invalidateQueries({ queryKey: ["hr-policies"] });
      qc.invalidateQueries({ queryKey: ["policies"] });
      toast({ text: r.active ? `${r.title} is hidden from employees` : `${r.title} is visible again` });
    },
  });
  const categories = useMemo(() => [...new Set((q.data?.policies ?? []).map((p) => p.category))].sort(), [q.data]);

  return (
    <>
      <Head
        title="Policies"
        sub="Upload policy PDFs for everyone to read. A new upload becomes the current version; older ones are kept."
        actions={<button className="btn sm" onClick={() => setForm({ mode: "new" })}><Icon name="upload" size="s" />Upload policy</button>}
      />
      {q.isPending ? <Skeleton h={300} /> : q.error ? <ErrorText error={q.error} /> : (
        <div className="tw">
          <table className="t">
            <thead><tr><th>Policy</th><th>Category</th><th>Version</th><th>In effect from</th><th>Read by</th><th><span className="sr">Actions</span></th></tr></thead>
            <tbody>
              {q.data.policies.map((p) => (
                <tr key={p.slug} style={p.active ? undefined : { opacity: 0.6 }}>
                  <td>
                    <div className="col" style={{ gap: 0 }}>
                      <Link to={`/policies/${p.slug}`} className="b" style={{ color: "inherit" }}>{p.title}</Link>
                      <span className="s">{p.hasPdf ? "PDF" : "Text"}{p.active ? "" : " · hidden from employees"}</span>
                    </div>
                  </td>
                  <td>{p.category}</td>
                  <td>v{p.version}</td>
                  <td className="nw">{longYearDate(p.effectiveFrom)}</td>
                  <td>
                    <button className="lnk" onClick={() => setReads(p)}>{p.readBy} of {p.people}</button>
                  </td>
                  <td>
                    <div className="r8" style={{ justifyContent: "flex-end" }}>
                      <button className="btn sm sec" style={{ width: "auto" }} onClick={() => setForm({ mode: "version", row: p })}><Icon name="upload" size="s" />New version</button>
                      <button className="btn sm no" style={{ width: "auto" }} disabled={visibility.isPending} onClick={() => visibility.mutate(p)}>{p.active ? "Hide" : "Show"}</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="hint"><Icon name="info" size="s" />Everyone gets a notification when you upload a policy or a new version. "Read by" counts people who tapped "I have read this" on the current version.</p>
      {form && <UploadSheet mode={form} categories={categories} onClose={() => setForm(null)} />}
      {reads && <ReadsSheet row={reads} onClose={() => setReads(null)} />}
    </>
  );
}

function UploadSheet({ mode, categories, onClose }: { mode: { mode: "new" } | { mode: "version"; row: Row }; categories: string[]; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const row = mode.mode === "version" ? mode.row : null;
  const [title, setTitle] = useState(row?.title ?? "");
  const [category, setCategory] = useState(row?.category ?? "");
  const [newCategory, setNewCategory] = useState(false);
  const [effectiveFrom, setEffectiveFrom] = useState(todayIST());
  const [file, setFile] = useState<File | null>(null);
  const [note, setNote] = useState("");
  const save = useMutation({
    mutationFn: () => {
      const form = new FormData();
      if (file) form.append("file", file, file.name);
      form.append("title", title.trim());
      form.append("category", category.trim());
      form.append("effectiveFrom", effectiveFrom);
      if (note.trim()) form.append("note", note.trim());
      return api<any>(row ? `/hr/policies/${row.slug}/versions` : "/hr/policies", { form });
    },
    onSuccess: (p) => {
      qc.invalidateQueries({ queryKey: ["hr-policies"] });
      qc.invalidateQueries({ queryKey: ["policies"] });
      qc.invalidateQueries({ queryKey: ["policy", p.slug] });
      toast({ text: row ? `${p.title} is now version ${p.version}. Everyone was notified.` : `${p.title} is published. Everyone was notified.`, wide: true });
      onClose();
    },
  });
  const err = save.error instanceof ApiError ? save.error : null;
  const tooBig = file && file.size > 10 * 1024 * 1024;
  const ready = title.trim().length >= 2 && category.trim().length >= 2 && effectiveFrom && file && !tooBig;

  return (
    <Sheet title={row ? `New version of ${row.title}` : "Upload a policy"} onClose={onClose}>
      <form className="col" style={{ gap: 16 }} onSubmit={(e) => { e.preventDefault(); if (ready) save.mutate(); }}>
        <Field label="Policy PDF" required htmlFor="pf" hint={row ? `Replaces version ${row.version}. Version ${row.version} stays in the history.` : "Up to 10 MB."}>
          <label className={cx("in", tooBig && "err")} style={{ borderStyle: "dashed", justifyContent: "center", gap: 8, cursor: "pointer" }}>
            <input id="pf" type="file" accept="application/pdf,.pdf" className="sr" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            <Icon name={file ? "file" : "upload"} size="s" />
            <span className="b">{file ? file.name : "Choose a PDF"}</span>
          </label>
          {tooBig && <p className="errt"><Icon name="warn" size="s" />That file is over 10 MB. Compress it and try again.</p>}
        </Field>
        <Field label="Title" required htmlFor="pt"><input id="pt" className="in" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Travel policy" /></Field>
        <Field label="Category" required htmlFor="pc">
          {newCategory || categories.length === 0 ? (
            <input id="pc" className="in" value={category} autoFocus={newCategory} onChange={(e) => setCategory(e.target.value)} placeholder="e.g. Money, Time off, Conduct" />
          ) : (
            <select id="pc" className="in" value={categories.includes(category) ? category : ""} onChange={(e) => (e.target.value === "__new__" ? (setNewCategory(true), setCategory("")) : setCategory(e.target.value))}>
              <option value="" disabled>Choose a category</option>
              {categories.map((c) => <option key={c} value={c}>{c}</option>)}
              <option value="__new__">+ Add a new category</option>
            </select>
          )}
        </Field>
        <Field label="In effect from" required htmlFor="pd"><input id="pd" type="date" className="in" value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} /></Field>
        {row && <Field label="What changed (optional)" htmlFor="pn" hint="Shown in everyone's notification."><input id="pn" className="in" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Business class for trips over 6 hours" /></Field>}
        {err && <ErrorText error={err} />}
        <button className="btn" disabled={!ready || save.isPending}>{save.isPending ? <Spinner white /> : <Icon name="upload" />}{row ? "Upload new version" : "Publish policy"}</button>
      </form>
    </Sheet>
  );
}

function ReadsSheet({ row, onClose }: { row: Row; onClose: () => void }) {
  const q = useQuery({ queryKey: ["hr-policy-reads", row.slug], queryFn: () => api<{ version: number; people: any[] }>(`/hr/policies/${row.slug}/reads`) });
  const notYet = q.data?.people.filter((p) => !p.ackedAt) ?? [];
  const done = q.data?.people.filter((p) => p.ackedAt) ?? [];
  return (
    <Sheet title={`Who has read ${row.title}`} onClose={onClose}>
      {q.isPending ? <Skeleton h={200} /> : q.error ? <ErrorText error={q.error} /> : (
        <div className="col" style={{ gap: 16, maxHeight: "60vh", overflow: "auto" }}>
          <p className="s">Version {q.data.version}: {done.length} read, {notYet.length} not yet.</p>
          {[["Not yet", notYet], ["Read", done]].map(([label, list]: any) => list.length > 0 && (
            <section key={label} className="col" style={{ gap: 8 }}>
              <h3 className="t3">{label} · {list.length}</h3>
              {list.map((p: any) => (
                <div key={p.id} className="row" style={{ gap: 12 }}>
                  <Avatar name={p.name} size="sm" />
                  <span className="col" style={{ gap: 0, flex: 1 }}><span className="p b">{p.name}</span><span className="s">{p.department}</span></span>
                  {p.ackedAt ? <Status tone="ok">{longYearDate(String(p.ackedAt).slice(0, 10))}</Status> : <Status tone="wait">Not yet</Status>}
                </div>
              ))}
            </section>
          ))}
        </div>
      )}
    </Sheet>
  );
}
