// Locations (design: H08), HR and super-admin: where people can check in. Drag the pin or use
// your current position; the dashed circle is the check-in radius.
import { useEffect, useRef, useState } from "react";
import { orderCorners } from "@venxr/shared/src/geo";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { api } from "../../lib/api";
import { getPosition } from "../../lib/geo";
import { ErrorText, Field, Icon, Skeleton, Spinner, Status, cx, useToast } from "../../components/kit";
import { Head } from "./Admin";

interface Loc {
  id?: string;
  name: string;
  type: "office" | "client";
  address: string;
  lat: number | null;
  lng: number | null;
  radiusM: number;
  corners?: [number, number][] | null;
  active: boolean;
}
const BLANK: Loc = { name: "", type: "office", address: "", lat: 18.5204, lng: 73.8567, radiusM: 100, active: true };

export function Locations() {
  const qc = useQueryClient();
  const toast = useToast();
  const q = useQuery({ queryKey: ["admin-locations"], queryFn: () => api<{ locations: Loc[] }>("/admin/locations") });
  const [sel, setSel] = useState<Loc | null>(null);
  const list = q.data?.locations ?? [];
  useEffect(() => {
    if (!sel && list.length) setSel({ ...list[0]! });
  }, [list, sel]);
  const original = sel?.id ? list.find((l) => l.id === sel.id) : null;
  const dirty = sel && JSON.stringify(sel) !== JSON.stringify(original ?? null);

  const save = useMutation({
    mutationFn: (l: Loc) => {
      const body = { name: l.name.trim(), type: l.type, address: l.address.trim(), lat: l.lat, lng: l.lng, radiusM: l.radiusM, active: l.active, corners: l.corners != null ? l.corners : null };
      return l.id ? api<Loc>(`/admin/locations/${l.id}`, { method: "PATCH", body }) : api<Loc>("/admin/locations", { body });
    },
    onSuccess: (saved) => {
      qc.invalidateQueries({ queryKey: ["admin-locations"] });
      qc.invalidateQueries({ queryKey: ["today"] });
      setSel({ ...saved });
      toast({ text: `${saved.name} saved` });
    },
  });
  const toggle = useMutation({
    mutationFn: (l: Loc) => api<Loc>(`/admin/locations/${l.id}`, { method: "PATCH", body: { active: !l.active } }),
    onSuccess: (saved) => {
      qc.invalidateQueries({ queryKey: ["admin-locations"] });
      if (sel?.id === saved.id) setSel({ ...saved });
    },
  });

  const [confirmDel, setConfirmDel] = useState(false);
  useEffect(() => setConfirmDel(false), [sel?.id]);
  const del = useMutation({
    mutationFn: (l: Loc) => api(`/admin/locations/${l.id}`, { method: "DELETE" }),
    onSuccess: (_r, l) => {
      qc.invalidateQueries({ queryKey: ["admin-locations"] });
      qc.invalidateQueries({ queryKey: ["today"] });
      setSel(list.find((x) => x.id !== l.id) ? { ...list.find((x) => x.id !== l.id)! } : null);
      toast({ text: `${l.name} deleted` });
    },
  });

  return (
    <>
      <Head
        title="Locations"
        sub="Where people can check in."
        actions={<button className="btn" style={{ width: "auto" }} onClick={() => setSel({ ...BLANK })}><Icon name="plus" />Add location</button>}
      />
      {q.isPending ? <Skeleton h={480} /> : q.error ? <ErrorText error={q.error} /> : (
        <div className="row wrap" style={{ alignItems: "flex-start", gap: 24 }}>
          <div className="col" style={{ flex: "1 1 280px", maxWidth: 380, gap: 8 }}>
            {list.map((l) => (
              <div key={l.id} className="li" style={{ cursor: "pointer", border: sel?.id === l.id ? "2px solid var(--navy)" : undefined, opacity: l.active ? 1 : 0.7 }} onClick={() => setSel({ ...l })}>
                <span className="ico m"><Icon name={l.type === "office" ? "building" : "pin"} /></span>
                <span className="col" style={{ gap: 0, flex: 1, minWidth: 0 }}>
                  <span className="p b">{l.name}</span>
                  <span className="s">{l.type === "office" ? "Office" : "Client site"} · {l.corners?.length === 4 ? "4-corner boundary" : `${l.radiusM} m radius`}</span>
                  {l.address && <span className="s">{l.address}</span>}
                </span>
                {!l.active && <Status tone="gry">Off</Status>}
                <button className={cx("tog", !l.active && "offt")} aria-label={`${l.name} active`} aria-pressed={l.active} onClick={(e) => { e.stopPropagation(); toggle.mutate(l); }} />
              </div>
            ))}
            {list.length === 0 && <p className="p muted">No locations yet. Add your first office.</p>}
            <p className="hint"><Icon name="info" size="s" />Turn a site off to pause it, or delete it to remove it from this list. Past attendance keeps its place name.</p>
          </div>
          {sel && (
            <section className="panel" style={{ flex: "2 1 420px" }}>
              <div className="r8 sp">
                <h2 className="t2">{sel.id ? sel.name || "Location" : "New location"}</h2>
                <span className="r8 s">Active <button className={cx("tog", !sel.active && "offt")} aria-label="Active" aria-pressed={sel.active} onClick={() => setSel({ ...sel, active: !sel.active })} /></span>
              </div>
              <p className="fl">Boundary type</p>
              <div className="seg" role="radiogroup" aria-label="Boundary type">
                {([["circle", "Circle (radius)"], ["corners", "4 corners"]] as const).map(([v, l]) => {
                  const on = v === "corners" ? sel.corners != null : sel.corners == null;
                  return <button key={v} role="radio" aria-checked={on} className={on ? "on" : ""} onClick={() => setSel({ ...sel, corners: v === "corners" ? (sel.corners ?? []) : null })}>{l}</button>;
                })}
              </div>
              {sel.corners != null && (
                <p className="hint">
                  <Icon name="info" size="s" />
                  {sel.corners.length < 4 ? `Tap corner ${sel.corners.length + 1} of 4 on the map.` : "Boundary set. Tap the map again to start over."}
                  {sel.corners.length > 0 && <button className="lnk" style={{ fontSize: 12, marginLeft: 8 }} onClick={() => setSel({ ...sel, corners: [] })}>Clear</button>}
                </p>
              )}
              <MapPicker
                loc={sel}
                onMove={(lat, lng) =>
                  setSel((s) => {
                    if (!s) return s;
                    if (s.corners == null) return { ...s, lat, lng };
                    const tapped: [number, number][] = s.corners.length >= 4 ? [[lat, lng]] : [...s.corners, [lat, lng]];
                    const next = tapped.length === 4 ? (orderCorners(tapped) as [number, number][]) : tapped;
                    // The pin sits in the middle of the 4 corners.
                    const mid = next.length === 4 ? { lat: Number((next.reduce((a, c) => a + c[0], 0) / 4).toFixed(6)), lng: Number((next.reduce((a, c) => a + c[1], 0) / 4).toFixed(6)) } : {};
                    return { ...s, ...mid, corners: next };
                  })
                }
              />
              {sel.corners != null && (
                <CornerInputs
                  corners={sel.corners}
                  onChange={(typed) =>
                    setSel((s) => {
                      if (!s) return s;
                      let next = typed;
                      const full = next.length === 4 && next.every((c) => Number.isFinite(c[0]) && Number.isFinite(c[1]));
                      if (full) next = orderCorners(next) as [number, number][];
                      const mid = full ? { lat: Number((next.reduce((a, c) => a + c[0], 0) / 4).toFixed(6)), lng: Number((next.reduce((a, c) => a + c[1], 0) / 4).toFixed(6)) } : {};
                      return { ...s, ...mid, corners: next };
                    })
                  }
                />
              )}
              <UseHere onFix={(lat, lng) => setSel((s) => (s ? { ...s, lat, lng } : s))} />
              {sel.corners == null && <div className="f">
                <div className="r8 sp"><span className="fl">Check-in radius</span><span className="p b">{sel.radiusM} m{sel.radiusM === 100 ? " (default)" : ""}</span></div>
                <input type="range" min={50} max={500} step={10} value={Math.min(500, Math.max(50, sel.radiusM))} onChange={(e) => setSel({ ...sel, radiusM: Number(e.target.value) })} aria-label="Check-in radius in metres" style={{ width: "100%", accentColor: "var(--navy)" }} />
                <div className="r8 sp"><span className="s">50 m · stricter</span><span className="s">500 m · looser</span></div>
              </div>}
              <div className="grid2">
                <Field label="Name" required htmlFor="ln"><input id="ln" className="in" value={sel.name} onChange={(e) => setSel({ ...sel, name: e.target.value })} placeholder="Venxr Pune office" /></Field>
                <div className="f">
                  <span className="fl">Type</span>
                  <div className="seg" role="radiogroup" aria-label="Type">
                    {(["office", "client"] as const).map((t) => <button key={t} role="radio" aria-checked={sel.type === t} className={sel.type === t ? "on" : ""} onClick={() => setSel({ ...sel, type: t })}>{t === "office" ? "Office" : "Client site"}</button>)}
                  </div>
                </div>
              </div>
              <Field label="Address" htmlFor="la"><input id="la" className="in" value={sel.address} onChange={(e) => setSel({ ...sel, address: e.target.value })} placeholder="Baner Road, Pune" /></Field>
              <p className="s">{sel.lat?.toFixed(6)}, {sel.lng?.toFixed(6)}</p>
              <ErrorText error={save.error ?? toggle.error ?? del.error} />
              <div className="r8 wrap" style={{ justifyContent: "flex-end" }}>
                {sel.id && (
                  confirmDel ? (
                    <>
                      <span className="s" style={{ marginRight: "auto" }}>Delete {sel.name}?</span>
                      <button className="btn sec" style={{ width: "auto" }} onClick={() => setConfirmDel(false)}>Keep</button>
                      <button className="btn danger" style={{ width: "auto" }} disabled={del.isPending} onClick={() => del.mutate(sel)}>{del.isPending ? <Spinner /> : <Icon name="trash" />}Yes, delete</button>
                    </>
                  ) : (
                    <button className="btn sec" style={{ width: "auto", marginRight: "auto", color: "var(--coral-ink)" }} onClick={() => setConfirmDel(true)}><Icon name="trash" />Delete</button>
                  )
                )}
                {!confirmDel && <>
                <button className="btn sec" style={{ width: "auto" }} disabled={!dirty} onClick={() => setSel(original ? { ...original } : list[0] ? { ...list[0] } : null)}>Discard</button>
                <button className="btn" style={{ width: "auto" }} disabled={!dirty || sel.name.trim().length < 2 || save.isPending || (sel.corners != null && sel.corners.length !== 4)} onClick={() => save.mutate(sel)}>{save.isPending ? <Spinner white /> : null}Save location</button>
                </>}
              </div>
            </section>
          )}
        </div>
      )}
    </>
  );
}

function UseHere({ onFix }: { onFix: (lat: number, lng: number) => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="col" style={{ gap: 4 }}>
      <button
        className="btn sm sec"
        style={{ width: "auto", alignSelf: "flex-start" }}
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          setErr(null);
          try {
            const f = await getPosition();
            onFix(f.lat, f.lng);
          } catch (e: any) {
            setErr(e.message);
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? <Spinner /> : <Icon name="target" size="s" />}Use my current position
      </button>
      {err && <p className="errt"><Icon name="warn" size="s" />{err}</p>}
    </div>
  );
}

const pinIcon = L.divIcon({
  className: "",
  html: `<svg width="32" height="40" viewBox="0 0 24 30" aria-hidden="true"><path d="M12 29s10-9.5 10-17A10 10 0 0 0 2 12c0 7.5 10 17 10 17z" fill="#050545"/><circle cx="12" cy="12" r="4" fill="#83C2F8"/></svg>`,
  iconSize: [32, 40],
  iconAnchor: [16, 40],
});

/** Type the 4 corners as "latitude, longitude" (e.g. 18.52041, 73.85672), or tap them on the map. */
function CornerInputs({ corners, onChange }: { corners: [number, number][]; onChange: (c: [number, number][]) => void }) {
  const [text, setText] = useState<string[]>(() => [0, 1, 2, 3].map((i) => (corners[i] ? `${corners[i][0]}, ${corners[i][1]}` : "")));
  // Taps on the map fill these in.
  useEffect(() => {
    setText([0, 1, 2, 3].map((i) => (corners[i] ? `${corners[i][0]}, ${corners[i][1]}` : "")));
  }, [JSON.stringify(corners)]); // eslint-disable-line react-hooks/exhaustive-deps
  const parse = (v: string): [number, number] | null => {
    const m = /^\s*(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)\s*$/.exec(v);
    if (!m) return null;
    const lat = Number(m[1]), lng = Number(m[2]);
    return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? [lat, lng] : null;
  };
  return (
    <div className="f">
      <span className="fl">Corner coordinates (latitude, longitude)</span>
      <div className="grid2">
        {text.map((v, i) => {
          const bad = v.trim() !== "" && !parse(v);
          return (
            <input
              key={i}
              className={cx("in", bad && "err")}
              inputMode="decimal"
              placeholder={`Corner ${i + 1}: 18.52041, 73.85672`}
              aria-label={`Corner ${i + 1} latitude, longitude`}
              value={v}
              onChange={(e) => {
                const t = [...text];
                t[i] = e.target.value;
                setText(t);
                const pts = t.map(parse);
                if (pts.every(Boolean)) onChange(pts as [number, number][]);
              }}
            />
          );
        })}
      </div>
      <p className="hint">Paste from Google Maps (right-click a spot to copy its coordinates). Go round the office in order.</p>
    </div>
  );
}

function MapPicker({ loc, onMove }: { loc: Loc; onMove: (lat: number, lng: number) => void }) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const marker = useRef<L.Marker | null>(null);
  const circle = useRef<L.Circle | null>(null);
  const poly = useRef<L.Polygon | null>(null);
  const moveRef = useRef(onMove);
  moveRef.current = onMove;
  const lat = loc.lat ?? BLANK.lat!;
  const lng = loc.lng ?? BLANK.lng!;

  useEffect(() => {
    if (!el.current) return;
    const m = L.map(el.current, { zoomControl: true, attributionControl: true }).setView([lat, lng], 17);
    // Satellite view, so HR can see the building's real outline.
    L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}", { maxZoom: 19, attribution: "Imagery © Esri, Maxar, Earthstar Geographics" }).addTo(m);
    L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}", { maxZoom: 19 }).addTo(m);
    const mk = L.marker([lat, lng], { draggable: true, icon: pinIcon, keyboard: true, title: "Location pin" }).addTo(m);
    const c = L.circle([lat, lng], { radius: loc.radiusM, color: "#FFD84D", weight: 2, dashArray: "6 6", fillColor: "#83C2F8", fillOpacity: 0.2 }).addTo(m);
    mk.on("drag", () => c.setLatLng(mk.getLatLng()));
    mk.on("dragend", () => {
      const p = mk.getLatLng();
      moveRef.current(Number(p.lat.toFixed(6)), Number(p.lng.toFixed(6)));
    });
    m.on("click", (e: L.LeafletMouseEvent) => moveRef.current(Number(e.latlng.lat.toFixed(6)), Number(e.latlng.lng.toFixed(6))));
    map.current = m;
    marker.current = mk;
    circle.current = c;
    poly.current = L.polygon([], { color: "#FFD84D", weight: 3, fillColor: "#83C2F8", fillOpacity: 0.25 }).addTo(m);
    return () => {
      m.remove();
      map.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    marker.current?.setLatLng([lat, lng]);
    circle.current?.setLatLng([lat, lng]);
    circle.current?.setRadius(loc.corners != null ? 0 : loc.radiusM);
    circle.current?.setStyle({ opacity: loc.corners != null ? 0 : 1, fillOpacity: loc.corners != null ? 0 : 0.2 });
    poly.current?.setLatLngs(loc.corners ?? []);
    if (map.current && !map.current.getBounds().contains([lat, lng])) map.current.setView([lat, lng], map.current.getZoom());
  }, [lat, lng, loc.radiusM, loc.corners]);

  // A different location was picked from the list: recentre on it.
  useEffect(() => {
    map.current?.setView([lat, lng], 17);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loc.id]);

  return (
    <div className="map">
      <div ref={el} style={{ position: "absolute", inset: 0 }} aria-label="Map. Drag the pin to adjust." role="application" />
      <span className="chip" style={{ position: "absolute", left: 16, bottom: 16, zIndex: 500, background: "#fff", pointerEvents: "none" }}><Icon name="pin" size="s" />Drag the pin to adjust</span>
    </div>
  );
}
