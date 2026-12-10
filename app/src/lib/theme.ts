// Appearance (design: E09). Light, Dark or Match my phone (the default). Saved on this
// device only. The HR admin screens stay light: dark mode is designed for the phone app.
import { useEffect, useState } from "react";
import { Capacitor, SystemBars, SystemBarsStyle } from "@capacitor/core";

export type ThemePref = "light" | "dark" | "system";
const KEY = "vp_theme";
const listeners = new Set<() => void>();
let forceLight = false;
let navyHeader = false; // the login screen has a navy hero behind the status bar

const media = () => (typeof window !== "undefined" && window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null);

export function getThemePref(): ThemePref {
  try {
    const v = localStorage.getItem(KEY);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
}

export function resolvedTheme(pref = getThemePref()): "light" | "dark" {
  if (pref === "system") return media()?.matches ? "dark" : "light";
  return pref;
}

export function applyTheme() {
  const theme = forceLight ? "light" : resolvedTheme();
  const root = document.documentElement;
  root.setAttribute("data-theme", theme);
  root.style.colorScheme = theme;
  // Browser and status bar colour follows the header (soft light header, navy in dark mode).
  const bar = navyHeader ? "#050545" : theme === "dark" ? "#0c0c55" : "#EEF1FB";
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", bar);
  if (Capacitor.isNativePlatform()) {
    // LIGHT = dark icons on a light bar; DARK = light icons on a dark bar.
    SystemBars.setStyle({ style: navyHeader || theme === "dark" ? SystemBarsStyle.Dark : SystemBarsStyle.Light }).catch(() => {});
  }
  listeners.forEach((l) => l());
}

export function setThemePref(pref: ThemePref) {
  try {
    if (pref === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, pref);
  } catch {
    /* private mode: still applies for this visit */
  }
  applyTheme();
}

/** Call once at start-up: applies the saved choice and follows the phone if it changes. */
export function initTheme() {
  applyTheme();
  media()?.addEventListener?.("change", () => getThemePref() === "system" && applyTheme());
}

/** Screens that are designed light only (HR admin) hold the theme light while open. */
export function useForceLight() {
  useEffect(() => {
    forceLight = true;
    applyTheme();
    return () => {
      forceLight = false;
      applyTheme();
    };
  }, []);
}

export function useThemePref(): [ThemePref, (p: ThemePref) => void] {
  const [pref, setPref] = useState(getThemePref);
  useEffect(() => {
    const l = () => setPref(getThemePref());
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);
  return [pref, setThemePref];
}

/** The login screen's hero is navy in both themes, so the status bar goes light-on-navy while it shows. */
export function useNavyHeader() {
  useEffect(() => {
    navyHeader = true;
    applyTheme();
    return () => {
      navyHeader = false;
      applyTheme();
    };
  }, []);
}
