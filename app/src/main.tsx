import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { initSentry } from "./lib/sentry";
import { initTheme } from "./lib/theme";
import { registerSW } from "virtual:pwa-register";
import "@fontsource/poppins/400.css";
import "@fontsource/poppins/500.css";
import "@fontsource/poppins/700.css";
import "@fontsource/plus-jakarta-sans/500.css";
import "@fontsource/plus-jakarta-sans/700.css";
import "./styles/design.css";
import App from "./App";
import { AuthProvider } from "./lib/auth";
import { ToastProvider } from "./components/kit";
import { ErrorBoundary } from "./components/ErrorBoundary";

initSentry();
initTheme();

// Shown inside a phone frame on another page (the portfolio): scroll without a scrollbar, as a phone does.
if (window.self !== window.top) document.documentElement.classList.add("framed");

// Cached data shows instantly; it refreshes in the background when stale.
const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 20_000, refetchOnWindowFocus: true, retry: 1 },
    mutations: { retry: 0 },
  },
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>
          <AuthProvider>
            <ToastProvider>
              <App />
            </ToastProvider>
          </AuthProvider>
        </BrowserRouter>
      </QueryClientProvider>
    </ErrorBoundary>
  </StrictMode>,
);

// Pick up new versions without a manual refresh: check every minute and when the app comes
// back on screen; when a new version is ready the page reloads itself (autoUpdate).
const updateSW = registerSW({
  immediate: true,
  onRegisteredSW(_url, reg) {
    if (!reg) return;
    const check = () => { reg.update().catch(() => undefined); };
    setInterval(check, 60_000);
    document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && check());
  },
});
void updateSW;
