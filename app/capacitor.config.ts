import type { CapacitorConfig } from "@capacitor/cli";

// The same web app, packaged as a native Android app (the APK backup).
const config: CapacitorConfig = {
  appId: "com.venxr.people",
  appName: "Venxr People",
  webDir: "dist",
  android: { allowMixedContent: false },
};

export default config;
