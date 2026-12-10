// HR: employees, CSV import, login codes, balance corrections and offboarding.
import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, KeyRound, Search, Upload, UserPlus } from "lucide-react";
import { EMPLOYMENT_LABELS, EMPLOYMENT_TYPES, GENDERS, GENDER_LABELS } from "@venxr/shared/src/constants";
import { shortDate } from "@venxr/shared/src/dates";
import { api, downloadCsv } from "../../lib/api";
import { useMe } from "../../lib/auth";
import { ago } from "../../lib/format";
import { Page } from "../../components/Layout";
import { Avatar, Button, Card, Chip, Empty, ErrorNote, Field, Input, Select, Sheet, Skeleton, useToast } from "../../components/ui";

const ONBOARDING: Record<string, { label: string; tone: "amber" | "periwinkle" | "emerald" }> = {
  invited: { label: "Invited", tone: "amber" },
  in_progress: { label: "In progress", tone: "periwinkle" },
  complete: { label: "Complete", tone: "emerald" },
};

export function Employees() {
  const navigate = useNavigate();
  const toast = useToast();
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);
  const list = useInfiniteQuery({
    queryKey: ["hr-employees", debounced],
    queryFn: ({ pageParam }) =>
      api<{ employees: any[]; counts: any; nextCursor: string | null }>(`/hr/employees?q=${encodeURIComponent(debounced)}${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ""}`),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const counts = list.data?.pages[0]?.counts;
  const people = list.data?.pages.flatMap((p) => p.employees) ?? [];

  return (
    <Page title="Employees" back>
      {counts && (
        <div className="grid grid-cols-3 gap-2 text-center">
          <Count label="Invited" value={counts.invited} />
          <Count label="In progress" value={counts.inProgress} />
          <Count label="Complete" value={counts.complete} />
        </div>
      )}
      <div className="mt-4 grid grid-cols-3 gap-2">
        <Button size="sm" onClick={() => setAdding(true)}>
          <UserPlus size={16} /> Add
        </Button>
        <Button size="sm" variant="secondary" onClick={() => setImporting(true)}>
          <Upload size={16} /> Import
        </Button>
        <Button size="sm" variant="secondary" onClick={() => setExporting(true)}>
          <Download size={16} /> Export
        </Button>
      </div>
      <div className="relative mt-4">
        <Search size={18} className="absolute left-4 top-1/2 -translate-y-1/2 text-muted" aria-hidden />
        <Input className="pl-11" placeholder="Search name, email or team" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search employees" />
      </div>
      <div className="mt-4">
        {list.isPending ? (
          <Skeleton className="h-64" />
        ) : people.length === 0 ? (
          <Empty title="No employees found" body="Add people one by one, or import a CSV." />
        ) : (
          <Card className="divide-y divide-lavender p-0">
            {people.map((p) => (
              <button key={p.id} onClick={() => navigate(`/admin/employees/${p.id}`)} className="flex w-full items-center gap-3 px-4 py-3 text-left">
                <Avatar name={p.name} url={p.photoUrl} size={36} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium text-navy">{p.name}</span>
                  <span className="block truncate text-xs text-muted">
                    {p.email}
                    {p.noManager && p.role === "employee" ? " · no manager set" : ""}
                  </span>
                </span>
                <Chip tone={ONBOARDING[p.onboardingStatus].tone}>{ONBOARDING[p.onboardingStatus].label}</Chip>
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
      <EmployeeSheet open={adding} onClose={() => setAdding(false)} />
      <ImportSheet open={importing} onClose={() => setImporting(false)} />
      <ExportSheet open={exporting} onClose={() => setExporting(false)} onError={(m) => toast(m)} />
    </Page>
  );
}

function Count({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-2xl border border-lavender bg-white py-3">
      <p className="font-heading text-2xl font-bold text-navy">{value}</p>
      <p className="text-xs text-muted">{label}</p>
    </div>
  );
}

function ExportSheet({ open, onClose, onError }: { open: boolean; onClose: () => void; onError: (m: string) => void }) {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const [busy, setBusy] = useState(false);
  return (
    <Sheet open={open} onClose={onClose} title="Company attendance CSV">
      <div className="space-y-4">
        <p className="text-sm text-muted">One row per person per working day, with status, check-in, check-out and minutes. For payroll.</p>
        <div className="grid grid-cols-2 gap-3">
          <Field label="From">
            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
          </Field>
          <Field label="To">
            <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </Field>
        </div>
        <Button
          full
          loading={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await downloadCsv(`/hr/attendance.csv?from=${from}&to=${to}`, `venxr-attendance-${from}-to-${to}.csv`);
              onClose();
            } catch (e: any) {
              onError(e.message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <Download size={18} /> Download CSV
        </Button>
      </div>
    </Sheet>
  );
}

function ImportSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const [result, setResult] = useState<any | null>(null);
  const run = useMutation({
    mutationFn: (file: File) => {
      const form = new FormData();
      form.append("file", file);
      return api("/hr/employees/import", { form });
    },
    onSuccess: (r) => {
      setResult(r);
      qc.invalidateQueries({ queryKey: ["hr-employees"] });
      qc.invalidateQueries({ queryKey: ["people"] });
    },
  });
  useEffect(() => {
    if (open) setResult(null);
  }, [open]);
  return (
    <Sheet open={open} onClose={onClose} title="Import employees">
      <div className="space-y-4">
        <p className="text-sm text-graphite">
          Columns: name, email, designation, department, manager_email, joining_date, employment_type, role, probation_end_date, gender. Existing emails are updated.
        </p>
        <Button variant="secondary" full onClick={() => downloadCsv("/hr/employees/template.csv", "venxr-employees-template.csv")}>
          <Download size={18} /> Download the template
        </Button>
        <label className="block">
          <span className="flex h-12 cursor-pointer items-center justify-center gap-2 rounded-full bg-navy font-bold text-white">
            <Upload size={18} /> {run.isPending ? "Importing…" : "Choose CSV file"}
          </span>
          <input type="file" accept=".csv,text/csv" className="sr-only" onChange={(e) => e.target.files?.[0] && run.mutate(e.target.files[0])} />
        </label>
        <ErrorNote error={run.error} />
        {result && (
          <div className="space-y-2">
            <p className="rounded-xl bg-lavender px-4 py-3 text-sm text-navy">
              {result.created} added, {result.updated} updated, {result.failed} {result.failed === 1 ? "row" : "rows"} skipped.
            </p>
            {result.errors.length > 0 && (
              <Card className="max-h-64 divide-y divide-lavender overflow-y-auto p-0">
                {result.errors.map((e: any) => (
                  <div key={`${e.row}-${e.email}`} className="px-4 py-2 text-sm">
                    <span className="font-medium text-navy">Row {e.row}</span>
                    {e.email && <span className="text-muted"> · {e.email}</span>}
                    <p className="text-graphite">{e.reason}</p>
                  </div>
                ))}
              </Card>
            )}
          </div>
        )}
      </div>
    </Sheet>
  );
}

function EmployeeSheet({ open, onClose, employee }: { open: boolean; onClose: () => void; employee?: any }) {
  const me = useMe();
  const qc = useQueryClient();
  const toast = useToast();
  const blank = { name: "", email: "", designation: "", department: "", managerEmail: "", joiningDate: "", employmentType: "full_time", role: "employee", probationEndDate: "", gender: "", isFinance: false };
  const [f, setF] = useState<any>(blank);
  useEffect(() => {
    if (open) {
      setF(
        employee
          ? {
              name: employee.name, email: employee.email, designation: employee.designation, department: employee.department,
              managerEmail: employee.managerEmail ?? "", joiningDate: employee.joiningDate, employmentType: employee.employmentType,
              role: employee.role, probationEndDate: employee.probationEndDate ?? "", gender: employee.gender ?? "", isFinance: employee.isFinance,
            }
          : blank,
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, employee]);
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });
  const save = useMutation({
    mutationFn: () => (employee ? api(`/hr/employees/${employee.id}`, { method: "PATCH", body: f }) : api("/hr/employees", { body: f })),
    onSuccess: () => {
      toast(employee ? "Saved" : "Employee added. They can log in now.");
      qc.invalidateQueries({ queryKey: ["hr-employees"] });
      qc.invalidateQueries({ queryKey: ["hr-employee"] });
      onClose();
    },
  });
  return (
    <Sheet open={open} onClose={onClose} title={employee ? "Edit employee" : "Add employee"}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <Field label="Full name"><Input required value={f.name} onChange={set("name")} /></Field>
        <Field label="Work email"><Input type="email" required value={f.email} onChange={set("email")} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Designation"><Input required value={f.designation} onChange={set("designation")} /></Field>
          <Field label="Department"><Input required value={f.department} onChange={set("department")} /></Field>
        </div>
        <Field label="Manager's email" hint="Leave empty if they report to no one in the app."><Input type="email" value={f.managerEmail} onChange={set("managerEmail")} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Joining date"><Input type="date" required value={f.joiningDate} onChange={set("joiningDate")} /></Field>
          <Field label="Probation ends"><Input type="date" value={f.probationEndDate} onChange={set("probationEndDate")} /></Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Employment">
            <Select value={f.employmentType} onChange={set("employmentType")}>
              {EMPLOYMENT_TYPES.map((t) => <option key={t} value={t}>{EMPLOYMENT_LABELS[t]}</option>)}
            </Select>
          </Field>
          <Field label="Gender">
            <Select value={f.gender} onChange={set("gender")}>
              <option value="">Not set</option>
              {GENDERS.map((g) => <option key={g} value={g}>{GENDER_LABELS[g]}</option>)}
            </Select>
          </Field>
        </div>
        {me.isSuperadmin && (
          <Field label="Access level">
            <Select value={f.role} onChange={set("role")}>
              <option value="employee">Employee (manager powers come from reporting lines)</option>
              <option value="hr">HR admin</option>
              <option value="superadmin">Super-admin</option>
            </Select>
          </Field>
        )}
        <label className="flex items-center gap-3 text-sm text-navy">
          <input type="checkbox" checked={f.isFinance} onChange={set("isFinance")} className="h-5 w-5 accent-navy" />
          Gives finance clearance at offboarding
        </label>
        <ErrorNote error={save.error} />
        <Button full type="submit" loading={save.isPending}>{employee ? "Save" : "Add employee"}</Button>
      </form>
    </Sheet>
  );
}

export function EmployeeDetail() {
  const { id } = useParams();
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["hr-employee", id], queryFn: () => api<any>(`/hr/employees/${id}`) });
  const manager = useQuery({ queryKey: ["person", q.data?.managerId], queryFn: () => api<any>(`/people/${q.data.managerId}`), enabled: Boolean(q.data?.managerId) });
  const [editing, setEditing] = useState(false);
  const [code, setCode] = useState<string | null>(null);
  const [delta, setDelta] = useState("");
  const [reason, setReason] = useState("");

  const loginCode = useMutation({ mutationFn: () => api<{ code: string }>(`/hr/employees/${id}/login-code`, { body: {} }), onSuccess: (r) => setCode(r.code) });
  const adjust = useMutation({
    mutationFn: () => api(`/hr/employees/${id}/balance-adjust`, { body: { delta: Number(delta), reason } }),
    onSuccess: () => {
      toast("Balance updated");
      setDelta("");
      setReason("");
      qc.invalidateQueries({ queryKey: ["hr-employee", id] });
    },
  });
  const offboard = useMutation({
    mutationFn: (status: "offboarded" | "active") => api(`/hr/employees/${id}`, { method: "PATCH", body: { status } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["hr-employee", id] }),
  });

  const p = q.data;
  return (
    <Page title={p?.name ?? "Employee"} back>
      {q.isPending ? (
        <Skeleton className="h-64" />
      ) : q.error ? (
        <ErrorNote error={q.error} />
      ) : (
        <div className="space-y-4">
          <Card className="flex items-center gap-3">
            <Avatar name={p.name} url={p.photoUrl} size={56} />
            <div className="flex-1">
              <p className="font-heading font-bold text-navy">{p.name}</p>
              <p className="text-xs text-muted">{p.designation} · {p.department}</p>
              <p className="text-xs text-muted">{p.email}</p>
            </div>
            <Chip tone={ONBOARDING[p.onboardingStatus].tone}>{ONBOARDING[p.onboardingStatus].label}</Chip>
          </Card>
          <div className="grid grid-cols-2 gap-3">
            <Button variant="secondary" onClick={() => setEditing(true)}>Edit details</Button>
            <Button variant="secondary" loading={loginCode.isPending} onClick={() => loginCode.mutate()}>
              <KeyRound size={16} /> Login code
            </Button>
          </div>
          {code && (
            <div className="rounded-2xl bg-navy p-4 text-center text-white">
              <p className="text-xs text-sky">Read this out. It works for 10 minutes.</p>
              <p className="mt-1 font-heading text-4xl font-bold tracking-[0.3em]">{code}</p>
            </div>
          )}
          <ErrorNote error={loginCode.error} />

          <Card>
            <p className="text-sm font-medium text-navy">Leave balance</p>
            <p className="font-heading text-3xl font-bold text-navy">{p.balance.balance}</p>
            <p className="text-xs text-muted">
              Earned {p.balance.credited} · carried {p.balance.carriedOver} · used {p.balance.used} · pending {p.balance.held} · HR changes {p.balance.adjustments}
            </p>
            <form className="mt-4 space-y-3" onSubmit={(e) => { e.preventDefault(); adjust.mutate(); }}>
              <div className="grid grid-cols-3 gap-2">
                <Input type="number" step="0.5" required placeholder="+1 or -2" value={delta} onChange={(e) => setDelta(e.target.value)} aria-label="Days to add or remove" />
                <Input className="col-span-2" required minLength={3} placeholder="Reason, e.g. leave taken before the app" value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Reason" />
              </div>
              <ErrorNote error={adjust.error} />
              <Button size="sm" variant="secondary" type="submit" loading={adjust.isPending}>Adjust balance</Button>
            </form>
            {p.adjustments.length > 0 && (
              <ul className="mt-3 space-y-1 text-xs text-muted">
                {p.adjustments.map((a: any, i: number) => (
                  <li key={i}>{a.delta > 0 ? "+" : ""}{a.delta} · {a.reason} · {a.byName}, {ago(a.createdAt)}</li>
                ))}
              </ul>
            )}
          </Card>

          <Card>
            <p className="text-sm font-medium text-navy">Details</p>
            <dl className="mt-2 grid grid-cols-2 gap-y-1 text-sm">
              <dt className="text-muted">Manager</dt><dd className="text-navy">{p.managerName ?? "None (requests go to HR)"}</dd>
              <dt className="text-muted">Joined</dt><dd className="text-navy">{shortDate(p.joiningDate)} {p.joiningDate.slice(0, 4)}</dd>
              <dt className="text-muted">Probation ends</dt><dd className="text-navy">{p.probationEndDate ? `${shortDate(p.probationEndDate)} ${p.probationEndDate.slice(0, 4)}` : "Not on probation"}</dd>
              <dt className="text-muted">Gender</dt><dd className="text-navy">{p.gender ? GENDER_LABELS[p.gender as keyof typeof GENDER_LABELS] : "Not set"}</dd>
              <dt className="text-muted">Access</dt><dd className="text-navy">{p.role === "superadmin" ? "Super-admin" : p.role === "hr" ? "HR admin" : "Employee"}</dd>
            </dl>
          </Card>

          {p.status === "active" ? (
            <Button variant="danger" full loading={offboard.isPending} onClick={() => confirm(`Offboard ${p.name}? They'll be logged out and pending requests cancelled.`) && offboard.mutate("offboarded")}>
              Offboard
            </Button>
          ) : (
            <Button variant="secondary" full loading={offboard.isPending} onClick={() => offboard.mutate("active")}>
              Reactivate
            </Button>
          )}
          <ErrorNote error={offboard.error} />
          <EmployeeSheet open={editing} onClose={() => setEditing(false)} employee={{ ...p, managerEmail: manager.data?.email ?? "" }} />
        </div>
      )}
    </Page>
  );
}
