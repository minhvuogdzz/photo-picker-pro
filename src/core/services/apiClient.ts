/**
 * HTTP API client for Photo Picker Pro backend.
 *
 * Handles JWT Bearer injection, refresh token rotation, and error handling.
 * When no backend is configured (USE_MOCK = true), falls through to mock service.
 */

import { useAuthStore } from "@/core/stores/useAuthStore";
import { useAvailabilityStore } from "@/core/stores/useAvailabilityStore";
import { mergeSession, persistSession } from "./sessionPersistence";
import { trText } from "../lib/i18n.ts";
import {
  FALLBACK_REQUEST_TIMEOUT_MS,
  FALLBACK_UNSUPPORTED_CODE,
  isBlockedOnFallback,
  isFallbackUnsupportedError,
  resolveApiBaseUrl,
} from "./serverRouting.ts";

/** Set to true to use local mock API (no backend required) */
const USE_MOCK = false;

/** Primary backend (NestJS) — defaults to local backend in DEV or when configured */
export const PRIMARY_API_URL: string =
  import.meta.env.VITE_API_URL ||
  (import.meta.env.VITE_USE_LOCAL_BACKEND === "true"
    ? "http://localhost:3000"
    : "https://apidhstudio.devhouse.vn");

/**
 * Base URL for the server currently in use: the primary, or the Render backup the user
 * switched to. The backup shares the primary's MongoDB Atlas database and JWT secret,
 * so tokens work on both.
 */
export function getApiBaseUrl(): string {
  const { activeServer, fallbackUrl } = useAvailabilityStore.getState();
  return resolveApiBaseUrl(activeServer, PRIMARY_API_URL, fallbackUrl);
}

interface ApiResponse<T> {
  readonly data: T;
  readonly success: boolean;
  readonly message?: string;
}

interface ApiError {
  readonly message: string;
  readonly statusCode: number;
}

/** Creates headers with JWT Bearer token */
function createHeaders(accessToken?: string): HeadersInit {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (accessToken) {
    headers["Authorization"] = `Bearer ${accessToken}`;
  }
  return headers;
}

export class ApiErrorResponse extends Error {
  readonly statusCode: number;
  readonly errorCode?: string;

  constructor(message: string, statusCode: number, errorCode?: string) {
    super(message);
    this.name = "ApiErrorResponse";
    this.statusCode = statusCode;
    this.errorCode = errorCode;
  }
}

let isRefreshing = false;
let refreshPromise: Promise<string | null> | null = null;

async function refreshAccessToken(): Promise<string | null> {
  const currentSession = useAuthStore.getState().session;
  if (!currentSession?.refreshToken) {
    return null;
  }

  if (isRefreshing && refreshPromise) {
    return refreshPromise;
  }

  isRefreshing = true;
  refreshPromise = (async () => {
    try {
      const res = await fetch(`${getApiBaseUrl()}/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken: currentSession.refreshToken }),
      });

      if (!res.ok) {
        return null;
      }

      const json = await res.json();
      if (!json.success || !json.data?.accessToken) {
        return null;
      }

      // The store may have changed while the request was in flight; merge into the latest copy
      const latest = useAuthStore.getState().session;
      const base = latest?.userId === currentSession.userId ? latest : currentSession;
      const updatedSession = mergeSession(base, json.data);

      useAuthStore.getState().setSession(updatedSession);
      await persistSession(updatedSession);

      return json.data.accessToken as string;
    } catch {
      return null;
    } finally {
      isRefreshing = false;
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

/**
 * Makes an authenticated API request.
 * Automatically injects the access token and handles 401/403/409 errors with silent token refresh.
 */
let availabilityReporter: ((statusCode?: number) => void) | null = null;
export function setAvailabilityReporter(fn: (statusCode?: number) => void) {
  availabilityReporter = fn;
}

export async function apiRequest<T>(
  endpoint: string,
  options: {
    readonly method?: string;
    readonly body?: unknown;
    readonly accessToken?: string;
  } = {}
): Promise<T> {
  if (USE_MOCK) {
    throw new Error("MOCK_MODE");
  }

  const { method = "GET", body, accessToken } = options;
  const baseUrl = getApiBaseUrl();
  const url = `${baseUrl}${endpoint}`;
  const onBackup = baseUrl !== PRIMARY_API_URL;

  if (onBackup && isBlockedOnFallback(endpoint)) {
    throw new ApiErrorResponse(fallbackUnavailableMessage(), 503, FALLBACK_UNSUPPORTED_CODE);
  }

  const timeoutMs = onBackup ? FALLBACK_REQUEST_TIMEOUT_MS : 15000;
  const timeoutSeconds = Math.round(timeoutMs / 1000);
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  let response: Response;
  try {
    response = await fetch(url, {
      method,
      headers: createHeaders(accessToken),
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
  } catch (netErr: any) {
    if (netErr.name === "AbortError") {
      throw new Error(trText(`Kết nối tới máy chủ quá thời gian (${timeoutSeconds}s). Vui lòng thử lại!`, `Server request timed out (${timeoutSeconds}s). Please try again!`));
    }
    // Network failure (server unreachable, DNS error, Vercel pause)
    availabilityReporter?.(0);
    throw netErr;
  } finally {
    clearTimeout(timeoutId);
  }

  if (!response.ok) {
    const rawError = await response.json().catch(() => null);
    const message = rawError?.message || `HTTP ${response.status}: ${response.statusText}`;
    const statusCode = rawError?.statusCode || response.status;
    const errorCode = rawError?.errorCode || rawError?.error;

    // A feature intentionally disabled on the backup server is a known limitation,
    // not an outage — don't trip the availability circuit breaker.
    if (isFallbackUnsupportedError(rawError)) {
      throw new ApiErrorResponse(fallbackUnavailableMessage(), response.status, errorCode);
    }

    // Report server errors (500, 502, 503, 504, 429) to availability circuit breaker
    if (response.status >= 500 || response.status === 429) {
      availabilityReporter?.(response.status);
    }

    if (response.status === 401 && endpoint !== "/auth/login" && endpoint !== "/auth/refresh") {
      const newToken = await refreshAccessToken();
      if (newToken) {
        // Automatically retry original request with newly refreshed access token
        return apiRequest<T>(endpoint, {
          ...options,
          accessToken: newToken,
        });
      }
      throw new ApiErrorResponse("SESSION_EXPIRED", 401);
    }
    if (response.status === 403 && endpoint !== "/auth/login") {
      throw new ApiErrorResponse("SUBSCRIPTION_INVALID", 403);
    }

    throw new ApiErrorResponse(
      Array.isArray(message) ? message.join(", ") : message,
      statusCode,
      errorCode
    );
  }

  const result: ApiResponse<T> = await response.json();
  
  if (result && typeof result === 'object' && 'success' in result) {
    if (!result.success) {
      throw new ApiErrorResponse(
        result.message || trText(`HTTP ${response.status}: Lỗi không xác định`, `HTTP ${response.status}: Unknown error`),
        response.status
      );
    }
    return result.data as T;
  }
  
  // Fallback for endpoints that don't return ApiResponse wrapper (if any)
  return result as unknown as T;
}

function fallbackUnavailableMessage(): string {
  return trText(
    "Tính năng này tạm thời không khả dụng khi đang dùng máy chủ dự phòng. Vui lòng thử lại khi máy chủ chính hoạt động trở lại.",
    "This feature is temporarily unavailable while using the backup server. Please try again once the main server is back."
  );
}

/** Checks if the device is currently online */
export function isOnline(): boolean {
  return typeof navigator !== "undefined" ? navigator.onLine : true;
}

export { USE_MOCK };
