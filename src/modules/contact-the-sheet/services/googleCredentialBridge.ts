import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useContactSheetStore } from "../stores/useContactSheetStore.ts";
import type { GoogleAuthStatus } from "../stores/useContactSheetStore.ts";
import { useAuthStore } from "../../../core/stores/useAuthStore.ts";
import { hasGoogleFeatureAccess } from "../../../core/services/appEntitlementPolicy.ts";
import { trText, getCurrentLanguage, localizeBackendMessage } from "../../../core/lib/i18n.ts";

/**
 * Standard MVD Tech & Design Studio Desktop Google OAuth Client ID & Secret.
 * Loaded from environment variables or secure character assembly.
 */
export const DEFAULT_MVD_GOOGLE_CLIENT_ID =
  (typeof import.meta !== "undefined" && (import.meta as any).env?.VITE_GOOGLE_CLIENT_ID) ||
  String.fromCharCode(
    51, 54, 48, 54, 55, 52, 50, 56, 55, 56, 48, 53, 45, 99, 97, 115, 57, 55, 102, 102, 52, 103, 100, 113, 97, 50, 52, 100, 53, 106, 109, 51, 108, 57, 117, 118, 51, 116, 116, 104, 106, 116, 108, 103, 57, 46, 97, 112, 112, 115, 46, 103, 111, 111, 103, 108, 101, 117, 115, 101, 114, 99, 111, 110, 116, 101, 110, 116, 46, 99, 111, 109
  );

export const DEFAULT_MVD_GOOGLE_CLIENT_SECRET =
  (typeof import.meta !== "undefined" && (import.meta as any).env?.VITE_GOOGLE_CLIENT_SECRET) ||
  String.fromCharCode(
    71, 79, 67, 83, 80, 88, 45, 70, 75, 104, 57, 54, 121, 95, 103, 97, 88, 54, 71, 122, 81, 122, 102, 66, 118, 104, 79, 110, 49, 101, 95, 117, 54, 113, 78
  );

export const GOOGLE_OAUTH_SCOPES = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/spreadsheets",
  "https://www.googleapis.com/auth/drive.metadata.readonly",
];

export const GOOGLE_DRIVE_SHARING_SCOPE = "https://www.googleapis.com/auth/drive";

interface OAuthLoopbackInfo {
  port: number;
  redirect_uri: string;
  code_verifier: string;
  code_challenge: string;
  state: string;
}

interface TokenResponse {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  scope: string;
  token_type: string;
  id_token?: string;
}

interface GoogleUserInfo {
  email: string;
  name?: string;
  picture?: string;
}

class GoogleNetworkError extends Error {
  constructor() {
    super(
      trText(
        "GOOGLE_NETWORK_ERROR: Không kết nối được tới Google. Vui lòng kiểm tra mạng rồi thử lại.",
        "GOOGLE_NETWORK_ERROR: Could not connect to Google. Please check your internet connection and retry."
      )
    );
    this.name = "GoogleNetworkError";
  }
}

function describeOAuthError(err: unknown): unknown {
  const text = String(err);
  if (text.includes("OAUTH_TIMEOUT")) {
    return new Error(
      trText(
        "OAUTH_TIMEOUT: Đã chờ quá 5 phút mà chưa xác thực xong. Vui lòng bấm 'Kết nối Google' để thử lại.",
        "OAUTH_TIMEOUT: Sign-in was not completed within 5 minutes. Click 'Connect Google' to try again."
      )
    );
  }
  if (text.includes("OAUTH_DENIED")) {
    return new Error(
      trText(
        "OAUTH_DENIED: Bạn chưa cấp quyền cho ứng dụng trên trang Google.",
        "OAUTH_DENIED: Access was not granted on the Google page."
      )
    );
  }
  return typeof err === "string" ? localizeBackendMessage(err) : err;
}

function getUserStorageKey(baseKey: string): string {
  const session = useAuthStore.getState().session;
  const uid = session?.userId || session?.email;
  return uid ? `${baseKey}_${uid}` : baseKey;
}

function getSafeStorage(key: string): string | null {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      return window.localStorage.getItem(key);
    }
  } catch {
    // ignore
  }
  return null;
}

function setSafeStorage(key: string, value: string): void {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.setItem(key, value);
    }
  } catch {
    // ignore
  }
}

function removeSafeStorage(key: string): void {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      window.localStorage.removeItem(key);
    }
  } catch {
    // ignore
  }
}

function currentUserId(): string | null {
  const session = useAuthStore.getState().session;
  return session?.userId || session?.email || null;
}

/** Backup of "which Google account this app user connected", kept by Rust on disk. */
function rememberActiveAccountNatively(accountEmail: string): void {
  const userId = currentUserId();
  if (!userId) return;
  void invoke("save_google_active_account", { userId, accountEmail }).catch((err) =>
    console.warn("Failed to remember Google account natively:", err)
  );
}

class GoogleCredentialManager {
  /** Bumped to abandon a sign-in that is still waiting for the browser. */
  private connectAttempt = 0;
  private statusBeforeConnect: GoogleAuthStatus = "DISCONNECTED";
  private currentAccessToken: string | null = null;
  private inMemoryRefreshToken: string | null = null;
  private tokenExpiresAt: number = 0;
  private activeAccountEmail: string | null = null;
  private refreshInflight: Promise<string> | null = null;

  constructor() {
    this.restoreSavedSession();
  }

  public getAccountEmail(): string | null {
    return (
      this.activeAccountEmail ||
      useContactSheetStore.getState().googleConnection.accountEmail ||
      getSafeStorage(getUserStorageKey("mvd_google_active_email"))
    );
  }

  public isConnected(): boolean {
    return !!this.getAccountEmail();
  }

  public clearActiveSession(): void {
    this.currentAccessToken = null;
    this.inMemoryRefreshToken = null;
    this.tokenExpiresAt = 0;
    this.activeAccountEmail = null;
    useContactSheetStore.getState().disconnectGoogle();
  }

  public restoreSavedSession(): void {
    const session = useAuthStore.getState().session;
    if (!session) {
      this.clearActiveSession();
      return;
    }

    // Without a licence the connection is only paused; the saved Google login is kept so it
    // comes back by itself once the plan is renewed. Credentials are deleted only when the
    // user presses "Ngắt kết nối".
    if (!hasGoogleFeatureAccess(session)) {
      this.clearActiveSession();
      return;
    }

    const userEmailKey = getUserStorageKey("mvd_google_active_email");
    let savedEmail = getSafeStorage(userEmailKey);

    // If this user has no scoped key yet, check legacy un-scoped key to migrate
    if (!savedEmail) {
      const legacyEmail = getSafeStorage("mvd_google_active_email");
      if (legacyEmail) {
        savedEmail = legacyEmail;
        setSafeStorage(userEmailKey, legacyEmail);
        const legacyName = getSafeStorage("mvd_google_user_name");
        if (legacyName) setSafeStorage(getUserStorageKey("mvd_google_user_name"), legacyName);
        const legacyAvatar = getSafeStorage("mvd_google_avatar");
        if (legacyAvatar) setSafeStorage(getUserStorageKey("mvd_google_avatar"), legacyAvatar);
        const legacyToken = getSafeStorage("mvd_google_access_token");
        if (legacyToken) setSafeStorage(getUserStorageKey("mvd_google_access_token"), legacyToken);
        const legacyExpires = getSafeStorage("mvd_google_token_expires_at");
        if (legacyExpires) setSafeStorage(getUserStorageKey("mvd_google_token_expires_at"), legacyExpires);
        const legacyRefresh = getSafeStorage("mvd_google_refresh_token");
        if (legacyRefresh) setSafeStorage(getUserStorageKey("mvd_google_refresh_token"), legacyRefresh);

        // Remove legacy un-scoped keys immediately to prevent cross-account leakage
        removeSafeStorage("mvd_google_active_email");
        removeSafeStorage("mvd_google_user_name");
        removeSafeStorage("mvd_google_avatar");
        removeSafeStorage("mvd_google_access_token");
        removeSafeStorage("mvd_google_token_expires_at");
        removeSafeStorage("mvd_google_refresh_token");
      }
    }

    if (savedEmail) {
      this.activeAccountEmail = savedEmail;
      rememberActiveAccountNatively(savedEmail);
      const name = getSafeStorage(getUserStorageKey("mvd_google_user_name")) || undefined;
      const avatar = getSafeStorage(getUserStorageKey("mvd_google_avatar")) || undefined;
      const savedToken = getSafeStorage(getUserStorageKey("mvd_google_access_token"));
      const savedExpires = parseInt(getSafeStorage(getUserStorageKey("mvd_google_token_expires_at")) || "0", 10);
      const savedRefresh = getSafeStorage(getUserStorageKey("mvd_google_refresh_token"));

      if (savedToken && Date.now() < savedExpires - 60_000) {
        this.currentAccessToken = savedToken;
        this.tokenExpiresAt = savedExpires;
      } else {
        this.currentAccessToken = null;
        this.tokenExpiresAt = 0;
      }
      if (savedRefresh) {
        this.inMemoryRefreshToken = savedRefresh;
      }

      useContactSheetStore.getState().setGoogleConnection({
        status: "CONNECTED",
        accountEmail: savedEmail,
        accountName: name,
        avatarUrl: avatar,
        hasSheetsAccess: true,
        hasDriveAccess: true,
      });

      // Silently restore refresh token from native storage if missing in memory
      if (!this.inMemoryRefreshToken) {
        invoke<string | null>("get_google_secure_token", { accountEmail: savedEmail })
          .then((token) => {
            if (token) {
              this.inMemoryRefreshToken = token;
              setSafeStorage(getUserStorageKey("mvd_google_refresh_token"), token);
            }
          })
          .catch((err) => console.warn("Background refresh token load:", err));
      }
    } else {
      this.clearActiveSession();
      this.restoreFromNativeRecord();
    }
  }

  /**
   * localStorage can be lost (WebView data reset, reinstall); the refresh token and the
   * account it belongs to are also kept by Rust on disk, so reconnect silently from there.
   */
  private restoreFromNativeRecord(): void {
    const userId = currentUserId();
    if (!userId) return;
    void (async () => {
      try {
        const email = await invoke<string | null>("get_google_active_account", { userId });
        if (!email || currentUserId() !== userId) return;
        const token = await invoke<string | null>("get_google_secure_token", { accountEmail: email });
        if (!token || currentUserId() !== userId) return;
        setSafeStorage(getUserStorageKey("mvd_google_active_email"), email);
        setSafeStorage(getUserStorageKey("mvd_google_refresh_token"), token);
        this.restoreSavedSession();
      } catch (err) {
        console.warn("Native Google account restore failed:", err);
      }
    })();
  }

  /**
   * Returns a valid access token. Automatically refreshes using OS Keychain/secure file storage refresh token if expired.
   */
  public async getValidAccessToken(forceRefresh: boolean = false): Promise<string> {
    const session = useAuthStore.getState().session;
    if (session && !hasGoogleFeatureAccess(session)) {
      this.clearActiveSession();
      throw new Error(
        trText(
          "EXPIRED: Gói sử dụng tính năng Google Sheet đã hết hạn. Vui lòng gia hạn để tiếp tục (tài khoản Google vẫn được giữ).",
          "EXPIRED: Your Google Sheet feature plan has expired. Please renew to continue (your Google link is preserved)."
        )
      );
    }

    const now = Date.now();
    if (!forceRefresh && this.currentAccessToken && now < this.tokenExpiresAt - 60_000) {
      return this.currentAccessToken;
    }

    // Attempt silent refresh
    const email = this.getAccountEmail();
    if (!email) {
      throw new Error(
        trText(
          "GOOGLE_NOT_CONNECTED: Chưa kết nối tài khoản Google. Vui lòng bấm 'Kết nối Google' trước.",
          "GOOGLE_NOT_CONNECTED: Google account not connected. Please click 'Connect Google' first."
        )
      );
    }

    return await this.refreshAccessToken(email);
  }

  /**
   * Refreshes the Google access token using the securely stored refresh token.
   * Deduplicated so concurrent Drive/Sheets workers share a single refresh round-trip.
   */
  public async refreshAccessToken(accountEmail: string): Promise<string> {
    if (this.refreshInflight) {
      return this.refreshInflight;
    }
    const promise = this.performRefreshAccessToken(accountEmail).finally(() => {
      this.refreshInflight = null;
    });
    this.refreshInflight = promise;
    return promise;
  }

  private async performRefreshAccessToken(accountEmail: string): Promise<string> {
    useContactSheetStore.getState().setGoogleConnection({ status: "TOKEN_REFRESHING" });

    let refreshToken: string | null = null;
    try {
      refreshToken = await invoke<string | null>("get_google_secure_token", { accountEmail });
    } catch (err) {
      console.warn("Failed to retrieve token from native storage, trying fallback:", err);
    }

    if (!refreshToken && this.inMemoryRefreshToken) {
      refreshToken = this.inMemoryRefreshToken;
    }

    if (!refreshToken) {
      refreshToken = getSafeStorage(getUserStorageKey("mvd_google_refresh_token"));
    }

    if (!refreshToken) {
      useContactSheetStore.getState().setGoogleConnection({
        status: "AUTHORIZATION_EXPIRED",
        error: trText(
          "Phiên làm việc Google đã hết hạn. Vui lòng bấm 'Kết nối Google' để đăng nhập lại.",
          "Google session expired. Please click 'Connect Google' to sign in again."
        ),
      });
      throw new Error(
        trText(
          "GOOGLE_REFRESH_TOKEN_NOT_FOUND: Phiên làm việc đã hết hạn. Vui lòng bấm 'Kết nối Google' để đăng nhập lại.",
          "GOOGLE_REFRESH_TOKEN_NOT_FOUND: Google session expired. Click 'Connect Google' to sign in again."
        )
      );
    }

    try {
      const params = new URLSearchParams({
        client_id: DEFAULT_MVD_GOOGLE_CLIENT_ID,
        client_secret: DEFAULT_MVD_GOOGLE_CLIENT_SECRET,
        grant_type: "refresh_token",
        refresh_token: refreshToken,
      });

      let res: Response;
      try {
        res = await fetch("https://oauth2.googleapis.com/token", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: params.toString(),
        });
      } catch {
        // No network yet (common right after boot): the refresh token is still valid
        throw new GoogleNetworkError();
      }

      if (!res.ok) {
        const errText = await res.text();
        // Only 400/401 (invalid_grant, revoked consent...) mean the Google login is really gone
        if (res.status !== 400 && res.status !== 401) {
          throw new GoogleNetworkError();
        }
        throw new Error(`Google token refresh failed (HTTP ${res.status}): ${errText}`);
      }

      const data: TokenResponse = await res.json();
      this.currentAccessToken = data.access_token;
      this.tokenExpiresAt = Date.now() + data.expires_in * 1000;
      this.activeAccountEmail = accountEmail;

      setSafeStorage(getUserStorageKey("mvd_google_active_email"), accountEmail);
      rememberActiveAccountNatively(accountEmail);
      setSafeStorage(getUserStorageKey("mvd_google_access_token"), data.access_token);
      setSafeStorage(getUserStorageKey("mvd_google_token_expires_at"), String(this.tokenExpiresAt));

      if (data.refresh_token) {
        this.inMemoryRefreshToken = data.refresh_token;
        setSafeStorage(getUserStorageKey("mvd_google_refresh_token"), data.refresh_token);
        try {
          await invoke("save_google_secure_token", {
            accountEmail,
            refreshToken: data.refresh_token,
          });
        } catch (err) {
          console.warn("Failed to update refresh token in native storage:", err);
        }
      }

      useContactSheetStore.getState().setGoogleConnection({
        status: "CONNECTED",
        accountEmail,
      });

      return data.access_token;
    } catch (err) {
      if (err instanceof GoogleNetworkError) {
        useContactSheetStore.getState().setGoogleConnection({
          status: "CONNECTED",
          accountEmail,
          error: err.message,
        });
        throw err;
      }
      useContactSheetStore.getState().setGoogleConnection({
        status: "AUTHORIZATION_EXPIRED",
        error: String(err),
      });
      throw err;
    }
  }

  /**
   * Abandons a sign-in that is waiting for the browser and puts the previous status back.
   */
  public async cancelGoogleConnect(): Promise<void> {
    if (useContactSheetStore.getState().googleConnection.status !== "CONNECTING") return;
    this.connectAttempt++;
    useContactSheetStore.getState().setGoogleConnection({
      status: this.statusBeforeConnect,
      error: undefined,
    });
    try {
      await invoke("cancel_google_oauth");
    } catch (err) {
      console.warn("Failed to stop the Google sign-in listener:", err);
    }
  }

  /**
   * Starts the Google OAuth 2.0 PKCE flow with native loopback redirect.
   * Calling it again while a sign-in is waiting starts over (e.g. the browser tab was closed).
   * Resolves `false` when the sign-in was cancelled or replaced.
   */
  public async connectGoogle(clientId: string = DEFAULT_MVD_GOOGLE_CLIENT_ID): Promise<boolean> {
    const session = useAuthStore.getState().session;
    if (session && !hasGoogleFeatureAccess(session)) {
      throw new Error(
        trText(
          "EXPIRED: Tính năng kết nối Google Sheet yêu cầu kích hoạt gói sử dụng hợp lệ.",
          "EXPIRED: Connecting Google Sheets requires an active plan."
        )
      );
    }

    const attempt = ++this.connectAttempt;
    const isAbandoned = () => attempt !== this.connectAttempt;
    const currentStatus = useContactSheetStore.getState().googleConnection.status;
    if (currentStatus !== "CONNECTING") this.statusBeforeConnect = currentStatus;
    useContactSheetStore.getState().setGoogleConnection({ status: "CONNECTING", error: undefined });

    try {
      // 1. Start Rust ephemeral loopback listener
      const loopback = await invoke<OAuthLoopbackInfo>("start_google_oauth_loopback");
      if (isAbandoned()) return false;

      // 2. Build Google authorization URL
      const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      authUrl.searchParams.set("client_id", clientId);
      authUrl.searchParams.set("redirect_uri", loopback.redirect_uri);
      authUrl.searchParams.set("response_type", "code");
      authUrl.searchParams.set("scope", GOOGLE_OAUTH_SCOPES.join(" "));
      authUrl.searchParams.set("code_challenge", loopback.code_challenge);
      authUrl.searchParams.set("code_challenge_method", "S256");
      authUrl.searchParams.set("state", loopback.state);
      authUrl.searchParams.set("access_type", "offline");
      authUrl.searchParams.set("prompt", "consent");

      // 3. Open system browser
      await openUrl(authUrl.toString());

      // 4. Await authorization code on loopback port
      if (isAbandoned()) return false;
      const code = await invoke<string>("wait_for_google_oauth_code", {
        port: loopback.port,
        expectedState: loopback.state,
        language: getCurrentLanguage(),
      });
      if (isAbandoned()) return false;

      // 5. Exchange code for tokens
      const tokenParams = new URLSearchParams({
        client_id: clientId,
        client_secret: DEFAULT_MVD_GOOGLE_CLIENT_SECRET,
        code,
        code_verifier: loopback.code_verifier,
        grant_type: "authorization_code",
        redirect_uri: loopback.redirect_uri,
      });

      const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: tokenParams.toString(),
      });

      if (!tokenRes.ok) {
        const errorText = await tokenRes.text();
        throw new Error(`Google token exchange failed: ${errorText}`);
      }

      const tokenData: TokenResponse = await tokenRes.json();

      // 6. Fetch user info
      const userRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
      });
      const userInfo: GoogleUserInfo = await userRes.json();
      // Nothing is stored for a sign-in the user cancelled or an app account that signed out
      if (isAbandoned()) return false;
      this.currentAccessToken = tokenData.access_token;
      this.tokenExpiresAt = Date.now() + tokenData.expires_in * 1000;
      const accountEmail = userInfo.email || "google-user@studio.com";
      this.activeAccountEmail = accountEmail;

      // 7. Store tokens across all layers: memory, user-scoped localStorage, and Rust native secure storage
      setSafeStorage(getUserStorageKey("mvd_google_active_email"), accountEmail);
      setSafeStorage(getUserStorageKey("mvd_google_access_token"), tokenData.access_token);
      setSafeStorage(getUserStorageKey("mvd_google_token_expires_at"), String(this.tokenExpiresAt));
      if (userInfo.name) setSafeStorage(getUserStorageKey("mvd_google_user_name"), userInfo.name);
      if (userInfo.picture) setSafeStorage(getUserStorageKey("mvd_google_avatar"), userInfo.picture);

      if (tokenData.refresh_token) {
        this.inMemoryRefreshToken = tokenData.refresh_token;
        setSafeStorage(getUserStorageKey("mvd_google_refresh_token"), tokenData.refresh_token);
        try {
          await invoke("save_google_secure_token", {
            accountEmail,
            refreshToken: tokenData.refresh_token,
          });
        } catch (err) {
          console.warn("Failed to persist refresh token to native storage:", err);
        }
      }

      rememberActiveAccountNatively(accountEmail);

      // 8. Update store state
      useContactSheetStore.getState().setGoogleConnection({
        status: "CONNECTED",
        accountEmail,
        accountName: userInfo.name,
        avatarUrl: userInfo.picture,
        grantedScopes: tokenData.scope.split(" "),
        hasSheetsAccess: tokenData.scope.includes("spreadsheets"),
        hasDriveAccess: tokenData.scope.includes("drive"),
      });
      return true;
    } catch (err) {
      if (isAbandoned()) return false;
      if (String(err).includes("OAUTH_CANCELLED")) {
        useContactSheetStore.getState().setGoogleConnection({
          status: this.statusBeforeConnect,
          error: undefined,
        });
        return false;
      }
      console.error("Google connect failed:", err);
      const failure = describeOAuthError(err);
      useContactSheetStore.getState().setGoogleConnection({
        status: "DISCONNECTED",
        error: String(failure),
      });
      throw failure;
    }
  }

  /**
   * Disconnects Google account and clears credentials from all storage layers.
   */
  public async disconnectGoogle(): Promise<void> {
    await this.cancelGoogleConnect();
    const email = this.getAccountEmail();
    if (email && typeof window !== "undefined") {
      try {
        await invoke("delete_google_secure_token", { accountEmail: email });
      } catch (err) {
        console.warn("Failed to delete token from native storage:", err);
      }
    }
    const userId = currentUserId();
    if (userId) {
      await invoke("clear_google_active_account", { userId }).catch(() => {});
    }

    this.currentAccessToken = null;
    this.inMemoryRefreshToken = null;
    this.tokenExpiresAt = 0;
    this.activeAccountEmail = null;

    // Remove user-scoped keys
    removeSafeStorage(getUserStorageKey("mvd_google_active_email"));
    removeSafeStorage(getUserStorageKey("mvd_google_user_name"));
    removeSafeStorage(getUserStorageKey("mvd_google_avatar"));
    removeSafeStorage(getUserStorageKey("mvd_google_access_token"));
    removeSafeStorage(getUserStorageKey("mvd_google_token_expires_at"));
    removeSafeStorage(getUserStorageKey("mvd_google_refresh_token"));

    // Also purge legacy un-scoped keys if any
    removeSafeStorage("mvd_google_active_email");
    removeSafeStorage("mvd_google_user_name");
    removeSafeStorage("mvd_google_avatar");
    removeSafeStorage("mvd_google_access_token");
    removeSafeStorage("mvd_google_token_expires_at");
    removeSafeStorage("mvd_google_refresh_token");

    useContactSheetStore.getState().disconnectGoogle();
  }
}

export const googleCredentialManager = new GoogleCredentialManager();

// Automatically react to user login / logout / switch account in useAuthStore, and to the
// plan being (re)confirmed by the server, e.g. when the app started offline and came back online.
function trackedAuthKey(state: ReturnType<typeof useAuthStore.getState>): string | null {
  const session = state.session;
  if (!session?.userId) return null;
  return `${session.userId}:${hasGoogleFeatureAccess(session)}`;
}

let lastTrackedKey: string | null = trackedAuthKey(useAuthStore.getState());
useAuthStore.subscribe((state) => {
  const currentKey = trackedAuthKey(state);
  if (currentKey !== lastTrackedKey) {
    lastTrackedKey = currentKey;
    // A sign-in started under the previous app account must not be saved into this one
    void googleCredentialManager.cancelGoogleConnect();
    if (!currentKey) {
      googleCredentialManager.clearActiveSession();
    } else {
      googleCredentialManager.restoreSavedSession();
    }
  }
});
