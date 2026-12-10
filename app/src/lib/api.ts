// Talks to the API. The short-lived access token is kept in memory only; the refresh
// token is kept on the device so people stay logged in for 30 days. A 401 triggers
// one silent refresh, then the request is retried once.

export const API_URL = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, "") ?? "http://localhost:4000";
const RT_KEY = "vp_rt";

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: any,
  ) {
    super(message);
  }
}

let accessToken: string | null = null;
let refreshing: Promise<boolean> | null = null;
let onSignedOut: () => void = () => {};

export function setSignedOutHandler(fn: () => void) {
  onSignedOut = fn;
}

export function hasStoredSession(): boolean {
  return Boolean(readRefresh());
}

function readRefresh(): string | null {
  try {
    return localStorage.getItem(RT_KEY);
  } catch {
    return null;
  }
}

function writeRefresh(token: string | null) {
  try {
    if (token) localStorage.setItem(RT_KEY, token);
    else localStorage.removeItem(RT_KEY);
  } catch {
    /* private mode: stay logged in for this session only */
  }
}

export function setSession(s: { accessToken: string; refreshToken: string } | null) {
  accessToken = s?.accessToken ?? null;
  writeRefresh(s?.refreshToken ?? null);
}

/** Exchange the stored refresh token for a new pair. Concurrent callers share one attempt. */
export function refreshSession(): Promise<boolean> {
  if (!refreshing) {
    refreshing = (async () => {
      const rt = readRefresh();
      if (!rt) return false;
      try {
        const res = await fetch(`${API_URL}/auth/refresh`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ refreshToken: rt }),
        });
        if (res.status === 401) {
          setSession(null);
          return false;
        }
        if (!res.ok) return false; // server or network trouble: keep the token, try later
        setSession(await res.json());
        return true;
      } catch {
        return false;
      } finally {
        setTimeout(() => (refreshing = null), 0);
      }
    })();
  }
  return refreshing;
}

async function parseError(res: Response): Promise<ApiError> {
  try {
    const body = await res.json();
    return new ApiError(res.status, body.code ?? "ERROR", body.message ?? "Something went wrong. Try again.", body.details);
  } catch {
    return new ApiError(res.status, "ERROR", res.status >= 500 ? "The server is having trouble. Try again in a moment." : "Something went wrong. Try again.");
  }
}

export async function api<T = any>(
  path: string,
  options: { method?: string; body?: unknown; form?: FormData; raw?: boolean; idempotencyKey?: string } = {},
): Promise<T> {
  const send = () => {
    const headers: Record<string, string> = {};
    if (options.idempotencyKey) headers["Idempotency-Key"] = options.idempotencyKey;
    if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
    if (options.body !== undefined) headers["Content-Type"] = "application/json";
    return fetch(`${API_URL}${path}`, {
      method: options.method ?? (options.body !== undefined || options.form ? "POST" : "GET"),
      headers,
      body: options.form ?? (options.body !== undefined ? JSON.stringify(options.body) : undefined),
      // Small JSON writes (approve, check-out, …) still reach the server if the app is closed mid-request.
      keepalive: options.body !== undefined && !options.form ? true : undefined,
    });
  };

  let res: Response;
  try {
    if (!accessToken && readRefresh() && !path.startsWith("/auth/")) await refreshSession();
    res = await send();
    if (res.status === 401 && !path.startsWith("/auth/")) {
      if (await refreshSession()) res = await send();
      else if (!readRefresh()) onSignedOut();
    }
  } catch {
    throw new ApiError(0, "OFFLINE", "No connection. Try again.");
  }
  if (!res.ok) {
    const err = await parseError(res);
    if (res.status === 401 && !path.startsWith("/auth/")) onSignedOut();
    throw err;
  }
  if (options.raw) return res as unknown as T;
  return res.status === 204 ? (undefined as T) : res.json();
}

/** Full URL for a signed file link like /files/<id>?t=… */
export const fileUrl = (path: string | null | undefined) => (path ? `${API_URL}${path}` : null);

/** Downloads a CSV the API streams, with the login header attached. */
export async function downloadCsv(path: string, filename: string) {
  const res = await api<Response>(path, { raw: true });
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** A random key for one user action, so retries of it are recognised by the server. */
export function newRequestKey(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  }
}

/**
 * POST once per tap: the same Idempotency-Key is reused when the connection drops,
 * so a check-in that reached the server is never made twice. Gives up after 3 tries.
 */
export async function postOnce<T = any>(path: string, body: unknown): Promise<T> {
  const key = newRequestKey();
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await api<T>(path, { body, idempotencyKey: key });
    } catch (e) {
      lastError = e;
      if (!(e instanceof ApiError && (e.status === 0 || e.status >= 502))) throw e;
      await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
    }
  }
  throw lastError;
}
