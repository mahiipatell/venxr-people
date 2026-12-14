import { DEMO, DEMO_SPOT } from "./demo";
// Reads the phone's position once, only when someone taps Check in or Check out.
// On the Android app it uses the native GPS plugin; in the browser, the web API.
import { Capacitor } from "@capacitor/core";

export interface Fix {
  lat: number;
  lng: number;
  accuracy: number;
}

export class GeoError extends Error {
  constructor(
    public kind: "denied" | "unavailable" | "timeout",
    message: string,
  ) {
    super(message);
  }
}

export async function getPosition(): Promise<Fix> {
  // The public demo: visitors aren't at the fictional office, so pretend they're inside it.
  if (DEMO) return { ...DEMO_SPOT } as Fix;
  if (Capacitor.isNativePlatform()) {
    // The native plugin is loaded only inside the Android app, keeping the web app small.
    const { Geolocation } = await import("@capacitor/geolocation");
    try {
      const perm = await Geolocation.checkPermissions();
      if (perm.location !== "granted") {
        const req = await Geolocation.requestPermissions();
        if (req.location !== "granted") throw new GeoError("denied", "Location is turned off for Venxr People.");
      }
      const p = await Geolocation.getCurrentPosition({ enableHighAccuracy: true, timeout: 20_000, maximumAge: 0 });
      return { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy };
    } catch (e) {
      if (e instanceof GeoError) throw e;
      throw new GeoError("unavailable", "We couldn't get your location. Step near a window and try again.");
    }
  }

  if (!("geolocation" in navigator)) {
    throw new GeoError("unavailable", "This browser can't share location. Open the app in Chrome or Safari.");
  }
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
      (err) => {
        if (err.code === err.PERMISSION_DENIED) reject(new GeoError("denied", "Location is turned off for Venxr People."));
        else if (err.code === err.TIMEOUT) reject(new GeoError("timeout", "Getting your location took too long. Step near a window and try again."));
        else reject(new GeoError("unavailable", "We couldn't get your location. Step near a window and try again."));
      },
      { enableHighAccuracy: true, timeout: 20_000, maximumAge: 0 },
    );
  });
}

/** Steps to turn location back on, by platform. */
export function locationHelp(): string[] {
  const ua = navigator.userAgent;
  if (Capacitor.isNativePlatform()) return ["Open Settings → Apps → Venxr People → Permissions.", "Set Location to “Allow only while using the app”."];
  if (/iPhone|iPad/.test(ua)) {
    return [
      "Open Settings → Privacy & Security → Location Services and make sure it's on.",
      "Scroll to Safari Websites (or Venxr People) and choose “While Using the App”.",
      "Come back and tap Check in again.",
    ];
  }
  return [
    "Tap the lock icon next to the address bar (or open Chrome Settings → Site settings → Location).",
    "Set Location to “Allow” for Venxr People.",
    "Make sure location is on in your phone's quick settings, then try again.",
  ];
}
