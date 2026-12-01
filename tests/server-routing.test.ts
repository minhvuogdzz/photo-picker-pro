import test from "node:test";
import assert from "node:assert";
import {
  ALLOWED_FALLBACK_HOSTS,
  canOfferFallbackSwitch,
  DEFAULT_FALLBACK_API_URL,
  decideActiveServer,
  isBlockedOnFallback,
  isFallbackUnsupportedError,
  nextFallbackUrl,
  parseStoredServer,
  resolveApiBaseUrl,
  sanitizeRemoteFallbackUrl,
  shouldShowMaintenanceScreen,
} from "../src/core/services/serverRouting.ts";

const PRIMARY = "https://apidhstudio.devhouse.vn";
const FALLBACK = "https://photo-picker-backend.onrender.com";

test("Routing 1: primary is used unless the user switched to fallback", () => {
  assert.strictEqual(resolveApiBaseUrl("primary", PRIMARY, FALLBACK), PRIMARY);
  assert.strictEqual(resolveApiBaseUrl("fallback", PRIMARY, FALLBACK), FALLBACK);
});

test("Routing 2: fallback selection without a configured fallback URL stays on primary", () => {
  assert.strictEqual(resolveApiBaseUrl("fallback", PRIMARY, ""), PRIMARY);
  assert.strictEqual(resolveApiBaseUrl("fallback", PRIMARY, null), PRIMARY);
});

test("Routing 3: persisted server value is parsed defensively", () => {
  assert.strictEqual(parseStoredServer("fallback"), "fallback");
  assert.strictEqual(parseStoredServer("primary"), "primary");
  assert.strictEqual(parseStoredServer(null), "primary");
  assert.strictEqual(parseStoredServer("garbage"), "primary");
});

test("Routing 4: a healthy primary always pulls the app back from fallback", () => {
  assert.strictEqual(decideActiveServer({ active: "fallback", primaryHealthy: true }), "primary");
  assert.strictEqual(decideActiveServer({ active: "primary", primaryHealthy: true }), "primary");
});

test("Routing 5: stays on fallback while primary is down and fallback answers", () => {
  assert.strictEqual(
    decideActiveServer({ active: "fallback", primaryHealthy: false, fallbackHealthy: true }),
    "fallback",
  );
});

test("Routing 6: drops back to primary (maintenance screen) when fallback also dies", () => {
  assert.strictEqual(
    decideActiveServer({ active: "fallback", primaryHealthy: false, fallbackHealthy: false }),
    "primary",
  );
});

test("Routing 7: never auto-switches to fallback on its own", () => {
  assert.strictEqual(
    decideActiveServer({ active: "primary", primaryHealthy: false, fallbackHealthy: true }),
    "primary",
  );
});

test("Routing 8: maintenance screen hidden on fallback or offline bypass", () => {
  assert.strictEqual(
    shouldShowMaintenanceScreen({ state: "BACKEND_UNAVAILABLE", offlineBypass: false, activeServer: "primary" }),
    true,
  );
  assert.strictEqual(
    shouldShowMaintenanceScreen({ state: "BACKEND_UNAVAILABLE", offlineBypass: false, activeServer: "fallback" }),
    false,
  );
  assert.strictEqual(
    shouldShowMaintenanceScreen({ state: "MAINTENANCE_CONFIRMED", offlineBypass: true, activeServer: "primary" }),
    false,
  );
  assert.strictEqual(
    shouldShowMaintenanceScreen({ state: "DEGRADED", offlineBypass: false, activeServer: "primary" }),
    false,
  );
});

test("Routing 9: switch button only when primary is unreachable (not planned maintenance)", () => {
  assert.strictEqual(
    canOfferFallbackSwitch({ state: "BACKEND_UNAVAILABLE", activeServer: "primary", fallbackUrl: FALLBACK }),
    true,
  );
  assert.strictEqual(
    canOfferFallbackSwitch({ state: "MAINTENANCE_CONFIRMED", activeServer: "primary", fallbackUrl: FALLBACK }),
    false,
  );
  assert.strictEqual(
    canOfferFallbackSwitch({ state: "BACKEND_UNAVAILABLE", activeServer: "fallback", fallbackUrl: FALLBACK }),
    false,
  );
  assert.strictEqual(
    canOfferFallbackSwitch({ state: "BACKEND_UNAVAILABLE", activeServer: "primary", fallbackUrl: "" }),
    false,
  );
});

test("Routing 10: recognises the fallback Worker's unsupported-endpoint error", () => {
  assert.strictEqual(
    isFallbackUnsupportedError({ statusCode: 501, errorCode: "FALLBACK_UNSUPPORTED", message: "x" }),
    true,
  );
  assert.strictEqual(isFallbackUnsupportedError({ statusCode: 500, message: "boom" }), false);
  assert.strictEqual(isFallbackUnsupportedError(null), false);
  assert.strictEqual(isFallbackUnsupportedError("FALLBACK_UNSUPPORTED"), false);
});

test("Routing 11: remote backup URL accepts only the allow-listed HTTPS host", () => {
  assert.strictEqual(sanitizeRemoteFallbackUrl(FALLBACK), FALLBACK);
  assert.strictEqual(sanitizeRemoteFallbackUrl(`${FALLBACK}/some/path?x=1`), FALLBACK);
  assert.strictEqual(sanitizeRemoteFallbackUrl("https://PHOTO-PICKER-BACKEND.onrender.com"), FALLBACK);
  assert.strictEqual(sanitizeRemoteFallbackUrl("http://photo-picker-backend.onrender.com"), null);
  assert.strictEqual(sanitizeRemoteFallbackUrl("https://someone-else.onrender.com"), null);
  assert.strictEqual(sanitizeRemoteFallbackUrl("https://photo-picker-backend.onrender.com.evil.com"), null);
  assert.strictEqual(sanitizeRemoteFallbackUrl("https://evil.example.com"), null);
  assert.strictEqual(sanitizeRemoteFallbackUrl("https://user:pw@photo-picker-backend.onrender.com"), null);
  assert.strictEqual(sanitizeRemoteFallbackUrl("https://photo-picker-backend.onrender.com:8443"), null);
  assert.strictEqual(sanitizeRemoteFallbackUrl("javascript:alert(1)"), null);
  assert.strictEqual(sanitizeRemoteFallbackUrl(""), null);
  assert.strictEqual(sanitizeRemoteFallbackUrl(42), null);
});

test("Routing 11b: built-in default backup is the allow-listed Render backend", () => {
  assert.strictEqual(DEFAULT_FALLBACK_API_URL, FALLBACK);
  assert.ok(ALLOWED_FALLBACK_HOSTS.includes(new URL(DEFAULT_FALLBACK_API_URL).hostname));
});

test("Routing 12: status JSON controls the backup URL only when the key is present", () => {
  assert.strictEqual(nextFallbackUrl(FALLBACK, { maintenance: false }), FALLBACK);
  assert.strictEqual(nextFallbackUrl(null, { maintenance: false, fallbackApiUrl: FALLBACK }), FALLBACK);
  assert.strictEqual(nextFallbackUrl(FALLBACK, { maintenance: false, fallbackApiUrl: "" }), null);
  assert.strictEqual(nextFallbackUrl(FALLBACK, { fallbackApiUrl: "https://evil.example.com" }), null);
  assert.strictEqual(nextFallbackUrl(FALLBACK, null), FALLBACK);
});

test("Routing 13: sign-up and payments are blocked on the backup server, sign-in is not", () => {
  for (const blocked of [
    "/auth/register",
    "/auth/verify-register",
    "/auth/check-username?username=abc",
    "/payment/create-order",
    "/payment/packages",
  ]) {
    assert.strictEqual(isBlockedOnFallback(blocked), true, blocked);
  }
  for (const allowed of [
    "/auth/login",
    "/auth/refresh",
    "/auth/logout",
    "/auth/forgot-password",
    "/auth/reset-password",
    "/subscription/validate",
    "/config/public",
    "/paymentsomething",
  ]) {
    assert.strictEqual(isBlockedOnFallback(allowed), false, allowed);
  }
});
