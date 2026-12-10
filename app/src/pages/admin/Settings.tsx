// HR: missed check-outs, leave rules and holidays. Super-admin: office locations.
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Crosshair, Plus, Trash2 } from "lucide-react";
import { shortDate } from "@venxr/shared/src/dates";
import { api } from "../../lib/api";
import { getPosition } from "../../lib/geo";
import { time } from "../../lib/format";
import { Page } from "../../components/Layout";
import { Button, Card, Chip, Empty, ErrorNote, Field, Input, Segmented, Select, Sheet, Skeleton, useToast } from "../../components/ui";

export function Corrections() {
  const qc = useQueryClient();
  const toast = useToast();
  const [tab, setTab] = useState<"pending" | "done">("pending");
  const q = useQuery({ queryKey: ["corrections", tab], queryFn: () => api<{ corrections: any[] }>(`/hr/corrections?status=${tab}`) });
  const [editTime, setEditTime] = useState<Record<string, string>>({});
  const decide = useMutation({
    mutationFn: ({ id, approve, outTime }: { id: string; approve: boolean; outTime?: string }) =>
      api(`/hr/corrections/${id}/decide`, { body: { approve, outTime, comment: "" } }),
    onSuccess: (_d, v) => {
      toast(v.approve ? "Corrected" : "Rejected");
      qc.invalidateQueries({ queryKey: ["corrections"] });
    },
    onError: (e: any) => toast(e.message),
  });
  const istTime = (iso: string) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" });
  return (
    <Page title="Missed check-outs" back>
      <Segmented value={tab} onChange={setTab} options={[{ value: "pending", label: "To review" }, { value: "done", label: "Done" }]} />
      <div className="mt-4 space-y-3">
        {q.isPending ? (
          <Skeleton className="h-32" />
        ) : !q.data?.corrections.length ? (
          <Empty title={tab === "pending" ? "Nothing to review" : "No decisions yet"} />
        ) : (
          q.data.corrections.map((c) => (
            <Card key={c.id}>
              <div className="flex items-start justify-between">
                <div>
                  <p className="font-medium text-navy">{c.userName}</p>
                  <p className="text-sm text-muted">{shortDate(c.workDate)} · in at {time(c.inAt)}</p>
                </div>
                {tab === "done" && <Chip tone={c.status === "approved" ? "emerald" : "coral"}>{c.status === "approved" ? "Corrected" : "Rejected"}</Chip>}
              </div>
              <p className="mt-2 text-sm text-graphite">Says they left at <b>{time(c.requestedOutAt)}</b>: “{c.reason}”</p>
              {tab === "pending" ? (
                <div className="mt-3 space-y-3">
                  <Field label="Check-out time to record">
                    <Input type="time" value={editTime[c.id] ?? istTime(c.requestedOutAt)} onChange={(e) => setEditTime({ ...editTime, [c.id]: e.target.value })} />
                  </Field>
                  <div className="grid grid-cols-2 gap-3">
                    <Button variant="danger" onClick={() => decide.mutate({ id: c.id, approve: false })}>Reject</Button>
                    <Button onClick={() => decide.mutate({ id: c.id, approve: true, outTime: editTime[c.id] ?? istTime(c.requestedOutAt) })}>Approve</Button>
                  </div>
                </div>
              ) : (
                <p className="mt-1 text-xs text-muted">By {c.decidedByName}{c.finalOutAt ? ` · recorded ${time(c.finalOutAt)}` : ""}</p>
              )}
            </Card>
          ))
        )}
      </div>
    </Page>
  );
}

export function LeaveSettings() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["hr-leave"], queryFn: () => api<{ types: any[]; settings: any }>("/hr/leave-types") });
  const hol = useQuery({ queryKey: ["hr-holidays"], queryFn: () => api<{ holidays: any[] }>("/hr/holidays") });
  const [settings, setSettings] = useState<any>(null);
  const [newHoliday, setNewHoliday] = useState({ date: "", name: "" });
  useEffect(() => {
    if (q.data) setSettings(q.data.settings);
  }, [q.data]);

  const saveType = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: any }) => api(`/hr/leave-types/${id}`, { method: "PATCH", body: patch }),
    onSuccess: () => { toast("Saved"); qc.invalidateQueries({ queryKey: ["hr-leave"] }); },
    onError: (e: any) => toast(e.message),
  });
  const saveSettings = useMutation({
    mutationFn: () => api("/hr/leave-settings", { method: "PATCH", body: { monthlyCredit: Number(settings.monthlyCredit), probationCredit: Number(settings.probationCredit), carryOverMax: Number(settings.carryOverMax) } }),
    onSuccess: () => { toast("Saved. Balances update for everyone."); qc.invalidateQueries({ queryKey: ["hr-leave"] }); },
  });
  const addHoliday = useMutation({
    mutationFn: () => api("/hr/holidays", { body: newHoliday }),
    onSuccess: () => { setNewHoliday({ date: "", name: "" }); qc.invalidateQueries({ queryKey: ["hr-holidays"] }); },
  });
  const delHoliday = useMutation({
    mutationFn: (date: string) => api(`/hr/holidays/${date}`, { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["hr-holidays"] }),
  });

  return (
    <Page title="Leave rules" back>
      {!q.data || !settings ? (
        <Skeleton className="h-64" />
      ) : (
        <div className="space-y-4">
          <Card>
            <p className="font-medium text-navy">Shared balance</p>
            <p className="text-xs text-muted">Leave year: 1 April to 31 March.</p>
            <div className="mt-3 grid grid-cols-3 gap-2">
              <Field label="Per month"><Input type="number" step="0.5" value={settings.monthlyCredit} onChange={(e) => setSettings({ ...settings, monthlyCredit: e.target.value })} /></Field>
              <Field label="On probation"><Input type="number" step="0.5" value={settings.probationCredit} onChange={(e) => setSettings({ ...settings, probationCredit: e.target.value })} /></Field>
              <Field label="Carry-over"><Input type="number" step="0.5" value={settings.carryOverMax} onChange={(e) => setSettings({ ...settings, carryOverMax: e.target.value })} /></Field>
            </div>
            <ErrorNote error={saveSettings.error} />
            <Button size="sm" className="mt-3" loading={saveSettings.isPending} onClick={() => saveSettings.mutate()}>Save</Button>
          </Card>
          {q.data.types.map((t) => <TypeCard key={t.id} type={t} onSave={(patch) => saveType.mutate({ id: t.id, patch })} />)}

          <Card>
            <p className="font-medium text-navy">Public holidays</p>
            <p className="text-xs text-muted">Not counted against leave. Festival dates are estimates until the state confirms them.</p>
            <ul className="mt-3 divide-y divide-lavender">
              {hol.data?.holidays.map((h) => (
                <li key={h.date} className="flex items-center justify-between py-2 text-sm">
                  <span className="text-navy">{shortDate(h.date)} {h.date.slice(0, 4)} · {h.name}</span>
                  <button className="p-1 text-navy" aria-label={`Remove ${h.name}`} onClick={() => delHoliday.mutate(h.date)}><Trash2 size={16} /></button>
                </li>
              ))}
            </ul>
            <form className="mt-3 grid grid-cols-5 gap-2" onSubmit={(e) => { e.preventDefault(); addHoliday.mutate(); }}>
              <Input className="col-span-2" type="date" required value={newHoliday.date} onChange={(e) => setNewHoliday({ ...newHoliday, date: e.target.value })} aria-label="Holiday date" />
              <Input className="col-span-2" required placeholder="Name" value={newHoliday.name} onChange={(e) => setNewHoliday({ ...newHoliday, name: e.target.value })} aria-label="Holiday name" />
              <Button type="submit" size="sm" className="h-full" aria-label="Add holiday"><Plus size={16} /></Button>
            </form>
            <ErrorNote error={addHoliday.error} />
          </Card>
        </div>
      )}
    </Page>
  );
}

function TypeCard({ type, onSave }: { type: any; onSave: (patch: any) => void }) {
  const [t, setT] = useState(type);
  useEffect(() => setT(type), [type]);
  const num = (v: string) => (v === "" ? null : Number(v));
  return (
    <Card>
      <div className="flex items-center justify-between">
        <p className="font-medium text-navy">{t.name} leave</p>
        <Chip tone={t.active ? "emerald" : "lavender"}>{t.active ? "On" : "Off"}</Chip>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Field label="Notice (days)"><Input type="number" min={0} value={t.noticeDays} onChange={(e) => setT({ ...t, noticeDays: Number(e.target.value) })} /></Field>
        <Field label="Max per request"><Input type="number" min={1} placeholder="No limit" value={t.maxDays ?? ""} onChange={(e) => setT({ ...t, maxDays: num(e.target.value) })} /></Field>
        <Field label="Document after (days)"><Input type="number" min={1} placeholder="Never" value={t.documentAfterDays ?? ""} onChange={(e) => setT({ ...t, documentAfterDays: num(e.target.value) })} /></Field>
        <Field label="Apply after (days)"><Input type="number" min={0} value={t.backdateDays} onChange={(e) => setT({ ...t, backdateDays: Number(e.target.value) })} /></Field>
      </div>
      <label className="mt-3 flex items-center gap-3 text-sm text-navy">
        <input type="checkbox" className="h-5 w-5 accent-navy" checked={t.halfDayAllowed} onChange={(e) => setT({ ...t, halfDayAllowed: e.target.checked })} /> Half days allowed
      </label>
      <Button size="sm" className="mt-3" onClick={() => onSave({ noticeDays: t.noticeDays, maxDays: t.maxDays, documentAfterDays: t.documentAfterDays, backdateDays: t.backdateDays, halfDayAllowed: t.halfDayAllowed })}>
        Save
      </Button>
    </Card>
  );
}

export function Locations() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["admin-locations"], queryFn: () => api<{ locations: any[] }>("/admin/locations") });
  const [editing, setEditing] = useState<any | null>(null);
  return (
    <Page title="Office locations" back>
      <p className="text-sm text-muted">Check-in works within each location's radius. Switch a location off instead of deleting it, so past attendance keeps its record.</p>
      <Button full className="mt-4" onClick={() => setEditing({ name: "", type: "office", address: "", lat: null, lng: null, radiusM: 100, active: true })}>
        <Plus size={18} /> Add location
      </Button>
      <div className="mt-4 space-y-3">
        {q.isPending ? (
          <Skeleton className="h-32" />
        ) : (
          q.data?.locations.map((l) => (
            <Card key={l.id} onClick={() => setEditing(l)}>
              <div className="flex items-center justify-between">
                <p className="font-medium text-navy">{l.name}</p>
                <Chip tone={l.active ? "emerald" : "lavender"}>{l.active ? "On" : "Off"}</Chip>
              </div>
              <p className="text-xs text-muted">
                {l.type === "client" ? "Client site" : "Office"} · {l.radiusM} m radius · {l.lat !== null ? `${l.lat.toFixed(5)}, ${l.lng.toFixed(5)}` : "no pin yet"}
              </p>
            </Card>
          ))
        )}
      </div>
      <LocationSheet location={editing} onClose={() => { setEditing(null); qc.invalidateQueries({ queryKey: ["admin-locations"] }); }} />
    </Page>
  );
}

function LocationSheet({ location, onClose }: { location: any | null; onClose: () => void }) {
  const toast = useToast();
  const [l, setL] = useState<any>(location);
  const [accuracy, setAccuracy] = useState<number | null>(null);
  const [locating, setLocating] = useState(false);
  const [geoError, setGeoError] = useState<unknown>(null);
  useEffect(() => {
    setL(location);
    setAccuracy(null);
    setGeoError(null);
  }, [location]);
  const save = useMutation({
    mutationFn: () => {
      const body = { name: l.name, type: l.type, address: l.address, lat: l.lat, lng: l.lng, radiusM: Number(l.radiusM), active: l.active };
      return l.id ? api(`/admin/locations/${l.id}`, { method: "PATCH", body }) : api("/admin/locations", { body });
    },
    onSuccess: () => { toast("Location saved"); onClose(); },
  });
  if (!l) return null;
  return (
    <Sheet open onClose={onClose} title={l.id ? "Edit location" : "Add location"}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <Field label="Name"><Input required value={l.name} onChange={(e) => setL({ ...l, name: e.target.value })} /></Field>
        <Field label="Type">
          <Select value={l.type} onChange={(e) => setL({ ...l, type: e.target.value })}>
            <option value="office">Office</option>
            <option value="client">Client site</option>
          </Select>
        </Field>
        <Field label="Address"><Input value={l.address} onChange={(e) => setL({ ...l, address: e.target.value })} /></Field>
        <div className="rounded-2xl border border-lavender bg-white p-4">
          <p className="text-sm font-medium text-navy">Map pin</p>
          <p className="text-xs text-muted">Stand inside the office, ideally near the middle, and tap the button.</p>
          <Button
            type="button"
            variant="secondary"
            full
            className="mt-3"
            loading={locating}
            onClick={async () => {
              setLocating(true);
              setGeoError(null);
              try {
                const fix = await getPosition();
                setL({ ...l, lat: Number(fix.lat.toFixed(6)), lng: Number(fix.lng.toFixed(6)) });
                setAccuracy(Math.round(fix.accuracy));
              } catch (e) {
                setGeoError(e);
              } finally {
                setLocating(false);
              }
            }}
          >
            <Crosshair size={18} /> Use my current position
          </Button>
          {accuracy !== null && <p className="mt-2 text-xs text-muted">Accuracy about {accuracy} m{accuracy > 50 ? ". Try again near a window for a better fix." : "."}</p>}
          <ErrorNote error={geoError} />
          <div className="mt-3 grid grid-cols-2 gap-2">
            <Field label="Latitude"><Input type="number" step="any" value={l.lat ?? ""} onChange={(e) => setL({ ...l, lat: e.target.value === "" ? null : Number(e.target.value) })} /></Field>
            <Field label="Longitude"><Input type="number" step="any" value={l.lng ?? ""} onChange={(e) => setL({ ...l, lng: e.target.value === "" ? null : Number(e.target.value) })} /></Field>
          </div>
        </div>
        <Field label="Radius (metres)" hint="100 m suits most offices. Indoor GPS can be 20 to 50 m off.">
          <Input type="number" min={30} max={2000} value={l.radiusM} onChange={(e) => setL({ ...l, radiusM: e.target.value })} />
        </Field>
        <label className="flex items-center gap-3 text-sm text-navy">
          <input type="checkbox" className="h-5 w-5 accent-navy" checked={l.active} onChange={(e) => setL({ ...l, active: e.target.checked })} /> Location is on (people can check in here)
        </label>
        <ErrorNote error={save.error} />
        <Button full type="submit" loading={save.isPending}>Save location</Button>
      </form>
    </Sheet>
  );
}
