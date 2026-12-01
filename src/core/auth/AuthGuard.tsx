import { useEffect, useCallback, useState, useMemo } from "react";
import { useAuthStore } from "@/core/stores/useAuthStore";
import {
  loadSession,
  logout,
  validateSubscription,
  refreshAuthToken,
  checkOfflinePeriod,
  isSubscriptionActive,
} from "@/core/services/authApi";
import { ApiErrorResponse, isOnline } from "@/core/services/apiClient";
import { LoginPage } from "@/core/pages/LoginPage";
import { SessionExpiredDialog } from "./SessionExpiredDialog";
import { MaintenanceScreen } from "@/core/components/MaintenanceScreen";
import { availabilityService } from "@/core/services/availabilityService";
import { useAvailabilityStore } from "@/core/stores/useAvailabilityStore";
import { shouldShowMaintenanceScreen } from "@/core/services/serverRouting";
import { Loader2, AlertTriangle, Info } from "lucide-react";
import { useAppStore } from "@/core/stores/useAppStore";
import { exit } from '@tauri-apps/plugin-process';
import { useSessionTimeoutListener } from "@/core/hooks/useSessionTimeout";
import { SessionExpiringWarningModal } from "./SessionExpiringWarningModal";
import { AccountExpiringAlertModal } from "./AccountExpiringAlertModal";
import { checkAccountExpiringNotice } from "@/core/services/accountExpirationService";
import { LicenseManager } from "@/core/license/LicenseManager";
import { useTranslation } from "@/core/lib/i18n";

interface AuthGuardProps {
  readonly children: React.ReactNode;
}

/**
 * Wraps the entire app. Handles:
 * - Initial session load from disk
 * - Online/offline subscription validation
 * - Backend availability & maintenance screen rendering
 * - Free-plan session timeout enforcement
 * - Rendering LoginPage when not authenticated
 * - Showing SessionExpiredDialog when kicked by another device or timeout
 */
export function AuthGuard({ children }: AuthGuardProps) {
  useSessionTimeoutListener();

  const session = useAuthStore((s) => s.session);
  const isLoading = useAuthStore((s) => s.isLoading);
  const availabilityState = useAvailabilityStore((s) => s.state);
  const offlineBypass = useAvailabilityStore((s) => s.offlineBypass);
  const activeServer = useAvailabilityStore((s) => s.activeServer);
  const sessionExpiredByOtherDevice = useAuthStore((s) => s.sessionExpiredByOtherDevice);
  const sessionTimeoutExpired = useAuthStore((s) => s.sessionTimeoutExpired);
  const subscriptionExpired = useAuthStore((s) => s.subscriptionExpired);
  const offlineGracePeriodExpired = useAuthStore((s) => s.offlineGracePeriodExpired);
  const setSession = useAuthStore((s) => s.setSession);
  const setLoading = useAuthStore((s) => s.setLoading);
  const setOffline = useAuthStore((s) => s.setOffline);
  const setSubscriptionExpired = useAuthStore((s) => s.setSubscriptionExpired);
  const setOfflineGracePeriodExpired = useAuthStore((s) => s.setOfflineGracePeriodExpired);
  const copyrightWarningMessage = useAuthStore((s) => s.copyrightWarningMessage);
  const expiringSoonMessage = useAuthStore((s) => s.expiringSoonMessage);
  const setExpiringSoonMessage = useAuthStore((s) => s.setExpiringSoonMessage);
  const setActiveTab = useAppStore((s) => s.setActiveTab);

  const [initError, setInitError] = useState<string | null>(null);
  const [showExpiringModal, setShowExpiringModal] = useState(false);
  const [licenseManagerConfig, setLicenseManagerConfig] = useState<{
    isOpen: boolean;
    mode: "packages" | "activate";
    targetApp?: string;
  }>({
    isOpen: false,
    mode: "packages",
    targetApp: "ALL",
  });

  const expiringNotice = useMemo(() => {
    return checkAccountExpiringNotice(session);
  }, [session]);

  // Check on login / app launch:
  // If account is expiring within 3 days or fewer (<= 3 days) and not dismissed for this login, show popup!
  useEffect(() => {
    if (session && expiringNotice?.isExpiringSoon) {
      let isDismissed = false;
      try {
        isDismissed = sessionStorage.getItem("mvd_expiring_notice_dismissed") === "true";
      } catch {}
      if (!isDismissed) {
        setShowExpiringModal(true);
      }
    } else {
      setShowExpiringModal(false);
    }
  }, [
    session?.userId,
    session?.subscription?.expiresAt,
    session?.subscription?.status,
    expiringNotice,
  ]);

  const handleDismissExpiringNotice = () => {
    try {
      sessionStorage.setItem("mvd_expiring_notice_dismissed", "true");
    } catch {}
    setShowExpiringModal(false);
  };

  const handleOpenLicenseManager = (mode: "packages" | "activate" = "packages", targetApp: string = "ALL") => {
    setLicenseManagerConfig({
      isOpen: true,
      mode,
      targetApp,
    });
  };

  /** Initial session load + validation on mount */
  const initializeAuth = useCallback(async () => {
    try {
      const savedSession = await loadSession();
      if (!savedSession) {
        setLoading(false);
        return;
      }

      const online = isOnline();
      setOffline(!online);

      if (online) {
        if (import.meta.env.DEV && savedSession.userId === "user_duongminhvuong") {
          setSession(savedSession);
          setLoading(false);
          return;
        }

        // Online: renew the token pair first so the refresh window keeps sliding forward
        let currentSession = savedSession;
        try {
          currentSession = await refreshAuthToken(savedSession);
        } catch (err) {
          if (err instanceof ApiErrorResponse && err.statusCode === 401) {
            // Refresh token rejected: logged out elsewhere, kicked, or unused for 90+ days
            await logout();
            setLoading(false);
            return;
          }
          // Network / server error: keep the saved session and let validation decide below
        }

        // Validate subscription with server
        try {
          const updated = await validateSubscription(currentSession);
          if (!isSubscriptionActive(updated.subscription.status)) {
            setSubscriptionExpired(true);
            setSession(updated); // Allow session so user can access settings
            setLoading(false);
            return;
          }
          setSession(updated);
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          if (message === "SESSION_EXPIRED") {
            await logout();
            setLoading(false);
            return;
          }
          if (message === "SUBSCRIPTION_INVALID") {
            await logout();
            setSubscriptionExpired(true);
            setSession({
              ...currentSession,
              subscription: {
                ...currentSession.subscription,
                status: "EXPIRED",
                daysRemaining: 0
              }
            });
            setLoading(false);
            return;
          }
          // Server unreachable — fallback to offline mode
          setOffline(true);
          if (isSubscriptionActive(currentSession.subscription.status)) {
            setSession(currentSession);
          } else {
            setSubscriptionExpired(true);
            setSession(currentSession);
          }
        }
      } else {
        // Offline: check 7-day grace period
        const offlineValid = await checkOfflinePeriod(savedSession.lastSyncAt);
        if (!offlineValid) {
          setOfflineGracePeriodExpired(true);
          setLoading(false);
          return;
        }
        if (isSubscriptionActive(savedSession.subscription.status)) {
          setSession(savedSession);
        } else {
          setSubscriptionExpired(true);
        }
      }
    } catch (err) {
      console.error("Auth init failed:", err);
      setInitError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [setSession, setLoading, setOffline, setSubscriptionExpired, setOfflineGracePeriodExpired]);

  useEffect(() => {
    initializeAuth();
  }, [initializeAuth]);

  // Initialize availability service on app mount
  useEffect(() => {
    availabilityService.initialize();
    return () => {
      availabilityService.destroy();
    };
  }, []);

  const accountSuspended = useAuthStore((s) => s.accountSuspended);
  const { tr } = useTranslation();

  // Loading state
  if (isLoading) {
    return (
      <div className="h-screen flex items-center justify-center bg-background">
        <div className="flex flex-col items-center gap-4 animate-fade-in">
          <Loader2 size={32} className="text-primary animate-spin" />
          <p className="text-sm text-muted-foreground">{tr("Đang tải...", "Loading...")}</p>
        </div>
      </div>
    );
  }

  // Backend under maintenance or confirmed unavailable (unless user chose offline
  // bypass or switched to the Render backup server)
  const isMaintenanceActive = shouldShowMaintenanceScreen({
    state: availabilityState,
    offlineBypass,
    activeServer,
  });

  if (isMaintenanceActive) {
    return <MaintenanceScreen />;
  }

  // Session expired by another device
  if (sessionExpiredByOtherDevice) {
    return <SessionExpiredDialog reason="device" />;
  }

  // Account suspended
  if (accountSuspended) {
    return <SessionExpiredDialog reason="suspended" />;
  }

  // Offline grace period expired
  if (offlineGracePeriodExpired) {
    return <SessionExpiredDialog reason="offline" />;
  }

  // Init error
  if (initError) {
    return <SessionExpiredDialog reason="error" errorMessage={initError} />;
  }

  // 10-minute session timeout reached
  if (sessionTimeoutExpired) {
    return <SessionExpiredDialog reason="timeout" />;
  }

  // Not authenticated → show login
  if (!session) {
    return <LoginPage />;
  }

  // Authenticated → render app
  return (
    <>
      {children}
      <SessionExpiringWarningModal />
      
      {/* Copyright/Crack Warning Dialog (Blocking) */}
      {!!copyrightWarningMessage && (
        <div role="dialog" aria-modal="true" aria-labelledby="dlg-AuthGuard-1" className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-fade-in">
          <div className="panel w-full max-w-sm p-8 space-y-6 text-center animate-scale-in">
            <div className="flex justify-center">
              <AlertTriangle size={40} className="text-destructive" />
            </div>
            <div className="space-y-2">
              <h2 id="dlg-AuthGuard-1" className="text-lg font-bold text-foreground">{tr("Cảnh báo bản quyền", "License Warning")}</h2>
              <p className="text-sm text-muted-foreground leading-relaxed">
                {copyrightWarningMessage}
              </p>
            </div>
            <div className="flex gap-2 w-full pt-2">
              <button
                onClick={() => window.open('https://mvd-photoshop.com/terms', '_blank')}
                className="btn-outline flex-1 py-3 text-sm font-bold"
              >
                {tr("Tìm hiểu thêm", "Learn More")}
              </button>
              <button
                onClick={async () => {
                  try {
                    await exit(0);
                  } catch {
                    window.close();
                  }
                }}
                className="bg-destructive text-destructive-foreground hover:bg-destructive/90 rounded-xl flex-1 py-3 text-sm font-bold transition-colors"
              >
                {tr("Thoát (Quit)", "Quit")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Expiring Soon Warning Dialog (Dismissable fallback) */}
      {!!expiringSoonMessage && (
        <div role="dialog" aria-modal="true" aria-labelledby="dlg-AuthGuard-2" className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 animate-fade-in">
          <div className="panel w-full max-w-sm p-8 space-y-6 text-center animate-scale-in">
            <div className="flex justify-center">
              <Info size={40} className="text-warning" />
            </div>
            <div className="space-y-2">
              <h2 id="dlg-AuthGuard-2" className="text-lg font-bold text-foreground">{tr("Thông báo gia hạn", "Renewal Notice")}</h2>
              <p className="text-sm text-muted-foreground leading-relaxed">
                {expiringSoonMessage}
              </p>
            </div>
            <div className="flex gap-2 w-full pt-2">
              <button
                onClick={() => setExpiringSoonMessage(null)}
                className="btn-outline flex-1 py-3 text-sm font-bold"
              >
                {tr("Đóng", "Close")}
              </button>
              <button
                onClick={() => {
                  setExpiringSoonMessage(null);
                  handleOpenLicenseManager("packages", "ALL");
                }}
                className="btn-primary flex-1 py-3 text-sm font-bold"
              >
                {tr("Gia hạn ngay", "Renew Now")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Account Expiring Soon Alert Modal (Appears after each login when <= 3 days remain) */}
      {expiringNotice && (
        <AccountExpiringAlertModal
          info={expiringNotice}
          isOpen={showExpiringModal}
          onDismiss={handleDismissExpiringNotice}
          onOpenLicenseManager={handleOpenLicenseManager}
        />
      )}

      {/* Direct License Manager Dialog when requested from Expiring Alert */}
      {licenseManagerConfig.isOpen && (
        <LicenseManager
          variant="modal"
          initialMode={licenseManagerConfig.mode}
          defaultTargetApp={licenseManagerConfig.targetApp}
          onClose={() => setLicenseManagerConfig((prev) => ({ ...prev, isOpen: false }))}
        />
      )}
    </>
  );
}
