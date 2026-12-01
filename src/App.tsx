import { useEffect, useRef } from "react";
import { AppLayout } from "@/layouts/MainLayout";
import { AuthGuard } from "@/core/auth/AuthGuard";
import { useSettingsStore } from "@/core/stores/useSettingsStore";
import { useAuthStore } from "@/core/stores/useAuthStore";
import { useAppStore } from "@/core/stores/useAppStore";
import { UpdateDialog } from "@/core/updater_ui";
import { BackupServerBanner } from "@/core/components/BackupServerBanner";
import { InAppNotificationBanner } from "@/core/components/InAppNotificationBanner";
import { useUpdaterStore } from "@/core/stores/useUpdaterStore";
import { invoke } from "@tauri-apps/api/core";
import { logout, validateSubscription, getNextSubscriptionCheckDelay } from "@/core/services/authApi";
import { isOnline } from "@/core/services/apiClient";
import { socketService } from "@/core/services/socketService";
import { urgentCustomerScannerService } from "@/modules/photo-picker/services/urgentCustomerScannerService";
import { initContactSheetBridge } from "@/modules/contact-the-sheet/services/contactSheetBridge";
import { TrayControlPanel } from "@/modules/tray-panel/TrayControlPanel";
import type { AppSettings } from "@/core/types";

function AppContent() {
  const session = useAuthStore((s) => s.session);
  const setSession = useAuthStore((s) => s.setSession);
  const setSubscriptionExpired = useAuthStore((s) => s.setSubscriptionExpired);
  const setOffline = useAuthStore((s) => s.setOffline);

  const sessionUserId = session?.userId;
  const sessionRef = useRef(session);
  sessionRef.current = session;

  // Connect socket only when login user identity changes (not on every session object re-creation)
  useEffect(() => {
    if (sessionUserId && sessionRef.current) {
      socketService.connect(sessionRef.current);
    } else {
      socketService.disconnect();
    }
  }, [sessionUserId]);

  // Enforce account/device validity continuously. WebSocket handles the immediate
  // path; a short HTTP heartbeat protects deployments where WebSocket is unavailable.
  useEffect(() => {
    if (!sessionUserId) return;

    let timer: NodeJS.Timeout | null = null;
    let isMounted = true;
    let failureCount = 0;
    let hasValidatedExpiry = false;

    const scheduleNextCheck = () => {
      if (!isMounted) return;
      const currentSession = sessionRef.current;
      if (!currentSession) return;

      const policyDelay = getNextSubscriptionCheckDelay(
        currentSession,
        failureCount,
        hasValidatedExpiry
      );

      // If policy indicates no check is required (e.g. LIFETIME, permanently inactive,
      // or already validated as expired), do NOT schedule any timer!
      if (policyDelay === null) {
        return;
      }

      // WebSocket handles real-time events (kick, suspend, expiry) immediately without polling.
      // When WebSocket is connected, rely purely on policyDelay (4 hours or exact expiry moment).
      // When WebSocket is disconnected, fallback to gentle 15-minute interval (NEVER 5 seconds).
      const FALLBACK_DISCONNECTED_INTERVAL = 15 * 60 * 1000; // 15 minutes
      const delay = failureCount > 0
        ? policyDelay
        : socketService.isConnected()
          ? policyDelay
          : Math.min(policyDelay, FALLBACK_DISCONNECTED_INTERVAL);

      if (timer) {
        clearTimeout(timer);
        timer = null;
      }

      timer = setTimeout(async () => {
        const success = await runValidation();
        if (success) {
          failureCount = 0;
        } else {
          failureCount += 1;
        }
        scheduleNextCheck();
      }, delay);
    };

    const runValidation = async (): Promise<boolean> => {
      const currentSession = sessionRef.current;
      if (!currentSession) return false;

      if (!isOnline()) {
        setOffline(true);
        return false;
      }
      setOffline(false);

      try {
        const updated = await validateSubscription(currentSession);
        if (isMounted) {
          setSession(updated);
          if (updated.subscription.status === "EXPIRED") {
            hasValidatedExpiry = true;
            setSubscriptionExpired(true);
          }
        }
        return true;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (message === "SUBSCRIPTION_INVALID") {
          await logout();
          hasValidatedExpiry = true;
          setSubscriptionExpired(true);
          return true; // Confirmed invalid, stop loop
        } else if (message === "SESSION_EXPIRED") {
          await logout();
          useAuthStore.getState().setSessionExpiredByOtherDevice(true);
          return true; // Confirmed expired session, stop loop
        }
        // Network or server error -> failureCount increments and backoff applies
        return false;
      }
    };

    scheduleNextCheck();

    return () => {
      isMounted = false;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
    };
  }, [sessionUserId, setSession, setSubscriptionExpired, setOffline]);

  return (
    <AppLayout />
  );
}

function App() {
  const isTrayPanel = typeof window !== "undefined" && window.location.search.includes("panel=tray");

  if (isTrayPanel) {
    if (typeof document !== "undefined") {
      document.documentElement.classList.add("panel-tray");
      document.body.classList.add("panel-tray");
    }
    return <TrayControlPanel />;
  }

  const theme = useSettingsStore((s) => s.settings.theme);
  const language = useSettingsStore((s) => s.settings.language);
  const setSettings = useSettingsStore((s) => s.setSettings);
  const autoCheck = useSettingsStore((s) => s.settings.auto_check_updates);
  const checkUpdates = useUpdaterStore((s) => s.checkForUpdates);

  // Listen for navigation requests from Tray menu bar popover
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    import("@tauri-apps/api/event").then(({ listen }) => {
      listen<{ module: string }>("navigate-to-module", (event) => {
        if (event.payload?.module) {
          let mod = event.payload.module;
          if (mod === "contact-sheet") mod = "contact-the-sheet";
          useAppStore.getState().setActiveModule(mod as any);
        }
      }).then((fn) => {
        unlisten = fn;
      });
    });
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  // Register DH Ecosystem Bridge listener (available even when running hidden via --background)
  useEffect(() => {
    return initContactSheetBridge();
  }, []);

  // Load settings on app start (globally) & sync system autostart
  useEffect(() => {
    const loadSettings = async () => {
      try {
        const loaded = await invoke<AppSettings>("load_settings");
        setSettings(loaded);
        if (loaded.auto_start !== false) {
          invoke("set_autostart", { enable: true }).catch(() => {});
        }
      } catch (error) {
        console.error("Failed to load settings:", error);
      }
    };
    loadSettings();
    urgentCustomerScannerService.ensurePermission().catch(() => {});
    invoke("request_os_notification_permission").catch(() => {});
  }, [setSettings]);

  // Periodic 5-minute background urgent customer sheet scanner
  useEffect(() => {
    urgentCustomerScannerService.startPeriodicScanner(5 * 60 * 1000);
    return () => {
      urgentCustomerScannerService.stopPeriodicScanner();
    };
  }, []);

  // Apply theme globally (even on LoginPage)
  useEffect(() => {
    const html = document.documentElement;
    const media = window.matchMedia("(prefers-color-scheme: dark)");

    let transitionTimer: ReturnType<typeof setTimeout> | undefined;

    const applyCurrentTheme = async () => {
      let isDark = false;
      if (theme === "system") {
        try {
          isDark = await invoke<boolean>("is_system_dark_mode");
        } catch {
          isDark = media.matches;
        }
      } else {
        isDark = theme === "dark";
      }

      // Kích hoạt transition mượt mà cho toàn bộ giao diện app (không giật)
      html.classList.add("theme-transitioning");

      if (isDark) {
        html.classList.add("dark");
      } else {
        html.classList.remove("dark");
      }

      localStorage.setItem("mvd_app_theme", isDark ? "dark" : "light");
      localStorage.setItem("mvd_theme_mode", theme);
      import("@tauri-apps/api/event").then(({ emit }) => {
        emit("app-theme-changed", { theme, isDark });
      }).catch(() => {});

      // Synchronize macOS Dock icon dynamically with light / dark state
      invoke("update_system_theme_icon", { theme: isDark ? "dark" : "light" }).catch(() => {});

      if (transitionTimer) clearTimeout(transitionTimer);
      transitionTimer = setTimeout(() => {
        html.classList.remove("theme-transitioning");
      }, 260);
    };

    applyCurrentTheme();

    media.addEventListener("change", applyCurrentTheme);
    return () => {
      if (transitionTimer) clearTimeout(transitionTimer);
      media.removeEventListener("change", applyCurrentTheme);
    };
  }, [theme]);

  // Apply and broadcast language globally (main window, tray-panel, native tray menu)
  useEffect(() => {
    const normalized = language === "en" ? "en" : "vi";
    document.documentElement.lang = normalized;
    try {
      localStorage.setItem("mvd_app_language", normalized);
    } catch {}
    import("@tauri-apps/api/event")
      .then(({ emit }) => {
        emit("app-language-changed", { language: normalized });
      })
      .catch(() => {});
    invoke("update_tray_language", { language: normalized }).catch(() => {});
  }, [language]);

  // Startup update check with intelligent retry (cold start)
  useEffect(() => {
    if (!autoCheck) return;

    let retryCount = 0;
    const maxRetries = 2;
    let timer: NodeJS.Timeout;

    const runStartupCheck = async () => {
      try {
        const res = await checkUpdates({ isStartup: true });
        // If network wasn't ready yet (returned null/threw), retry after delay
        if (res === null && retryCount < maxRetries) {
          retryCount++;
          const delay = retryCount === 1 ? 15000 : 30000;
          timer = setTimeout(runStartupCheck, delay);
        }
      } catch {
        if (retryCount < maxRetries) {
          retryCount++;
          const delay = retryCount === 1 ? 15000 : 30000;
          timer = setTimeout(runStartupCheck, delay);
        }
      }
    };

    // Delay 4s at launch to allow OS network connection to settle
    timer = setTimeout(runStartupCheck, 4000);
    return () => clearTimeout(timer);
  }, [autoCheck, checkUpdates]);

  // Periodic background check & Network Online Listener (in-session)
  useEffect(() => {
    if (!autoCheck) return;

    // Periodic check every 60 minutes
    const PERIODIC_CHECK_INTERVAL = 60 * 60 * 1000;
    const interval = setInterval(() => {
      checkUpdates({ isStartup: false });
    }, PERIODIC_CHECK_INTERVAL);

    // Re-check when internet connection is restored
    const handleOnline = () => {
      checkUpdates({ isStartup: false });
    };
    window.addEventListener("online", handleOnline);

    return () => {
      clearInterval(interval);
      window.removeEventListener("online", handleOnline);
    };
  }, [autoCheck, checkUpdates]);

  return (
    <>
      <AuthGuard>
        <AppContent />
      </AuthGuard>
      <UpdateDialog />
      <InAppNotificationBanner />
      <BackupServerBanner />
    </>
  );
}

export default App;
