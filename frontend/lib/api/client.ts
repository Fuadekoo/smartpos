import { useAuthStore } from "@/stores/auth-store";
import { useConnectivityStore } from "@/stores/connectivity-store";
import type { ErrorEnvelope, Paginated, Profile, SuccessEnvelope, TokenResponse } from "./types";

/**
 * API location. Defaults to `/api/v1` on this origin (nginx proxies it in
 * production, `next dev` rewrites it in development). Set NEXT_PUBLIC_API_URL
 * at build time when the API lives on another domain.
 */
export const API_BASE = trimTrailingSlash(process.env.NEXT_PUBLIC_API_URL || "/api/v1");

function trimTrailingSlash(url: string): string {
  return url.endsWith("/") ? url.slice(0, -1) : url;
}

// `include` sends the refresh cookie to a separate API domain too; on the same
// origin it behaves like `same-origin`.
const CREDENTIALS: RequestCredentials = "include";

/** An error returned by the API (or a network failure, with status 0). */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  readonly requestId?: string;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: unknown,
    requestId?: string,
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
  }

  /** Field errors from a 422 validation response, keyed by field path. */
  get fieldErrors(): Record<string, string> {
    const out: Record<string, string> = {};
    const issues = (this.details as { issues?: unknown } | undefined)?.issues ?? this.details;
    if (Array.isArray(issues)) {
      for (const issue of issues as Array<{ path?: unknown; message?: unknown }>) {
        const path = Array.isArray(issue.path)
          ? issue.path.join(".")
          : typeof issue.path === "string"
            ? issue.path
            : "";
        if (path && typeof issue.message === "string" && !(path in out)) {
          out[path] = issue.message;
        }
      }
    }
    return out;
  }
}

type QueryValue = string | number | boolean | null | undefined;
export type QueryParams = Record<string, QueryValue | QueryValue[]>;

export interface RequestOptions {
  query?: QueryParams;
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  /** Sent as the `Idempotency-Key` header so retries never repeat the action. */
  idempotencyKey?: string;
  /** Send `body` as-is with this content type (e.g. "text/csv") instead of JSON. */
  contentType?: string;
  /** Internal: skip the automatic refresh-and-retry on 401. */
  skipAuthRetry?: boolean;
}

export function buildUrl(path: string, query?: QueryParams): string {
  const url = `${API_BASE}${path.startsWith("/") ? path : `/${path}`}`;
  if (!query) return url;
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    const values = Array.isArray(value) ? value : [value];
    for (const v of values) {
      if (v === undefined || v === null || v === "") continue;
      params.append(key, String(v));
    }
  }
  const qs = params.toString();
  return qs ? `${url}?${qs}` : url;
}

async function parseBody(res: Response): Promise<unknown> {
  if (res.status === 204) return null;
  const type = res.headers.get("content-type") ?? "";
  if (type.includes("application/json")) {
    try {
      return await res.json();
    } catch {
      return null;
    }
  }
  return res.text();
}

function toApiError(res: Response, body: unknown): ApiError {
  const err = (body as ErrorEnvelope | null)?.error;
  if (err && typeof err.code === "string") {
    return new ApiError(res.status, err.code, err.message, err.details, err.requestId);
  }
  const fallback =
    res.status === 502 || res.status === 503 || res.status === 504
      ? "The server is unavailable. Please try again shortly."
      : `Request failed (${res.status})`;
  return new ApiError(res.status, `HTTP_${res.status}`, fallback);
}

// ---------------------------------------------------------------------------
// Token refresh: one request in flight at a time, shared by every caller.
// Refresh tokens are single-use, so two parallel refreshes would revoke the session.
// ---------------------------------------------------------------------------
let refreshPromise: Promise<string | null> | null = null;
/** Profile returned by the last refresh (saves a /auth/me round trip on page load). */
let refreshedProfile: Profile | null = null;

/** Takes the profile that came with the last token refresh, if any (one use). */
export function takeRefreshedProfile(): Profile | null {
  const profile = refreshedProfile;
  refreshedProfile = null;
  return profile;
}

/** True when the last refresh failed because the server couldn't be reached (not a rejected session). */
let refreshFailedOffline = false;
export function lastRefreshFailedOffline(): boolean {
  return refreshFailedOffline;
}

export function refreshAccessToken(): Promise<string | null> {
  refreshPromise ??= (async () => {
    refreshFailedOffline = false;
    try {
      let res: Response;
      try {
        res = await fetch(buildUrl("/auth/refresh"), {
          method: "POST",
          credentials: CREDENTIALS,
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: "{}",
        });
      } catch {
        refreshFailedOffline = true;
        useConnectivityStore.getState().markOffline();
        return null;
      }
      if (serverUnreachable(res)) {
        refreshFailedOffline = true;
        useConnectivityStore.getState().markOffline();
        return null;
      }
      useConnectivityStore.getState().markOnline();
      if (!res.ok) return null;
      const body = (await parseBody(res)) as SuccessEnvelope<TokenResponse & { user?: Profile }>;
      const token = body?.data?.accessToken ?? null;
      refreshedProfile = body?.data?.user ?? null;
      if (token) useAuthStore.getState().setAccessToken(token);
      return token;
    } catch {
      return null;
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

async function send(method: string, path: string, options: RequestOptions): Promise<Response> {
  const headers: Record<string, string> = { Accept: "application/json", ...options.headers };
  const token = useAuthStore.getState().accessToken;
  if (token) headers.Authorization = `Bearer ${token}`;
  if (options.idempotencyKey) headers["Idempotency-Key"] = options.idempotencyKey;

  let body: BodyInit | undefined;
  if (options.body instanceof FormData) {
    body = options.body;
  } else if (
    options.contentType &&
    (typeof options.body === "string" || options.body instanceof Blob)
  ) {
    headers["Content-Type"] = options.contentType;
    body = options.body;
  } else if (options.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(options.body);
  }

  let res: Response;
  try {
    res = await fetch(buildUrl(path, options.query), {
      method,
      headers,
      body,
      credentials: CREDENTIALS,
      signal: options.signal,
    });
  } catch (error) {
    if ((error as Error)?.name === "AbortError") throw error;
    useConnectivityStore.getState().markOffline();
    throw new ApiError(0, "NETWORK_ERROR", "Can't reach the server. Check your connection.");
  }
  if (serverUnreachable(res)) useConnectivityStore.getState().markOffline();
  else useConnectivityStore.getState().markOnline();
  return res;
}

/**
 * A response that came from a proxy, not the API: nginx 502/503/504 while the
 * API is down, or the dev server's HTML error page when it can't reach it.
 */
export function serverUnreachable(res: Response): boolean {
  if (res.status === 502 || res.status === 503 || res.status === 504) return true;
  const json = (res.headers.get("content-type") ?? "").includes("application/json");
  return res.status >= 500 && !json;
}

/** Sends a request and returns the full success envelope (data plus meta). */
export async function request<T>(
  method: string,
  path: string,
  options: RequestOptions = {},
): Promise<SuccessEnvelope<T>> {
  const sentToken = useAuthStore.getState().accessToken;
  let res = await send(method, path, options);

  const offlineSession = !sentToken && useAuthStore.getState().status === "authenticated";
  if (res.status === 401 && !options.skipAuthRetry && (sentToken || offlineSession)) {
    // Another request may already have refreshed while this one was in flight.
    const current = useAuthStore.getState().accessToken;
    const fresh = current && current !== sentToken ? current : await refreshAccessToken();
    if (fresh) {
      res = await send(method, path, options);
    } else if (!refreshFailedOffline) {
      useAuthStore.getState().clearSession("expired");
    }
  }

  const body = await parseBody(res);
  if (!res.ok) {
    const error = toApiError(res, body);
    // Session revoked server-side (password change, deactivation, logout everywhere).
    if (res.status === 401 && !options.skipAuthRetry && useAuthStore.getState().accessToken) {
      useAuthStore.getState().clearSession("expired");
    }
    throw error;
  }
  // 204 No Content (deletes) and other bodiless successes.
  if (body === null || typeof body !== "object") {
    return { success: true, message: "", data: null as T };
  }
  return body as SuccessEnvelope<T>;
}

async function data<T>(method: string, path: string, options?: RequestOptions): Promise<T> {
  return (await request<T>(method, path, options)).data;
}

export const api = {
  get: <T>(path: string, query?: QueryParams, options?: Omit<RequestOptions, "query">) =>
    data<T>("GET", path, { ...options, query }),
  post: <T>(path: string, body?: unknown, options?: RequestOptions) =>
    data<T>("POST", path, { ...options, body }),
  put: <T>(path: string, body?: unknown, options?: RequestOptions) =>
    data<T>("PUT", path, { ...options, body }),
  patch: <T>(path: string, body?: unknown, options?: RequestOptions) =>
    data<T>("PATCH", path, { ...options, body }),
  delete: <T>(path: string, options?: RequestOptions) => data<T>("DELETE", path, options),

  /** GET a paginated list: returns items plus pagination metadata. */
  async list<T>(path: string, query?: QueryParams, options?: Omit<RequestOptions, "query">) {
    const res = await request<T[]>("GET", path, { ...options, query });
    const pagination = res.meta?.pagination ?? {
      page: 1,
      limit: res.data.length,
      total: res.data.length,
      totalPages: 1,
      hasNextPage: false,
      hasPrevPage: false,
    };
    return { items: res.data, pagination } satisfies Paginated<T>;
  },

  /** Downloads a file (CSV exports, receipts) with authentication. */
  async download(path: string, query?: QueryParams, fallbackName = "download"): Promise<void> {
    let res = await send("GET", path, { query });
    if (res.status === 401 && (await refreshAccessToken()))
      res = await send("GET", path, { query });
    if (!res.ok) throw toApiError(res, await parseBody(res));
    const blob = await res.blob();
    const disposition = res.headers.get("content-disposition") ?? "";
    const name = /filename="?([^";]+)"?/i.exec(disposition)?.[1] ?? fallbackName;
    const href = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = href;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  },
};

/** A new idempotency key, for one logical action (keep it across retries of that action). */
export function newIdempotencyKey(): string {
  return crypto.randomUUID();
}

/** Human-readable message for any thrown value. */
export function errorMessage(error: unknown, fallback = "Something went wrong"): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}
