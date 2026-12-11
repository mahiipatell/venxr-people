import type { CapacitorConfig } from "@capacitor/cli";

// The same web app, packaged as native Android and iOS apps (hybrid).
const config: CapacitorConfig = {
  appId: "com.venxr.people",
  appName: "Venxr People",
  webDir: "dist",
  android: { allowMixedContent: false },
  // Load the live web app, so every deploy reaches the installed app without a new APK.
  // (Native features — location, background tracking, camera — still work through Capacitor.)
  server: { url: "https://venxr-people.vercel.app", cleartext: false, allowNavigation: ["venxr-people.vercel.app", "venxr-people-api.onrender.com"] },
};

export default config;
