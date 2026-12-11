// Profile (design: E08 Profile): personal details the person edits, job details HR sets.
// Also the person directory and someone else's profile, in the same style.
import { Fragment, useEffect, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { EMPLOYMENT_LABELS, GENDER_LABELS, type EmploymentType, type Gender } from "@venxr/shared/src/constants";
import { api } from "../lib/api";
import { useAuth, useMe } from "../lib/auth";
import { LogoutSheet } from "../components/SideMenu";
import { formWithFile, shrinkImage } from "../lib/image";
import { longYearDate } from "../lib/format";
import { useThemePref, type ThemePref } from "../lib/theme";
import { BadgeShelf, GiveSheet } from "./Badges";
import { Avatar, Banner, EmptyState, ErrorState, Field, Icon, Sheet, Skeleton, Spinner, Status, TopBar, cx, useToast , type IconName } from "../components/kit";

const RELATIONS = ["Parent", "Spouse", "Sibling", "Friend", "Other"];

export default function MyProfile() {
  const me = useMe();
  const { signOut } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [editing, setEditing] = useState<null | "phone" | "personalEmail" | "emergency">(null);
  const [appearance, setAppearance] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  const photo = useMutation({
    mutationFn: async (file: File) => api("/me/photo", { form: formWithFile(await shrinkImage(file, 512), "photo.jpg") }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["me"] });
      toast({ text: "Photo updated" });
    },
  });

  return (
    <>
      <TopBar
        title="Profile"
        right={
          <>
            <button className="ib" style={{ color: "inherit" }} aria-label="Appearance: light or dark" onClick={() => setAppearance(true)}>
              <Icon name="moon" />
            </button>
            <button className="ib" style={{ color: "inherit" }} aria-label="Log out" onClick={() => setLoggingOut(true)}>
              <Icon name="logout" />
            </button>
          </>
        }
      />
      <main className="bd pb">
        <div className="row" style={{ gap: 16 }}>
          <Avatar name={me.name} photoUrl={me.photoUrl} size="lg" tint="" />
          <div className="col" style={{ gap: 8, minWidth: 0 }}>
            <div>
              <h2 className="t2">{me.name}</h2>
              <p className="s">{[me.designation, me.employeeCode].filter(Boolean).join(" · ")}</p>
            </div>
            <div className="r8 wrap">
              <Link to="/goals" className="btn sm sec"><Icon name="target" size="s" />My goals</Link>
              <label className="lnk" style={{ cursor: "pointer", display: "inline-flex", alignItems: "center", gap: 8 }}>
                {photo.isPending && <Spinner />}Change photo
                <input type="file" className="sr" accept="image/*" onChange={(e) => e.target.files?.[0] && photo.mutate(e.target.files[0])} />
              </label>
            </div>
          </div>
        </div>
        {photo.error && <p className="errt"><Icon name="warn" size="s" />{photo.error.message}</p>}

        <section className="card" style={{ gap: 0 }} aria-label="Personal details">
          <h3 className="t3" style={{ fontWeight: 700, marginBottom: 8 }}>Personal · you can edit</h3>
          <Row label="Phone" value={me.phone ?? "Not added"} onEdit={() => setEditing("phone")} />
          <Row label="Personal email" value={me.personalEmail ?? "Not added"} onEdit={() => setEditing("personalEmail")} />
          <Row label="Emergency contact" value={me.emergencyName ? `${me.emergencyName} (${me.emergencyRelation})` : "Not added"} onEdit={() => setEditing("emergency")} />
        </section>

        <section className="card" style={{ gap: 0 }} aria-label="Job details">
          <h3 className="t3" style={{ fontWeight: 700, marginBottom: 8 }}>Job · set by HR</h3>
          <Row label="Work email" value={me.email} locked />
          <Row label="Employment type" value={EMPLOYMENT_LABELS[me.employmentType as EmploymentType] ?? me.employmentType} locked />
          <Row label="Department" value={me.department} locked />
          <Row label="Reporting manager" value={me.managerName ?? "None (HR approves)"} locked />
          <Row label="Date of joining" value={longYearDate(me.joiningDate)} locked />
          {me.probationEndDate && <Row label="Probation ends" value={longYearDate(me.probationEndDate)} locked />}
        </section>

        {(me.isHR || me.isManager || (me.isFinance && !me.isManager && !me.isHR)) && (
          <nav className="list" aria-label="More">
            {me.isHR && <MenuLink to="/admin" icon="sliders" label="HR admin" sub="Employees, onboarding, leave policy" />}
            {(me.isManager || me.isHR) && <MenuLink to="/attendance" icon="clock" label="My attendance" />}
            {me.isFinance && !me.isManager && !me.isHR && <MenuLink to="/approvals" icon="inbox" label="Approvals" sub="Money checks and expenses to pay" />}
          </nav>
        )}
      </main>
      {editing && <EditSheet field={editing} onClose={() => setEditing(null)} />}
      {appearance && <AppearanceSheet onClose={() => setAppearance(false)} />}
      {loggingOut && <LogoutSheet onClose={() => setLoggingOut(false)} />}
    </>
  );
}

/** Appearance (design: E09): Light, Dark or Match my phone. Changes at once, saved on this phone. */
function AppearanceSheet({ onClose }: { onClose: () => void }) {
  const [pref, setPref] = useThemePref();
  const options: { value: ThemePref; icon: "sun" | "moon" | "phone"; title: string; sub: string }[] = [
    { value: "light", icon: "sun", title: "Light", sub: "Bright, best outdoors" },
    { value: "dark", icon: "moon", title: "Dark", sub: "Easy on the eyes at night" },
    { value: "system", icon: "phone", title: "Match my phone", sub: "Follows your phone setting. Default" },
  ];
  return (
    <Sheet title="Appearance" onClose={onClose}>
      <p className="s" style={{ marginTop: -12 }}>Changes right away. Saved on this phone.</p>
      <div className="col" role="radiogroup" aria-label="Theme" style={{ gap: 8 }}>
        {options.map((o) => {
          const on = pref === o.value;
          return (
            <button key={o.value} type="button" className={cx("li", "pick", on && "on")} role="radio" aria-checked={on} onClick={() => setPref(o.value)}>
              <span className="sq"><Icon name={o.icon} /></span>
              <span className="col" style={{ gap: 0, flex: 1, textAlign: "left" }}>
                <span className="p b">{o.title}</span>
                <span className="s">{o.sub}</span>
              </span>
              {on ? <span className="sq tick"><Icon name="check" /></span> : <span className="radio" aria-hidden="true" />}
            </button>
          );
        })}
      </div>
      <button className="btn" onClick={onClose}>Done</button>
    </Sheet>
  );
}

function Row({ label, value, onEdit, locked, last }: { label: string; value: ReactNode; onEdit?: () => void; locked?: boolean; last?: boolean }) {
  return (
    <div className="row sp" style={{ minHeight: onEdit ? 48 : 40, padding: last ? 0 : "2px 0" }}>
      <div className="col" style={{ gap: 0, flex: 1, minWidth: 0 }}>
        <span className="s">{label}</span>
        <span className="p" style={{ overflowWrap: "anywhere" }}>{value}</span>
      </div>
      {onEdit && (
        <button className="ib" style={{ color: "var(--navy)", width: 40, height: 40 }} aria-label={`Edit ${label.toLowerCase()}`} onClick={onEdit}>
          <Icon name="edit" />
        </button>
      )}
      {locked && <Status tone="gry"><Icon name="lock" size="s" />HR</Status>}
    </div>
  );
}

function MenuLink({ to, icon, label, sub }: { to: string; icon: string; label: string; sub?: string }) {
  return (
    <Link to={to} className="li">
      <span className="ico m"><Icon name={icon} /></span>
      <span className="col" style={{ gap: 0, flex: 1 }}>
        <span className="p b">{label}</span>
        {sub && <span className="s">{sub}</span>}
      </span>
      <Icon name="next" />
    </Link>
  );
}

function EditSheet({ field, onClose }: { field: "phone" | "personalEmail" | "emergency"; onClose: () => void }) {
  const me = useMe();
  const qc = useQueryClient();
  const toast = useToast();
  const [phone, setPhone] = useState((me.phone ?? "").replace(/^\+91\s?/, ""));
  const [email, setEmail] = useState(me.personalEmail ?? "");
  const [eName, setEName] = useState(me.emergencyName ?? "");
  const [eRel, setERel] = useState(me.emergencyRelation ?? "");
  const [ePhone, setEPhone] = useState((me.emergencyPhone ?? "").replace(/^\+91\s?/, ""));

  const save = useMutation({
    mutationFn: () =>
      api("/me", {
        method: "PATCH",
        body:
          field === "phone"
            ? { phone: `+91 ${phone.trim()}` }
            : field === "personalEmail"
              ? { personalEmail: email.trim() }
              : { emergencyName: eName.trim(), emergencyRelation: eRel, emergencyPhone: `+91 ${ePhone.trim()}` },
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["me"] });
      toast({ text: "Saved" });
      onClose();
    },
  });
  const title = field === "phone" ? "Phone" : field === "personalEmail" ? "Personal email" : "Emergency contact";
  return (
    <Sheet title={title} onClose={onClose}>
      <form className="col" style={{ gap: 16 }} onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        {field === "phone" && <PhoneInput id="ph" label="Phone" value={phone} onChange={setPhone} />}
        {field === "personalEmail" && (
          <Field label="Personal email" htmlFor="pe" hint="Optional. HR uses it only if your work email stops working.">
            <input id="pe" className="in" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
        )}
        {field === "emergency" && (
          <>
            <Field label="Full name" required htmlFor="en"><input id="en" className="in" value={eName} onChange={(e) => setEName(e.target.value)} /></Field>
            <div className="f">
              <span className="fl">Relation<span className="req">*</span></span>
              <div className="r8 wrap" role="radiogroup">
                {RELATIONS.map((r) => <button type="button" key={r} role="radio" aria-checked={eRel === r} className={cx("chip", eRel === r && "sel")} onClick={() => setERel(r)}>{r}</button>)}
              </div>
            </div>
            <PhoneInput id="ep" label="Phone" value={ePhone} onChange={setEPhone} />
          </>
        )}
        {save.error && <Banner tone="bad" role="alert"><p className="p">{save.error.message}</p></Banner>}
        <button className="btn" disabled={save.isPending}>{save.isPending ? <Spinner white /> : null}Save</button>
      </form>
    </Sheet>
  );
}

export function PhoneInput({ id, label, value, onChange }: { id: string; label: string; value: string; onChange: (v: string) => void }) {
  return (
    <Field label={label} required htmlFor={id}>
      <div className="row" style={{ gap: 8 }}>
        <span className="in lock" style={{ width: 72, flex: "none", justifyContent: "center" }}>+91</span>
        <input id={id} className="in" inputMode="tel" autoComplete="tel-national" placeholder="98765 43210" value={value} onChange={(e) => onChange(e.target.value)} />
      </div>
    </Field>
  );
}

// People directory ------------------------------------------------------------------------

export function People() {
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
    <>
      <TopBar title="People" back />
      <main className="bd">
        <Link to="/org" className="li" style={{ padding: "8px 16px" }}><span className="ico m"><Icon name="list" /></span><span className="col" style={{ gap: 0, flex: 1, minWidth: 0 }}><span className="p b">Org chart</span><span className="s">Who reports to whom</span></span><Icon name="next" /></Link>
        <label className="search" style={{ width: "100%" }}>
          <Icon name="search" />
          <input type="search" placeholder="Search by name, team or role" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search people" />
        </label>
        {list.isPending ? (
          <><Skeleton h={72} /><Skeleton h={72} /><Skeleton h={72} /></>
        ) : list.error ? (
          <ErrorState title="Couldn't load people" onRetry={() => list.refetch()} />
        ) : people.length === 0 ? (
          <EmptyState icon="search" title="No one matches" body="Try a first name, a team or a role." />
        ) : (
          <div className="list">
            {people.map((p) => (
              <Link key={p.id} to={`/people/${p.id}`} className="li" style={{ padding: "8px 16px" }}>
                <Avatar name={p.name} photoUrl={p.photoUrl} />
                <span className="col" style={{ gap: 0, flex: 1, minWidth: 0 }}>
                  <span className="p b">{p.name}</span>
                  <span className="s">{p.designation} · {p.department}</span>
                </span>
              </Link>
            ))}
            {list.hasNextPage && (
              <button className="btn sec" disabled={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>
                {list.isFetchingNextPage ? <Spinner /> : null}Show more
              </button>
            )}
          </div>
        )}
      </main>
    </>
  );
}

const TODAY: Record<string, { t: string; tone: "ok" | "nv" | "lil" }> = {
  in_office: { t: "In office today", tone: "ok" },
  wfh: { t: "Working from home today", tone: "nv" },
  on_duty: { t: "On duty today", tone: "nv" },
  on_leave: { t: "On leave today", tone: "lil" },
};

/** A colleague's profile (design E10): who they are, who they report to, their team and badges. */
export function Person() {
  const { id } = useParams();
  const viewer = useMe();
  const [giving, setGiving] = useState(false);
  const [allTeam, setAllTeam] = useState(false);
  const q = useQuery({ queryKey: ["person", id], queryFn: () => api<any>(`/people/${id}`) });
  const badges = useQuery({ queryKey: ["badges", "of", id], queryFn: () => api<{ items: any[] }>(`/badges/of/${id}`) });
  const p = q.data;
  const team: any[] = p?.team?.people ?? [];
  // Two of the same badge show once.
  const shelf = [...new Map((badges.data?.items ?? []).map((b) => [b.badgeName, b])).values()];
  return (
    <>
      <TopBar title={p?.name ?? "Profile"} back />
      <main className="bd pb">
        {q.isPending ? (
          <Skeleton h={240} />
        ) : q.error ? (
          <ErrorState title="Couldn't load this profile" onRetry={() => q.refetch()} />
        ) : (
          <>
            <div className="row" style={{ gap: 16 }}>
              <Avatar name={p.name} photoUrl={p.photoUrl} size="lg" tint="l3" />
              <div className="col" style={{ gap: 8, minWidth: 0 }}>
                <div>
                  <h2 className="t2">{p.name}</h2>
                  <p className="s">{[p.designation, p.department].filter(Boolean).join(" · ")}</p>
                </div>
                {p.today && TODAY[p.today] && <span className={`st ${TODAY[p.today].tone}`} style={{ alignSelf: "flex-start" }}>{TODAY[p.today].t}</span>}
              </div>
            </div>
            <section className="card" style={{ gap: 0 }}>
              <div className="drow"><span className="s">Reports to</span><span className="p b">{p.managerId ? <Link to={`/people/${p.managerId}`} className="lnk">{p.managerName}</Link> : "No one"}</span></div>
              <div className="drow"><span className="s">Joined</span><span className="p b">{longYearDate(p.joiningDate)}</span></div>
              <div className="drow"><span className="s">Work email</span><span className="p b"><a href={`mailto:${p.email}`} style={{ color: "inherit", textDecoration: "none" }}>{p.email}</a></span></div>
              {p.phone && <div className="drow"><span className="s">Phone</span><span className="p b"><a href={`tel:${p.phone}`} style={{ color: "inherit", textDecoration: "none" }}>{p.phone}</a></span></div>}
            </section>
            {team.length > 0 && (
              <section className="card" style={{ gap: 8 }}>
                <div className="row sp">
                  <h3 className="t3" style={{ fontWeight: 700 }}>{p.team.kind === "reports" ? "Team" : "Teammates"} · {team.length}</h3>
                  <button className="lnk" onClick={() => setAllTeam(!allTeam)}>{allTeam ? "Show less" : "See all"}</button>
                </div>
                {allTeam ? (
                  <div className="col" style={{ gap: 0 }}>
                    {team.map((r) => (
                      <Link key={r.id} to={`/people/${r.id}`} className="row" style={{ gap: 16, minHeight: 56, textDecoration: "none", color: "inherit" }}>
                        <Avatar name={r.name} photoUrl={r.photoUrl} size="sm" />
                        <span className="col" style={{ gap: 0, flex: 1, minWidth: 0 }}><span className="p b ell">{r.name}</span><span className="s ell">{r.designation}</span></span>
                        <Icon name="next" size="s" />
                      </Link>
                    ))}
                  </div>
                ) : (
                  <div className="r8" style={{ flexWrap: "wrap" }}>
                    {team.slice(0, 6).map((r) => (
                      <Link key={r.id} to={`/people/${r.id}`} aria-label={r.name} title={r.name} style={{ textDecoration: "none" }}><Avatar name={r.name} photoUrl={r.photoUrl} /></Link>
                    ))}
                    {team.length > 6 && <span className="s">+{team.length - 6}</span>}
                  </div>
                )}
              </section>
            )}
            <section className="card" style={{ gap: 8 }}>
              <h3 className="t3" style={{ fontWeight: 700 }}>Badges · {badges.data?.items.length ?? 0}</h3>
              {shelf.length > 0 ? (
                <div className="r8 wrap">
                  {shelf.map((b) => <span key={b.id} className="bchip" title={b.citation ?? undefined}><Icon name={(b.icon || "award") as IconName} size="s" />{b.badgeName}</span>)}
                </div>
              ) : (
                <p className="s">No badges yet.</p>
              )}
            </section>
            {p.id !== viewer.id && (
              <button className="btn sec" onClick={() => setGiving(true)}><Icon name="award" size="s" />{viewer.isHR || viewer.isManager ? "Give a badge" : "Nominate for a badge"}</button>
            )}
          </>
        )}
      </main>
      {giving && p && <GiveSheet canAward={viewer.isHR || viewer.isManager} to={{ id: p.id, name: p.name }} onClose={() => setGiving(false)} />}
    </>
  );
}
