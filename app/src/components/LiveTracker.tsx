// Live tracking while the app is open (8 AM to 8 PM): every 2 minutes, send the phone's
// position; the server checks out someone who has left the office area and checks them
// back in when they return. Silent on every failure: it must never break the app.
import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { useToast } from "./kit";

const EVERY_MS = 2 * 60_000;

export default function LiveTracker() {
  const qc = useQueryClient();
  const toast = useToast();
  useEffect(() => {
    let stopped = false;
    let busy = false;
    const tick = async () => {
      if (stopped || busy || document.visibilityState !== "visible" || !("geolocation" in navigator)) return;
      try {
        // Only when location is already allowed: never pop a permission prompt from here.
        const perm = await navigator.permissions?.query({ name: "geolocation" as PermissionName }).catch(() => null);
        if (perm && perm.state !== "granted") return;
        busy = true;
        const pos = await new Promise<GeolocationPosition>((ok, fail) =>
          navigator.geolocation.getCurrentPosition(ok, fail, { enableHighAccuracy: true, timeout: 20_000, maximumAge: 60_000 }),
        );
        const r = await api<{ action: string; locationName?: string }>("/attendance/ping", {
          body: { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: Math.round(pos.coords.accuracy) },
        });
        if (r.action === "checked_out" || r.action === "checked_in") {
          for (const k of ["today", "attendance-today", "history"]) qc.invalidateQueries({ queryKey: [k] });
          qc.invalidateQueries();
          toast({
            text: r.action === "checked_out" ? `You left ${r.locationName ?? "the office"}, so you're checked out.` : `Back at ${r.locationName ?? "the office"}: checked in again.`,
            tone: "info",
            wide: true,
          });
        }
      } catch {
        // No GPS, offline or server busy: try again next time.
      } finally {
        busy = false;
      }
    };
    const first = setTimeout(tick, 15_000);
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
