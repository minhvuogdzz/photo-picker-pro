/**
 * Primary / fallback API server routing (pure logic, no React or Tauri imports).
 *
 * - "primary"  = apidhstudio.devhouse.vn (NestJS) — always preferred.
 * - "fallback" = the earlier Render deployment of the same NestJS backend
 *   (photo-picker-backend.onrender.com), sharing the same MongoDB Atlas database and
 *   JWT secret, so sessions stay valid in both directions.
 *
 * The user opts into the fallback from the maintenance screen only when the primary
 * server is confirmed unreachable; the app switches back to primary automatically as
 * soon as primary passes the two-stage health verification again.
 */

export type ApiServer = "primary" | "fallback";

/** Error code for endpoints that are intentionally unavailable on the backup server. */
export const FALLBACK_UNSUPPORTED_CODE = "FALLBACK_UNSUPPORTED";

export const ACTIVE_SERVER_STORAGE_KEY = "dh-active-api-server";
export const FALLBACK_URL_STORAGE_KEY = "dh-fallback-api-url";

/** Backup server used when nothing else is configured. */
export const DEFAULT_FALLBACK_API_URL = "https://photo-picker-backend.onrender.com";

/**
 * Hosts the remote status JSON may point the backup at. Kept to an exact list so the
 * status file can switch the backup on/off but never send customers' passwords to an
 * arbitrary host.
 */
export const ALLOWED_FALLBACK_HOSTS: readonly string[] = ["photo-picker-backend.onrender.com"];

/**
 * Render free instances sleep after ~15 minutes idle and need up to about a minute to
 * wake, so requests to the backup server get a longer timeout than the primary.
 */
export const FALLBACK_REQUEST_TIMEOUT_MS = 75_000;

/**
 * Validates a backup-server URL received from the remote status JSON.
 * Only HTTPS URLs on ALLOWED_FALLBACK_HOSTS are accepted; anything else is ignored.
 * Returns the bare origin (no path), or null when invalid / empty.
 */
export function sanitizeRemoteFallbackUrl(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
  if (!ALLOWED_FALLBACK_HOSTS.includes(url.hostname.toLowerCase())) return null;
  return url.origin;
}

/**
 * Applies the status JSON to the current backup URL:
 * - key absent            → keep the current value
 * - allowed backup URL    → use it
 * - empty / invalid value → backup server disabled (switch button hidden)
 */
export function nextFallbackUrl(current: string | null, statusJson: unknown): string | null {
  if (!statusJson || typeof statusJson !== "object" || !("fallbackApiUrl" in statusJson)) {
    return current;
  }
  return sanitizeRemoteFallbackUrl((statusJson as { fallbackApiUrl?: unknown }).fallbackApiUrl);
}

/**
 * Features deliberately kept off while on the backup server:
 * - new sign-ups (only existing customers may sign in during an outage)
 * - payments (the SePay webhook only reaches the main domain, so orders would never confirm)
 */
export function isBlockedOnFallback(endpoint: string): boolean {
  const path = endpoint.split("?")[0];
  return (
    path === "/auth/register" ||
    path === "/auth/verify-register" ||
    path === "/auth/check-username" ||
    path === "/payment" ||
    path.startsWith("/payment/")
  );
}

export function resolveApiBaseUrl(
  active: ApiServer,
  primaryUrl: string,
  fallbackUrl: string | null | undefined,
): string {
  return active === "fallback" && fallbackUrl ? fallbackUrl : primaryUrl;
}

/** Restores the persisted choice; anything unexpected falls back to "primary". */
export function parseStoredServer(raw: string | null | undefined): ApiServer {
  return raw === "fallback" ? "fallback" : "primary";
}

/**
 * Which server to use after a health-check round.
 * - Primary healthy (two-stage verified) → always go back to primary.
 * - On fallback and the fallback itself stopped answering → drop back to primary so
 *   the maintenance screen (with retry / switch button) is shown again.
 */
export function decideActiveServer(input: {
  readonly active: ApiServer;
  readonly primaryHealthy: boolean;
  readonly fallbackHealthy?: boolean;
}): ApiServer {
  if (input.primaryHealthy) return "primary";
  if (input.active === "fallback" && input.fallbackHealthy === false) return "primary";
  return input.active;
}

/** The full-screen maintenance overlay is hidden while the user works on the fallback. */
export function shouldShowMaintenanceScreen(input: {
  readonly state: string;
  readonly offlineBypass: boolean;
  readonly activeServer: ApiServer;
}): boolean {
  if (input.activeServer === "fallback" || input.offlineBypass) return false;
  return input.state === "MAINTENANCE_CONFIRMED" || input.state === "BACKEND_UNAVAILABLE";
}

/**
 * The "switch to backup server" button is offered only when the primary server is
 * down / unreachable — not during a planned maintenance announced via the status JSON.
 */
export function canOfferFallbackSwitch(input: {
  readonly state: string;
  readonly activeServer: ApiServer;
  readonly fallbackUrl: string | null | undefined;
}): boolean {
  return Boolean(input.fallbackUrl) && input.activeServer === "primary" && input.state === "BACKEND_UNAVAILABLE";
}

export function isFallbackUnsupportedError(body: unknown): boolean {
  if (!body || typeof body !== "object") return false;
  const record = body as { errorCode?: unknown; error?: unknown };
  return record.errorCode === FALLBACK_UNSUPPORTED_CODE || record.error === FALLBACK_UNSUPPORTED_CODE;
}
