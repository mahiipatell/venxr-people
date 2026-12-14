// Live tracking while the app is open (8 AM to 8 PM): every 2 minutes, send the phone's
// position; the server checks out someone who has left the office area and checks them
// back in when they return. Silent on every failure: it must never break the app.
import { useEffect } from "react";
import { Capacitor, registerPlugin } from "@capacitor/core";
import type { BackgroundGeolocationPlugin } from "@capacitor-community/background-geolocation";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { useToast } from "./kit";
import { DEMO } from "../lib/demo";

const EVERY_MS = 30_000;
/** The last result, for the "Live location" line on Home. */
export type LiveStatus = { at: number; outsideM?: number; accuracy?: number; locationName?: string; why?: string; error?: string };
export let liveStatus: LiveStatus | null = null;
const publish = (s: LiveStatus) => { liveStatus = s; window.dispatchEvent(new Event("venxr-live")); };
const BackgroundGeolocation = registerPlugin<BackgroundGeolocationPlugin>("BackgroundGeolocation");
const istHour = () => Number(new Date(Date.now() + 330 * 60_000).toISOString().slice(11, 13));

export default function LiveTracker() {
  return DEMO ? null : <Tracker />;
}

function Tracker() {
  const qc = useQueryClient();
  const toast = useToast();
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    // Android app: a location service keeps running with the screen off or the app in the
    // background (a notification shows while it runs), 8 AM to 8 PM.
    let watcherId: string | null = null;
    let lastSent = 0;
    const onResult = (r: { action: string; locationName?: string }) => {
      if (r.action !== "none") {
        qc.invalidateQueries();
        toast({ text: ({
            paused: `Check-in paused: you're outside ${r.locationName ?? "the office"}. Time stops until you're back.`,
            resumed: `Check-in resumed at ${r.locationName ?? "the office"}.`,
            checked_in: `You're at ${r.locationName ?? "the office"}: checked in automatically.`,
            checked_out: `Your shift is over and you've left: checked out automatically.`,
          } as Record<string, string>)[r.action] ?? "Attendance updated.", tone: "info", wide: true });
      }
    };
    const start = async () => {
      if (watcherId || istHour() < 8 || istHour() >= 20) return;
      try {
        watcherId = await BackgroundGeolocation.addWatcher(
          {
            backgroundTitle: "Venxr People",
            backgroundMessage: "Tracking attendance at the office until 8 PM.",
            requestPermissions: true,
            stale: false,
            distanceFilter: 25,
          },
          (loc, err) => {
            if (err || !loc || Date.now() - lastSent < EVERY_MS) return;
            lastSent = Date.now();
            api<{ action: string; locationName?: string }>("/attendance/ping", { body: { lat: loc.latitude, lng: loc.longitude, accuracy: Math.round(loc.accuracy) } })
              .then((r: any) => { publish({ at: Date.now(), outsideM: r.outsideM, accuracy: r.accuracy, locationName: r.locationName, why: r.why }); onResult(r); })
              .catch(() => undefined);
          },
        );
      } catch {
        watcherId = null;
      }
    };
    const stopIfLate = () => {
      if (watcherId && (istHour() >= 20 || istHour() < 8)) {
        BackgroundGeolocation.removeWatcher({ id: watcherId }).catch(() => undefined);
        watcherId = null;
      } else start();
    };
    start();
    const id = setInterval(stopIfLate, EVERY_MS);
    return () => {
      clearInterval(id);
      if (watcherId) BackgroundGeolocation.removeWatcher({ id: watcherId }).catch(() => undefined);
    };
  }, [qc, toast]);

  useEffect(() => {
    if (Capacitor.isNativePlatform()) return; // the Android app uses the background watcher above
    let stopped = false;
    let busy = false;
    const tick = async () => {
      if (stopped || busy || document.visibilityState !== "visible" || !("geolocation" in navigator)) return;
      try {
        // Only when location is already allowed: never pop a permission prompt from here.
        const perm = await navigator.permissions?.query({ name: "geolocation" as PermissionName }).catch(() => null);
        if (perm && perm.state === "denied") { publish({ at: Date.now(), error: "Location is blocked for this app" }); return; }
        busy = true;
        const pos = await new Promise<GeolocationPosition>((ok, fail) =>
          navigator.geolocation.getCurrentPosition(ok, fail, { enableHighAccuracy: true, timeout: 20_000, maximumAge: 60_000 }),
        );
        const r = await api<{ action: string; locationName?: string; outsideM?: number; accuracy?: number; why?: string }>("/attendance/ping", {
          body: { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: Math.round(pos.coords.accuracy) },
        });
        publish({ at: Date.now(), outsideM: r.outsideM, accuracy: r.accuracy ?? Math.round(pos.coords.accuracy), locationName: r.locationName, why: r.why });
        if (r.action !== "none") {
          for (const k of ["today", "attendance-today", "history"]) qc.invalidateQueries({ queryKey: [k] });
          qc.invalidateQueries();
          toast({
            text: ({
            paused: `Check-in paused: you're outside ${r.locationName ?? "the office"}. Time stops until you're back.`,
            resumed: `Check-in resumed at ${r.locationName ?? "the office"}.`,
            checked_in: `You're at ${r.locationName ?? "the office"}: checked in automatically.`,
            checked_out: `Your shift is over and you've left: checked out automatically.`,
          } as Record<string, string>)[r.action] ?? "Attendance updated.",
            tone: "info",
            wide: true,
          });
        }
      } catch (e) {
        // No GPS, offline or server busy: try again next time.
        publish({ at: Date.now(), error: (e as { code?: number })?.code === 1 ? "Location is blocked for this app" : "Couldn't read location" });
      } finally {
        busy = false;
      }
    };
    const first = setTimeout(tick, 1500);
    const id = setInterval(tick, EVERY_MS);
    const onVisible = () => document.visibilityState === "visible" && tick();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      clearTimeout(first);
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [qc, toast]);
  return null;
}
