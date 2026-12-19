import { isTokenExpired, useAuthStore } from "@/store/auth.store";
import { ApiError, type ApiErrorDetails } from "./api-error";
import { updateSocketToken } from "./websocket";

export { ApiError, type ApiErrorDetails };

const BASE = "/api";

const NO_REFRESH_AUTH_PATHS = new Set([
  "/auth/login",
  "/auth/refresh",
  "/auth/logout",
]);

const CREDENTIAL_VERIFICATION_PATHS = new Set([
  "/auth/mfa/disable",
  "/auth/change-password",
]);

async function parseErrorResponse(res: Response): Promise<{
  message: string;
  code?: string;
  details?: ApiErrorDetails;
}> {
  const contentType = res.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    const payload = await res.json().catch(() => null);
    if (payload && typeof payload === "object") {
      const body = payload as Record<string, unknown>;
      const rawMessage = body.message;
      const message = Array.isArray(rawMessage)
        ? rawMessage.join(", ")
        : typeof rawMessage === "string"
          ? rawMessage
          : res.statusText || "API error";
      return {
        message,
        code: typeof body.code === "string" ? body.code : undefined,
        details:
          body.details !== undefined
            ? (body.details as ApiErrorDetails)
            : (payload as ApiErrorDetails),
      };
    }
  }

  const text = await res.text().catch(() => "");
  return {
    message: text.trim() || res.statusText || "API error",
    details: text.trim() || null,
  };
}

// Mutex: ensures only one token refresh is in-flight at a time.
// Concurrent 401s await the same promise instead of each triggering their own
// refresh (which would invalidate the rotation chain).
let _refreshPromise: Promise<string | null> | null = null;

async function refreshTokens(): Promise<string | null> {
  if (_refreshPromise) return _refreshPromise;

  _refreshPromise = (async () => {
    const { setAccessToken, setUser, logout } = useAuthStore.getState();
    try {
      const res = await fetch(`${BASE}/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
      });
      if (!res.ok) {
        logout();
        return null;
      }
      const data = await res.json();
      setAccessToken(data.accessToken);
      if (data.user) setUser(data.user);
      updateSocketToken(data.accessToken as string);
      return data.accessToken as string;
    } catch {
      logout();
      return null;
    } finally {
      _refreshPromise = null;
    }
  })();

  return _refreshPromise;
}

export async function getValidAccessToken(): Promise<string | null> {
  let { accessToken } = useAuthStore.getState();
  if (accessToken !== null && isTokenExpired(accessToken)) {
    accessToken = await refreshTokens();
  }
  return accessToken;
}

async function executeAuthorizedFetch(
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  let { accessToken } = useAuthStore.getState();

  const basePath = path.split("?")[0];

  if (
    !NO_REFRESH_AUTH_PATHS.has(basePath) &&
    accessToken !== null &&
    isTokenExpired(accessToken)
  ) {
    const newToken = await refreshTokens();
    if (!newToken) {
      throw new ApiError({
        message: "Unauthorized",
        status: 401,
        statusText: "Unauthorized",
        code: "AUTH_REFRESH_FAILED",
      });
    }
    accessToken = newToken;
  }

  const doFetch = (token: string | null) =>
    fetch(`${BASE}${path}`, {
      ...init,
      credentials: "include",
      headers: {
        ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(init.headers ?? {}),
      },
    });

  let res = await doFetch(accessToken);

  if (res.status === 401 && !NO_REFRESH_AUTH_PATHS.has(basePath)) {
    if (CREDENTIAL_VERIFICATION_PATHS.has(basePath)) {
      const err = await parseErrorResponse(res);
      const isGenericJwtRejection = err.message === "Unauthorized" && !err.code;
      if (!isGenericJwtRejection) {
        throw new ApiError({
          message: err.message,
          status: res.status,
          statusText: res.statusText,
          code: err.code,
          details: err.details,
        });
      }
    }

    const newToken = await refreshTokens();
    if (!newToken) {
      throw new ApiError({
        message: "Unauthorized",
        status: 401,
        statusText: "Unauthorized",
        code: "AUTH_REFRESH_FAILED",
      });
    }
    res = await doFetch(newToken);
  }

  if (!res.ok) {
    const err = await parseErrorResponse(res);
    throw new ApiError({
      message: err.message,
      status: res.status,
      statusText: res.statusText,
      code: err.code,
      details: err.details,
    });
  }

  return res;
}

export async function apiFetch<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const res = await executeAuthorizedFetch(path, init);
  if (res.status === 204) return undefined as T;
  const body = await res.text();
  if (body.trim() === "") return null as T;
  return JSON.parse(body) as T;
}

export async function apiFetchBlob(
  path: string,
  init: RequestInit = {},
): Promise<Blob> {
  const res = await executeAuthorizedFetch(path, init);
  return res.blob();
}

// Convenience helpers
export const api = {
  get: <T>(path: string) => apiFetch<T>(path),
  post: <T>(path: string, body: unknown) =>
    apiFetch<T>(path, { method: "POST", body: JSON.stringify(body) }),
  put: <T>(path: string, body: unknown) =>
    apiFetch<T>(path, { method: "PUT", body: JSON.stringify(body) }),
  delete: <T>(path: string, body?: unknown) =>
    apiFetch<T>(path, {
      method: "DELETE",
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    }),
  patch: <T>(path: string, body: unknown) =>
    apiFetch<T>(path, { method: "PATCH", body: JSON.stringify(body) }),
};
