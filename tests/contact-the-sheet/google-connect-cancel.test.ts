import { test } from "node:test";
import assert from "node:assert/strict";
import { googleCredentialManager } from "../../src/modules/contact-the-sheet/services/googleCredentialBridge.ts";
import { useContactSheetStore } from "../../src/modules/contact-the-sheet/stores/useContactSheetStore.ts";

/** Fake native side: the browser never calls back until a test says so. */
function installFakeTauri() {
  const calls: string[] = [];
  const waiting: Array<(reason: string) => void> = [];
  let port = 53682;
  (globalThis as any).window = {
    __TAURI_INTERNALS__: {
      invoke: (cmd: string) => {
        calls.push(cmd);
        if (cmd === "start_google_oauth_loopback") {
          port++;
          return Promise.resolve({
            port,
            redirect_uri: `http://127.0.0.1:${port}`,
            code_verifier: "verifier",
            code_challenge: "challenge",
            state: "state",
          });
        }
        if (cmd === "wait_for_google_oauth_code") {
          return new Promise((_, reject) => waiting.push(reject));
        }
        if (cmd === "cancel_google_oauth") {
          waiting.splice(0).forEach((reject) => reject("OAUTH_CANCELLED"));
        }
        return Promise.resolve(null);
      },
    },
  };
  return { calls, waiting };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const status = () => useContactSheetStore.getState().googleConnection.status;

test("Google connect: cancelling restores the previous status without an error", async () => {
  const native = installFakeTauri();
  useContactSheetStore.getState().setGoogleConnection({ status: "DISCONNECTED", error: undefined });

  const pending = googleCredentialManager.connectGoogle();
  await settle();
  assert.equal(status(), "CONNECTING");

  await googleCredentialManager.cancelGoogleConnect();
  assert.equal(await pending, false);
  assert.equal(status(), "DISCONNECTED");
  assert.equal(useContactSheetStore.getState().googleConnection.error, undefined);
  assert.ok(native.calls.includes("cancel_google_oauth"));
});

test("Google connect: clicking again replaces the waiting sign-in", async () => {
  const native = installFakeTauri();
  useContactSheetStore.getState().setGoogleConnection({ status: "DISCONNECTED", error: undefined });

  const first = googleCredentialManager.connectGoogle();
  await settle();
  const second = googleCredentialManager.connectGoogle();
  await settle();

  // The native side drops the older listener when a new one starts
  native.waiting.shift()!("OAUTH_CANCELLED");
  assert.equal(await first, false);
  assert.equal(status(), "CONNECTING", "the newer sign-in must still be waiting");

  await googleCredentialManager.cancelGoogleConnect();
  assert.equal(await second, false);
  assert.equal(status(), "DISCONNECTED");
});

test("Google connect: a sign-in that times out reports a readable error", async () => {
  const native = installFakeTauri();
  useContactSheetStore.getState().setGoogleConnection({ status: "DISCONNECTED", error: undefined });

  const pending = googleCredentialManager.connectGoogle();
  await settle();
  native.waiting.shift()!("OAUTH_TIMEOUT");

  await assert.rejects(pending, /OAUTH_TIMEOUT: /);
  assert.equal(status(), "DISCONNECTED");
});
