// HR: employees list (H01), add employee (H02), CSV upload with preview (H03) and one employee's page.
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { addDays } from "@venxr/shared/src/dates";
import { EMPLOYMENT_LABELS, EMPLOYMENT_TYPES, GENDER_LABELS, GENDERS, type EmploymentType, type Gender } from "@venxr/shared/src/constants";
import { api, ApiError, downloadCsv } from "../../lib/api";
import { useMe } from "../../lib/auth";
import { ago, longYearDate, todayIST } from "../../lib/format";
import { Avatar, Banner, ErrorText, Field, Icon, Skeleton, Spinner, Status, cx, useToast } from "../../components/kit";
import { Head, useHrSummary } from "./Admin";

const ONBOARDING: Record<string, ["nav" | "wait" | "ok", string]> = { invited: ["nav", "Invited"], in_progress: ["wait", "In progress"], complete: ["ok", "Complete"] };
type Tab = "active" | "offboarding" | "offboarded";

export function Employees() {
  const navigate = useNavigate();
  const summary = useHrSummary().data;
  const [params, setParams] = useSearchParams();
  const tab = (params.get("tab") as Tab) || "active";
  const [q, setQ] = useState("");
  const [debounced, setDebounced] = useState("");
  const department = params.get("department") ?? "";
  const role = params.get("role") ?? "";
  const onboarding = params.get("onboarding") ?? "";
  const managerId = params.get("managerId") ?? "";
  const noManager = params.get("noManager") === "1";
  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v);
    else next.delete(k);
    setParams(next, { replace: true });
  };

  const qs = new URLSearchParams({ status: tab, q: debounced, department, role, onboarding, managerId, ...(noManager ? { noManager: "1" } : {}) }).toString();
  const list = useInfiniteQuery({
    queryKey: ["hr-employees", qs],
    queryFn: ({ pageParam }) => api<{ employees: any[]; departments: string[]; nextCursor: string | null }>(`/hr/employees?${qs}${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ""}`),
    initialPageParam: "",
    getNextPageParam: (l) => l.nextCursor ?? undefined,
  });
  const managers = useQuery({ queryKey: ["hr-managers"], queryFn: () => api<{ people: any[] }>("/hr/managers"), staleTime: 60_000 });
  const rows = list.data?.pages.flatMap((p) => p.employees) ?? [];
  const departments = list.data?.pages[0]?.departments ?? [];
  const qcInv = useQueryClient();
  const toastInv = useToast();
  const pendingInv = useQuery({ queryKey: ["invites-pending"], queryFn: () => api<{ count: number }>("/hr/invites/pending"), refetchInterval: 30_000 });
  const sendInv = useMutation({
    mutationFn: () => api<{ count: number }>("/hr/invites/pending", { body: {} }),
    onSuccess: (r) => {
      toastInv({ text: `Sending ${r.count} invite ${r.count === 1 ? "email" : "emails"}. They arrive over the next minute.`, wide: true });
      setTimeout(() => qcInv.invalidateQueries({ queryKey: ["invites-pending"] }), 15_000);
    },
  });

  return (
    <>
      <Head
        title="Employees"
        sub={summary ? `${summary.active} active${summary.lastAdded ? ` · last added ${longYearDate(String(summary.lastAdded).slice(0, 10))}` : ""}` : " "}
        actions={
          <>
            <Link to="/admin/employees/import" className="btn sec sm"><Icon name="upload" size="s" />Upload CSV</Link>
            <Link to="/admin/employees/new" className="btn sm"><Icon name="plus" size="s" />Add employee</Link>
          </>
        }
      />
      {(pendingInv.data?.count ?? 0) > 0 && (
        <Banner tone="warn" icon="mail">
          <p className="p" style={{ flex: 1 }}><span className="b">{pendingInv.data!.count} {pendingInv.data!.count === 1 ? "person hasn't" : "people haven't"} been sent an invite.</span> They can still log in with their work email, but they won't know to.</p>
          <button className="btn sm" style={{ alignSelf: "flex-start" }} disabled={sendInv.isPending} onClick={() => sendInv.mutate()}>
            {sendInv.isPending ? <Spinner white /> : <Icon name="mail" size="s" />}Send invites
          </button>
          {sendInv.error && <ErrorText error={sendInv.error} />}
        </Banner>
      )}
      {summary && summary.noManager > 0 && !noManager && (
        <Banner tone="warn" center>
          <div className="r8 sp wrap" style={{ width: "100%" }}>
            <p className="p">
              <span className="b">{summary.noManager} {summary.noManager === 1 ? "employee has" : "employees have"} no reporting manager.</span> Their leave and WFH requests go to HR until you add one.
            </p>
            <button className="lnk" onClick={() => set("noManager", "1")}>Show them</button>
          </div>
        </Banner>
      )}
      <nav className="tabs" aria-label="Status">
        {([["active", "Active", summary?.active], ["offboarding", "Offboarding", summary?.offboarding], ["offboarded", "Offboarded", summary?.offboarded]] as [Tab, string, number | undefined][]).map(([t, l, n]) => (
          <button key={t} className={tab === t ? "on" : ""} aria-current={tab === t} onClick={() => set("tab", t === "active" ? "" : t)}>
            {l}{n !== undefined && <span className="n">{n}</span>}
          </button>
        ))}
      </nav>
      <div className="r8 wrap">
        <label className="search">
          <Icon name="search" />
          <input type="search" placeholder="Search by name, email or ID" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search employees" />
        </label>
        <select className="chipsel" aria-label="Department" value={department} onChange={(e) => set("department", e.target.value)}>
          <option value="">Department: All</option>
          {departments.map((d) => <option key={d} value={d}>{d}</option>)}
        </select>
        <select className="chipsel" aria-label="Manager" value={managerId} onChange={(e) => set("managerId", e.target.value)}>
          <option value="">Manager: All</option>
          {(managers.data?.people ?? []).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
        </select>
        <select className="chipsel" aria-label="Role" value={role} onChange={(e) => set("role", e.target.value)}>
          <option value="">Role: All</option>
          <option value="employee">Employee</option>
          <option value="manager">Manager</option>
          <option value="hr">HR admin</option>
          <option value="superadmin">Super-admin</option>
        </select>
        <select className="chipsel" aria-label="Onboarding" value={onboarding} onChange={(e) => set("onboarding", e.target.value)}>
          <option value="">Onboarding: All</option>
          <option value="invited">Invited</option>
          <option value="in_progress">In progress</option>
          <option value="complete">Complete</option>
        </select>
        {noManager && <button className="chip sel" onClick={() => set("noManager", "")}>No manager <Icon name="x" size="s" /></button>}
      </div>
      {list.isPending ? (
        <Skeleton h={400} />
      ) : list.error ? (
        <ErrorText error={list.error} />
      ) : (
        <>
        {/* Phones: one card per person instead of a wide table. */}
        <div className="mcards">
          {rows.map((e) => (
            <Link key={e.id} to={tab === "offboarding" ? `/admin/offboarding/${e.id}` : `/admin/employees/${e.id}`} className="li" style={{ padding: "12px 16px", alignItems: "flex-start" }}>
              <Avatar name={e.name} photoUrl={e.photoUrl} />
              <span className="col" style={{ gap: 2, flex: 1, minWidth: 0 }}>
                <span className="p b">{e.name}</span>
                <span className="s" style={{ overflowWrap: "anywhere" }}>{e.employeeCode} · {e.email}</span>
                <span className="s">
                  {e.department} · {e.role === "superadmin" ? "Super-admin" : e.role === "hr" ? "HR admin" : e.isManager ? "Manager" : "Employee"}
                  {" · "}{e.managerName ? `Reports to ${e.managerName}` : e.role === "employee" ? "No manager" : "No manager needed"}
                </span>
                <span className="r8 wrap" style={{ marginTop: 4 }}>
                  {tab === "offboarding" ? <Status tone="wait">Offboarding</Status> : <Status tone={ONBOARDING[e.onboardingStatus]![0]}>{ONBOARDING[e.onboardingStatus]![1]}</Status>}
                  <span className="s">{tab === "active" ? "Joined" : "Last day"} {longYearDate(tab === "active" ? e.joiningDate : e.offboardingOn ?? e.lastWorkingDay)}</span>
                </span>
              </span>
              <Icon name="next" />
            </Link>
          ))}
          {rows.length === 0 && <p className="p muted" style={{ textAlign: "center", padding: 24 }}>No one matches these filters.</p>}
        </div>
        <div className="tw emp">
          <table className="t">
            <thead>
              <tr><th>Name</th><th>Department</th><th>Role</th><th>Manager</th><th>{tab === "active" ? "Joined" : "Last day"}</th><th>Onboarding</th><th><span className="sr">Action</span></th></tr>
            </thead>
            <tbody>
              {rows.map((e) => (
                <tr key={e.id} style={{ cursor: "pointer" }} onClick={() => navigate(`/admin/employees/${e.id}`)}>
                  <td>
                    <div className="cell">
                      <Avatar name={e.name} photoUrl={e.photoUrl} />
                      <div><span className="b">{e.name}</span><span className="s">{e.employeeCode} · {e.email}</span></div>
                    </div>
                  </td>
                  <td>{e.department}</td>
                  <td>{e.role === "superadmin" ? "Super-admin" : e.role === "hr" ? "HR admin" : e.isManager ? "Manager" : "Employee"}</td>
                  <td>{e.managerName ?? (e.role === "employee" ? <Status tone="bad">No manager</Status> : "–")}</td>
                  <td className="nw">{longYearDate(tab === "active" ? e.joiningDate : e.offboardingOn ?? e.lastWorkingDay)}</td>
                  <td>{tab === "offboarding" ? <Status tone="wait">Offboarding</Status> : <Status tone={ONBOARDING[e.onboardingStatus]![0]}>{ONBOARDING[e.onboardingStatus]![1]}</Status>}</td>
                  <td><Link to={tab === "offboarding" ? `/admin/offboarding/${e.id}` : `/admin/employees/${e.id}`} className="lnk" onClick={(ev) => ev.stopPropagation()}>View</Link></td>
                </tr>
              ))}
              {rows.length === 0 && (
                <tr><td colSpan={7} style={{ textAlign: "center", padding: 40 }} className="muted">No one matches these filters.</td></tr>
              )}
            </tbody>
          </table>
        </div>
        </>
      )}
      <div className="r8 sp">
        <p className="s">Showing {rows.length}{list.hasNextPage ? "+" : ""}</p>
        {list.hasNextPage && <button className="btn sm sec" style={{ width: "auto" }} disabled={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>{list.isFetchingNextPage ? <Spinner /> : null}Load more</button>}
      </div>
    </>
  );
}

// Add employee -------------------------------------------------------------------------

interface Form {
  name: string;
  email: string;
  designation: string;
  department: string;
  managerEmail: string;
  joiningDate: string;
  employmentType: EmploymentType;
  role: "employee" | "hr" | "superadmin";
  probationEndDate: string;
  gender: Gender | "";
  isFinance: boolean;
  isManager: boolean;
  employeeCode: string;
  leaveBalanceToday: string;
  manualBalance: boolean;
}

const NEW_DEPT = "__new__";

/** Department dropdown with "+ Add a new department" that turns into a text box. */
function DepartmentPicker({ id, value, onChange, departments, invalid }: { id: string; value: string; onChange: (v: string) => void; departments: string[]; invalid?: boolean }) {
  const known = departments.includes(value);
  const [adding, setAdding] = useState(Boolean(value) && !known);
  if (adding) {
    return (
      <div className="row" style={{ gap: 8 }}>
        <input id={id} className={cx("in", invalid && "err")} value={value} autoFocus onChange={(e) => onChange(e.target.value)} placeholder="New department name, e.g. Finance" style={{ flex: 1 }} />
        {departments.length > 0 && (
          <button type="button" className="btn sec sm" onClick={() => { setAdding(false); onChange(""); }}>Pick from list</button>
        )}
      </div>
    );
  }
  return (
    <select
      id={id}
      className={cx("in", invalid && "err")}
      value={known ? value : ""}
      onChange={(e) => {
        if (e.target.value === NEW_DEPT) { setAdding(true); onChange(""); }
        else onChange(e.target.value);
      }}
    >
      <option value="" disabled>Choose a department</option>
      {departments.map((d) => <option key={d} value={d}>{d}</option>)}
      <option value={NEW_DEPT}>+ Add a new department</option>
    </select>
  );
}

function ManagerCheckbox({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="r8" style={{ cursor: "pointer", alignItems: "flex-start" }}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} style={{ width: 20, height: 20, marginTop: 2, flex: "none" }} />
      <span className="p"><span className="b">Add as a manager.</span> They get Approvals and Team in the app straight away, even before anyone reports to them.</span>
    </label>
  );
}

function FinanceCheckbox({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="r8" style={{ cursor: "pointer", alignItems: "flex-start" }}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} style={{ width: 20, height: 20, marginTop: 2, flex: "none" }} />
      <span className="p"><span className="b">Works in Finance.</span> When someone leaves the company, this person confirms that all money is settled (salary, advances, expense claims).</span>
    </label>
  );
}

export function AddEmployee() {
  const me = useMe();
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const managers = useQuery({ queryKey: ["hr-managers"], queryFn: () => api<{ people: any[] }>("/hr/managers") });
  const depts = useQuery({ queryKey: ["hr-employees", "depts"], queryFn: () => api<{ departments: string[] }>("/hr/employees?status=active") });
  const today = todayIST();
  const [f, setF] = useState<Form>({ name: "", email: "", designation: "", department: "", managerEmail: "", joiningDate: today, employmentType: "full_time", role: "employee", probationEndDate: "", gender: "", isFinance: false, isManager: false, employeeCode: "", leaveBalanceToday: "", manualBalance: false });
  const preview = useQuery({
    queryKey: ["leave-preview", f.joiningDate, f.probationEndDate, f.gender, f.employmentType],
    queryFn: () => api<LeavePreviewData>(`/hr/leave-preview?joiningDate=${f.joiningDate}&probationEndDate=${f.probationEndDate}&gender=${f.gender}&employmentType=${f.employmentType}`),
    enabled: /^\d{4}-\d{2}-\d{2}$/.test(f.joiningDate),
    placeholderData: (prev) => prev,
  });
  const auto = preview.data?.leave ?? null;
  const manualValue = f.leaveBalanceToday === "" ? null : Number(f.leaveBalanceToday);
  const manualProblem = !f.manualBalance
    ? null
    : manualValue === null || Number.isNaN(manualValue)
      ? "Enter the balance, or untick the box"
      : !Number.isInteger(manualValue * 2)
        ? "Use whole or half days"
        : auto !== null && manualValue > auto
          ? `Can't be more than ${auto} days`
          : null;
  const up = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));

  const save = useMutation({
    mutationFn: () =>
      api<{ id: string; invited: boolean }>("/hr/employees", {
        body: {
          ...f,
          probationEndDate: f.probationEndDate || "",
          manualBalance: undefined,
          leaveBalanceToday: f.manualBalance && f.leaveBalanceToday !== "" ? Number(f.leaveBalanceToday) : undefined,
        },
      }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["hr-employees"] });
      qc.invalidateQueries({ queryKey: ["hr-summary"] });
      qc.invalidateQueries({ queryKey: ["hr-managers"] });
      toast({ text: r.invited ? `Added ${f.name}. Invite sent to ${f.email}.` : `Added ${f.name}. The invite email couldn't be sent; resend it from Onboarding.`, wide: true });
      navigate(`/admin/employees/${r.id}`, { replace: true });
    },
  });
  const err = save.error instanceof ApiError ? save.error : null;
  const fieldErr = (k: string) => (err?.details?.fields?.[k] as string | undefined) ?? (err?.code === "EMAIL_DOMAIN" || err?.code === "EMAIL_TAKEN" ? (k === "email" ? err.message : undefined) : err?.code === "NO_MANAGER" && k === "managerEmail" ? err.message : err?.code === "EMPLOYEE_CODE_TAKEN" && k === "employeeCode" ? err.message : undefined);
  const required: (keyof Form)[] = ["name", "email", "designation", "department", "joiningDate"];
  const missing = required.filter((k) => !String(f[k]).trim()).length + (f.role === "employee" && !f.managerEmail ? 0 : 0);

  return (
    <>
      <Head crumb={<><Link to="/admin/employees">Employees</Link> › Add employee</>} title="Add employee" sub="Only job details. They fill in personal details themselves." />
      <form className="panel" onSubmit={(e) => { e.preventDefault(); save.mutate(); }} noValidate>
        <div className="grid2">
          <Field label="Full name" required htmlFor="n" error={fieldErr("name")}><input id="n" className="in" value={f.name} onChange={(e) => up("name", e.target.value)} placeholder="Riya Sharma" /></Field>
          <Field label="Work email" required htmlFor="e" error={fieldErr("email")} hint="Must be @venanalytics.io, @venxr.tech or @gmail.com"><input id="e" className={cx("in", fieldErr("email") && "err")} type="email" value={f.email} onChange={(e) => up("email", e.target.value)} placeholder="riya.sharma@venxr.tech" /></Field>
          <Field label="Employee ID" htmlFor="id" hint="Leave empty and the app gives the next VNX number." error={fieldErr("employeeCode")}><input id="id" className={cx("in", fieldErr("employeeCode") && "err")} value={f.employeeCode} onChange={(e) => up("employeeCode", e.target.value.toUpperCase().replace(/\s/g, ""))} placeholder="e.g. VNX-0042" maxLength={20} autoComplete="off" /></Field>
          <Field label="Designation" required htmlFor="d" error={fieldErr("designation")}><input id="d" className="in" value={f.designation} onChange={(e) => up("designation", e.target.value)} placeholder="Product Designer" /></Field>
          <Field label="Department" required htmlFor="dep" error={fieldErr("department")}>
            <DepartmentPicker id="dep" value={f.department} onChange={(v) => up("department", v)} departments={depts.data?.departments ?? []} invalid={Boolean(fieldErr("department"))} />
          </Field>
          <Field label="Reporting manager" htmlFor="m" error={fieldErr("managerEmail")} hint="Without one, their requests go to HR.">
            <select id="m" className="in" value={f.managerEmail} onChange={(e) => up("managerEmail", e.target.value)}>
              <option value="">No manager</option>
              {(managers.data?.people ?? []).map((p) => <option key={p.id} value={p.email}>{p.name} · {p.designation}</option>)}
            </select>
          </Field>
          <Field label="Date of joining" required htmlFor="j" error={fieldErr("joiningDate")}><input id="j" className="in" type="date" value={f.joiningDate} onChange={(e) => up("joiningDate", e.target.value)} /></Field>
          <Field label="Employment type" required htmlFor="t">
            <select id="t" className="in" value={f.employmentType} onChange={(e) => up("employmentType", e.target.value as EmploymentType)}>
              {EMPLOYMENT_TYPES.map((t) => <option key={t} value={t}>{EMPLOYMENT_LABELS[t]}</option>)}
            </select>
          </Field>
          <Field label="Probation ends" htmlFor="p" hint="1 leave day a month until this date, then 2."><input id="p" className="in" type="date" value={f.probationEndDate} onChange={(e) => up("probationEndDate", e.target.value)} /></Field>
          <Field label="Gender" htmlFor="g" hint="They can set it themselves during setup.">
            <select id="g" className="in" value={f.gender} onChange={(e) => up("gender", e.target.value as Gender | "")}>
              <option value="">Let them choose</option>
              {GENDERS.map((g) => <option key={g} value={g}>{GENDER_LABELS[g]}</option>)}
            </select>
          </Field>
          <Field label="Admin access" required htmlFor="r" hint="Most people are Employees. Managers: tick “Add as a manager” below.">
            <select id="r" className="in" value={f.role} onChange={(e) => up("role", e.target.value as Form["role"])} disabled={!me.isSuperadmin}>
              <option value="employee">Employee</option>
              {me.isSuperadmin && <option value="hr">HR admin</option>}
              {me.isSuperadmin && <option value="superadmin">Super-admin</option>}
            </select>
          </Field>
        </div>
        <LeavePreview
          data={preview.data}
          loading={preview.isFetching && !preview.data}
          gender={f.gender}
          manual={f.manualBalance}
          onManual={(v) => setF((x) => ({ ...x, manualBalance: v, leaveBalanceToday: v ? x.leaveBalanceToday : "" }))}
          value={f.leaveBalanceToday}
          onValue={(v) => up("leaveBalanceToday", v)}
          error={manualProblem ?? fieldErr("leaveBalanceToday")}
        />
        <ManagerCheckbox checked={f.isManager} onChange={(v) => up("isManager", v)} />
        <FinanceCheckbox checked={f.isFinance} onChange={(v) => up("isFinance", v)} />
        <Banner tone="info" icon="mail"><p className="p">We'll email an invite to {f.email || "their work email"}. They sign in with a code and finish their profile in 3 steps.</p></Banner>
        {err && !fieldErr("email") && !fieldErr("managerEmail") && !fieldErr("employeeCode") && !fieldErr("leaveBalanceToday") && <ErrorText error={err} />}
        <div className="r8" style={{ justifyContent: "flex-end" }}>
          {missing > 0 && <p className="errt" style={{ marginRight: "auto" }}><Icon name="warn" size="s" />Fill {missing} required {missing === 1 ? "field" : "fields"} to continue</p>}
          <Link to="/admin/employees" className="btn sec" style={{ width: "auto" }}>Cancel</Link>
          <button className="btn" style={{ width: "auto" }} disabled={missing > 0 || Boolean(manualProblem) || save.isPending}>{save.isPending ? <Spinner white /> : <Icon name="mail" />}Add and send invite</button>
        </div>
      </form>
    </>
  );
}

interface LeavePreviewData { leave: number; credited: number; carriedOver: number; months: number; perYear: number; wfhPerMonth: number; womensHealthPerMonth: number }

/** What the new person gets, worked out from the joining date and gender, with an optional lower manual balance. */
function LeavePreview({ data, loading, gender, manual, onManual, value, onValue, error }: {
  data: LeavePreviewData | undefined; loading: boolean; gender: string; manual: boolean; onManual: (v: boolean) => void;
  value: string; onValue: (v: string) => void; error?: string | null;
}) {
  return (
    <section className="card lvprev" aria-label="Leave and WFH for this person">
      <p className="t3 b">Leave and WFH</p>
      {loading || !data ? (
        <p className="s">Pick a joining date to see their balance.</p>
      ) : (
        <div className="lvgrid">
          <div>
            <p className="s">Earned leave today</p>
            <p className="t2">{data.leave} {data.leave === 1 ? "day" : "days"}</p>
            <p className="s">
              {data.perYear === 12 ? "1 a month (intern)" : "2 a month, credited on the 1st"}
              {data.carriedOver > 0 ? ` · ${data.carriedOver} carried over` : ""}
            </p>
          </div>
          <div>
            <p className="s">WFH</p>
            <p className="t2">Every Wednesday</p>
            <p className="s">Plus extended WFH as per policy</p>
          </div>
          <div>
            <p className="s">Women Wellness WFH</p>
            <p className="t2">{gender === "female" ? `${data.womensHealthPerMonth} a month` : gender === "" ? "If female: 2 a month" : "Not applicable"}</p>
            <p className="s">{gender === "male" || gender === "non_binary" ? "Only for women" : "Unused days don't carry over"}</p>
          </div>
        </div>
      )}
      <label className="r8" style={{ cursor: "pointer", alignItems: "flex-start" }}>
        <input type="checkbox" checked={manual} onChange={(e) => onManual(e.target.checked)} style={{ marginTop: 4 }} />
        <span className="p"><span className="b">Set leave balance manually.</span> Only if they have fewer days left than this, e.g. from your current sheet.</span>
      </label>
      {manual && (
        <Field label="Leave balance" required htmlFor="lb" error={error ?? undefined} hint={data ? `Up to ${data.leave} days; whole or half days.` : undefined}>
          <input id="lb" className={cx("in", error && "err")} inputMode="decimal" value={value} onChange={(e) => onValue(e.target.value.replace(/[^0-9.]/g, ""))} placeholder={data ? `Less than ${data.leave}` : "e.g. 3.5"} autoFocus style={{ maxWidth: 240 }} />
        </Field>
      )}
    </section>
  );
}

// CSV import -----------------------------------------------------------------------------

interface ImportResult {
  total: number;
  ready: number;
  created: number;
  updated: number;
  failed: number;
  dryRun: boolean;
  errors: { row: number; email: string; name: string; column: string; reason: string; fix: string }[];
}

export function ImportCsv() {
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ImportResult | null>(null);
  const [at, setAt] = useState<Date | null>(null);
  const send = (dryRun: boolean) => {
    const form = new FormData();
    form.append("file", file!);
    return api<ImportResult>(`/hr/employees/import${dryRun ? "?dryRun=1" : ""}`, { form });
  };
  const check = useMutation({ mutationFn: () => send(true), onSuccess: (r) => { setPreview(r); setAt(new Date()); } });
  const run = useMutation({
    mutationFn: () => send(false),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["hr-employees"] });
      qc.invalidateQueries({ queryKey: ["hr-summary"] });
      toast({ text: `Imported ${r.created} new and updated ${r.updated}. Invites are on their way.`, wide: true });
      navigate("/admin/employees");
    },
  });
  useEffect(() => {
    if (file) check.mutate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file]);

  function errorReport() {
    if (!preview) return;
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const csv = ["row,name,email,column,problem,how_to_fix", ...preview.errors.map((e) => [e.row, e.name, e.email, e.column, e.reason, e.fix].map(esc).join(","))].join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "venxr-import-errors.csv";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  return (
    <>
      <Head
        crumb={<><Link to="/admin/employees">Employees</Link> › Upload CSV</>}
        title="Upload CSV"
        sub="Columns: full_name, work_email, designation, department, date_of_joining. Optional: employee_id (blank gives the next VNX number), manager_email, is_manager (yes/no), employment_type, gender, probation_end_date, leave_balance_today, is_finance (yes/no). Existing emails are updated."
        actions={<button className="btn sec" style={{ width: "auto" }} onClick={() => downloadCsv("/hr/employees/template.csv", "venxr-employees-template.csv")}><Icon name="download" />Download template</button>}
      />
      <section className="panel">
        <div className="row">
          <span className="ico m"><Icon name="file" /></span>
          <div className="col" style={{ gap: 0, flex: 1 }}>
            <p className="p b">{file ? file.name : "No file chosen"}</p>
            <p className="s">{preview && at ? `${preview.total} rows · uploaded ${ago(at.toISOString())}` : "CSV up to 5 MB"}</p>
          </div>
          <label className="btn sm sec" style={{ width: "auto", cursor: "pointer" }}>
            {check.isPending ? <Spinner /> : <Icon name="upload" size="s" />}{file ? "Replace file" : "Choose file"}
            <input type="file" accept=".csv,text/csv" className="sr" onChange={(e) => { setPreview(null); setFile(e.target.files?.[0] ?? null); e.target.value = ""; }} />
          </label>
        </div>
        <ErrorText error={check.error} />
      </section>
      {preview && (
        <>
          {preview.ready > 0 && <Banner tone="ok"><p className="p b">{preview.ready} {preview.ready === 1 ? "row is" : "rows are"} ready to import</p></Banner>}
          {preview.errors.length > 0 && (
            <>
              <Banner tone="bad"><p className="p"><span className="b">{preview.failed} {preview.failed === 1 ? "row has" : "rows have"} errors.</span> They won't be imported.</p></Banner>
              <h2 className="t2">Fix these rows</h2>
              <div className="tw">
                <table className="t">
                  <thead><tr><th>Row</th><th>Name</th><th>Column</th><th>Problem</th><th>How to fix</th></tr></thead>
                  <tbody>
                    {preview.errors.map((e, i) => (
                      <tr key={i}>
                        <td><Status tone="bad">Row {e.row}</Status></td>
                        <td>{e.name || e.email || "–"}</td>
                        <td className="b">{e.column}</td>
                        <td>{e.reason}</td>
                        <td>{e.fix}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="s" style={{ fontSize: 14 }}>Fix them in your file and upload again, or import the {preview.ready} good rows now and add the rest later.</p>
            </>
          )}
          <ErrorText error={run.error} />
          <div className="r8" style={{ justifyContent: "flex-end" }}>
            {preview.errors.length > 0 && <button className="btn sec" style={{ width: "auto", marginRight: "auto" }} onClick={errorReport}><Icon name="download" />Download error report</button>}
            <Link to="/admin/employees" className="btn sec" style={{ width: "auto" }}>Cancel</Link>
            <button className="btn" style={{ width: "auto" }} disabled={preview.ready === 0 || run.isPending} onClick={() => run.mutate()}>{run.isPending ? <Spinner white /> : null}Import {preview.ready} {preview.ready === 1 ? "employee" : "employees"}</button>
          </div>
        </>
      )}
    </>
  );
}

// One employee -------------------------------------------------------------------------------

export function EmployeeDetail() {
  const { id } = useParams();
  const me = useMe();
  const qc = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const q = useQuery({ queryKey: ["hr-employee", id], queryFn: () => api<any>(`/hr/employees/${id}`) });
  const managers = useQuery({ queryKey: ["hr-managers"], queryFn: () => api<{ people: any[] }>("/hr/managers") });
  const depts = useQuery({ queryKey: ["hr-employees", "depts"], queryFn: () => api<{ departments: string[] }>("/hr/employees?status=active") });
  const [edit, setEdit] = useState<any | null>(null);
  const [delta, setDelta] = useState("");
  const [why, setWhy] = useState("");
  const [code, setCode] = useState<string | null>(null);
  const [lwd, setLwd] = useState(addDays(todayIST(), 30));
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["hr-employee", id] });
    qc.invalidateQueries({ queryKey: ["hr-employees"] });
    qc.invalidateQueries({ queryKey: ["hr-summary"] });
  };

  const save = useMutation({
    mutationFn: () => api(`/hr/employees/${id}`, { method: "PATCH", body: edit }),
    onSuccess: () => { refresh(); setEdit(null); toast({ text: "Saved" }); },
  });
  const adjust = useMutation({
    mutationFn: () => api(`/hr/employees/${id}/balance-adjust`, { body: { delta: Number(delta), reason: why.trim() } }),
    onSuccess: () => { refresh(); setDelta(""); setWhy(""); toast({ text: "Balance adjusted" }); },
  });
  const loginCode = useMutation({ mutationFn: () => api<{ code: string }>(`/hr/employees/${id}/login-code`, { body: {} }), onSuccess: (r) => setCode(r.code) });
  const invite = useMutation({
    mutationFn: () => api<{ sent: boolean; kind: string }>(`/hr/employees/${id}/invite`, { body: {} }),
    onSuccess: (r) => { refresh(); toast({ text: r.kind === "reminder" ? "Reminder sent" : "Invite sent" }); },
  });
  const role = useMutation({
    mutationFn: (r: string) => api(`/admin/users/${id}/role`, { method: "PATCH", body: { role: r } }),
    onSuccess: () => { refresh(); toast({ text: "Role changed" }); },
  });
  const offboard = useMutation({
    mutationFn: () => api(`/hr/offboarding/${id}`, { body: { lastWorkingDay: lwd } }),
    onSuccess: () => { refresh(); navigate(`/admin/offboarding/${id}`); },
  });

  if (q.isPending) return <Skeleton h={480} />;
  if (q.error) return <ErrorText error={q.error} />;
  const e = q.data;
  const b = e.balance;
  const self = e.id === me.id;
  const canEdit = e.role !== "superadmin" || me.isSuperadmin;

  return (
    <>
      <p className="crumb"><Link to="/admin/employees">Employees</Link> › {e.name}</p>
      <div className="head">
        <div className="row" style={{ gap: 16 }}>
          <Avatar name={e.name} photoUrl={e.photoUrl} size="lg" />
          <div className="col" style={{ gap: 4 }}>
            <div className="r8"><h1 className="t1">{e.name}</h1>{e.status === "offboarded" ? <Status tone="gry">Offboarded</Status> : <Status tone={ONBOARDING[e.onboardingStatus]![0]}>{ONBOARDING[e.onboardingStatus]![1]}</Status>}</div>
            <p className="s" style={{ fontSize: 14 }}>{e.designation} · {e.department}{e.managerName ? ` · reports to ${e.managerName}` : ""} · {e.employeeCode}</p>
          </div>
        </div>
        {canEdit && e.status === "active" && !edit && (
          <div className="r8">
            {e.onboardingStatus !== "complete" && <button className="btn sec" style={{ width: "auto" }} disabled={invite.isPending} onClick={() => invite.mutate()}><Icon name="mail" />{e.onboardingStatus === "invited" ? "Resend invite" : "Send reminder"}</button>}
            <button className="btn" style={{ width: "auto" }} onClick={() => setEdit({ name: e.name, email: e.email, designation: e.designation, department: e.department, managerEmail: managers.data?.people.find((p) => p.id === e.managerId)?.email ?? "", joiningDate: e.joiningDate, employmentType: e.employmentType, probationEndDate: e.probationEndDate ?? "", gender: e.gender ?? "", isFinance: e.isFinance, isManager: Boolean(e.isManagerFlag), employeeCode: e.employeeCode })}><Icon name="edit" />Edit</button>
          </div>
        )}
      </div>

      {edit ? (
        <form className="panel" onSubmit={(ev) => { ev.preventDefault(); save.mutate(); }}>
          <h2 className="t2">Edit job details</h2>
          <div className="grid2">
            <Field label="Full name" htmlFor="en"><input id="en" className="in" value={edit.name} onChange={(ev) => setEdit({ ...edit, name: ev.target.value })} /></Field>
            <Field label="Work email" htmlFor="ee"><input id="ee" className="in" value={edit.email} onChange={(ev) => setEdit({ ...edit, email: ev.target.value })} /></Field>
            <Field label="Designation" htmlFor="ed"><input id="ed" className="in" value={edit.designation} onChange={(ev) => setEdit({ ...edit, designation: ev.target.value })} /></Field>
            <Field label="Employee ID" htmlFor="eid"><input id="eid" className="in" value={edit.employeeCode} maxLength={20} onChange={(ev) => setEdit({ ...edit, employeeCode: ev.target.value.toUpperCase().replace(/\s/g, "") })} /></Field>
            <Field label="Department" htmlFor="ep"><DepartmentPicker id="ep" value={edit.department} onChange={(v) => setEdit({ ...edit, department: v })} departments={depts.data?.departments ?? []} /></Field>
            <Field label="Reporting manager" htmlFor="em">
              <select id="em" className="in" value={edit.managerEmail} onChange={(ev) => setEdit({ ...edit, managerEmail: ev.target.value })}>
                <option value="">No manager</option>
                {(managers.data?.people ?? []).filter((p) => p.id !== e.id).map((p) => <option key={p.id} value={p.email}>{p.name} · {p.designation}</option>)}
              </select>
            </Field>
            <Field label="Date of joining" htmlFor="ej"><input id="ej" type="date" className="in" value={edit.joiningDate} onChange={(ev) => setEdit({ ...edit, joiningDate: ev.target.value })} /></Field>
            <Field label="Employment type" htmlFor="et">
              <select id="et" className="in" value={edit.employmentType} onChange={(ev) => setEdit({ ...edit, employmentType: ev.target.value })}>
                {EMPLOYMENT_TYPES.map((t) => <option key={t} value={t}>{EMPLOYMENT_LABELS[t]}</option>)}
              </select>
            </Field>
            <Field label="Probation ends" htmlFor="epr"><input id="epr" type="date" className="in" value={edit.probationEndDate} onChange={(ev) => setEdit({ ...edit, probationEndDate: ev.target.value })} /></Field>
            <Field label="Gender" htmlFor="eg">
              <select id="eg" className="in" value={edit.gender} onChange={(ev) => setEdit({ ...edit, gender: ev.target.value })}>
                <option value="">Not set</option>
                {GENDERS.map((g) => <option key={g} value={g}>{GENDER_LABELS[g]}</option>)}
              </select>
            </Field>
          </div>
          <ManagerCheckbox checked={edit.isManager} onChange={(v) => setEdit({ ...edit, isManager: v })} />
          <FinanceCheckbox checked={edit.isFinance} onChange={(v) => setEdit({ ...edit, isFinance: v })} />
          <ErrorText error={save.error} />
          <div className="r8" style={{ justifyContent: "flex-end" }}>
            <button type="button" className="btn sec" style={{ width: "auto" }} onClick={() => setEdit(null)}>Cancel</button>
            <button className="btn" style={{ width: "auto" }} disabled={save.isPending}>{save.isPending ? <Spinner white /> : null}Save changes</button>
          </div>
        </form>
      ) : (
        <div className="grid2">
          <section className="panel">
            <h2 className="t2">Job</h2>
            {[
              ["Work email", e.email],
              ["Employee ID", e.employeeCode],
              ["Employment type", EMPLOYMENT_LABELS[e.employmentType as EmploymentType] ?? e.employmentType],
              ["Joined", longYearDate(e.joiningDate)],
              ["Probation ends", e.probationEndDate ? longYearDate(e.probationEndDate) : "–"],
              ["Role", e.role === "superadmin" ? "Super-admin" : e.role === "hr" ? "HR admin" : "Employee"],
              ["Manager", e.isManagerFlag ? "Yes" : "Only if someone reports to them"],
              ["Works in Finance", e.isFinance ? "Yes" : "No"],
            ].map(([k, v]) => (
              <div key={k} className="r8 sp" style={{ borderBottom: "1px solid var(--lavender)", paddingBottom: 8 }}><span className="s">{k}</span><span className="p">{v}</span></div>
            ))}
            {me.isSuperadmin && !self && e.status === "active" && (
              <Field label="Change role" htmlFor="rc" hint="HR admins manage employees. Super-admins also manage locations and admins.">
                <select id="rc" className="in" value={e.role} disabled={role.isPending} onChange={(ev) => role.mutate(ev.target.value)}>
                  <option value="employee">Employee</option>
                  <option value="hr">HR admin</option>
                  <option value="superadmin">Super-admin</option>
                </select>
              </Field>
            )}
            <ErrorText error={role.error} />
          </section>
          <section className="panel">
            <h2 className="t2">Personal · set by them</h2>
            {[
              ["Phone", e.phone],
              ["Personal email", e.personalEmail],
              ["Gender", e.gender ? GENDER_LABELS[e.gender as Gender] : null],
              ["Emergency contact", e.emergencyName ? `${e.emergencyName} (${e.emergencyRelation}) · ${e.emergencyPhone}` : null],
            ].map(([k, v]) => (
              <div key={k} className="r8 sp" style={{ borderBottom: "1px solid var(--lavender)", paddingBottom: 8 }}><span className="s">{k}</span><span className="p">{v ?? <span className="muted">Not added</span>}</span></div>
            ))}
          </section>
          <section className="panel">
            <h2 className="t2">Leave balance · {b.available} available</h2>
            <p className="s" style={{ fontSize: 14 }}>Earned {b.credited} · carried {b.carriedOver} · used {b.used} · held {b.held}{b.adjustments ? ` · HR ${b.adjustments > 0 ? "+" : ""}${b.adjustments}` : ""}</p>
            {e.status === "active" && canEdit && (
              <form className="col" style={{ gap: 8 }} onSubmit={(ev) => { ev.preventDefault(); adjust.mutate(); }}>
                <div className="row" style={{ gap: 8 }}>
                  <input className="in" style={{ width: 120, flex: "none" }} inputMode="decimal" placeholder="+1 or -0.5" aria-label="Days to add or remove" value={delta} onChange={(ev) => setDelta(ev.target.value.replace(/[^0-9.+-]/g, ""))} />
                  <input className="in" placeholder="Reason, e.g. comp-off for 6 Dec" aria-label="Reason" value={why} onChange={(ev) => setWhy(ev.target.value)} />
                </div>
                <ErrorText error={adjust.error} />
                <button className="btn sm sec" style={{ width: "auto", alignSelf: "flex-start" }} disabled={!delta || Number(delta) === 0 || why.trim().length < 3 || adjust.isPending}>Adjust balance</button>
              </form>
            )}
            {e.adjustments.length > 0 && (
              <div className="col" style={{ gap: 4 }}>
                {e.adjustments.slice(0, 5).map((a: any, i: number) => (
                  <p key={i} className="s">{a.delta > 0 ? "+" : ""}{a.delta} · {a.reason} · {a.byName}, {ago(a.createdAt)}</p>
                ))}
              </div>
            )}
          </section>
          {e.status === "active" && !self && canEdit && (
            <section className="panel">
              <h2 className="t2">Sign-in help</h2>
              <p className="s" style={{ fontSize: 14 }}>If their email code isn't arriving, show a one-time code here and read it to them. It works for 10 minutes.</p>
              {code ? <p className="t1" style={{ letterSpacing: 8 }} aria-live="polite">{code}</p> : <button className="btn sm sec" style={{ width: "auto", alignSelf: "flex-start" }} disabled={loginCode.isPending} onClick={() => loginCode.mutate()}><Icon name="lock" size="s" />Show login code</button>}
              <ErrorText error={loginCode.error} />
            </section>
          )}
          {e.status === "active" && !self && canEdit && (
            <section className="panel">
              <h2 className="t2">Offboarding</h2>
              <p className="s" style={{ fontSize: 14 }}>Starts the 3 clearances (HR, manager, finance). Their access ends only when you complete it.</p>
              <Field label="Last working day" htmlFor="lwd"><input id="lwd" type="date" className="in" value={lwd} min={addDays(todayIST(), -30)} onChange={(ev) => setLwd(ev.target.value)} /></Field>
              <ErrorText error={offboard.error} />
              <button className="btn sm danger" style={{ width: "auto", alignSelf: "flex-start" }} disabled={offboard.isPending} onClick={() => offboard.mutate()}><Icon name="flag" size="s" />Start offboarding</button>
            </section>
          )}
        </div>
      )}
      <p className="s">Updated {e.updatedAt ? ago(e.updatedAt) : "–"}</p>
    </>
  );
}
