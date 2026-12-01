import { useState, useEffect, useRef } from "react";
import { useAvailabilityStore } from "@/core/stores/useAvailabilityStore";
import { useAuthStore } from "@/core/stores/useAuthStore";
import { availabilityService } from "@/core/services/availabilityService";
import { canSessionWorkOffline, validateSubscription } from "@/core/services/authApi";
import { canOfferFallbackSwitch } from "@/core/services/serverRouting";
import { useTranslation } from "@/core/lib/i18n";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  Server,
  RefreshCw,
  ExternalLink,
  ShieldCheck,
  CheckCircle2,
  Clock,
  ArrowRight,
  Info,
  Cloud,
  AlertTriangle,
} from "lucide-react";

interface MaintenanceScreenProps {
  readonly onContinueOffline?: () => void;
}

export function MaintenanceScreen({ onContinueOffline }: MaintenanceScreenProps) {
  const state = useAvailabilityStore((s) => s.state);
  const info = useAvailabilityStore((s) => s.maintenanceInfo);
  const nextRetryCountdown = useAvailabilityStore((s) => s.nextRetryCountdown);
  const isManualChecking = useAvailabilityStore((s) => s.isManualChecking);
  const setOfflineBypass = useAvailabilityStore((s) => s.setOfflineBypass);
  const activeServer = useAvailabilityStore((s) => s.activeServer);
  const fallbackUrl = useAvailabilityStore((s) => s.fallbackUrl);
  const session = useAuthStore((s) => s.session);
  const { tr } = useTranslation();

  const [feedbackMessage, setFeedbackMessage] = useState<string | null>(null);
  const [canWorkOffline, setCanWorkOffline] = useState<boolean>(false);
  const [showFallbackConfirm, setShowFallbackConfirm] = useState(false);
  const [isSwitching, setIsSwitching] = useState(false);
  const canSwitchToFallback = canOfferFallbackSwitch({
    state,
    activeServer,
    fallbackUrl,
  });
  const feedbackTimerRef = useRef<NodeJS.Timeout | null>(null);

  // Rigorously verify offline licensing: active status, future expiry, and 7-day grace period
  useEffect(() => {
    let isMounted = true;
    canSessionWorkOffline(session).then((permitted) => {
      if (isMounted) {
        setCanWorkOffline(permitted);
      }
    });
    return () => {
      isMounted = false;
    };
  }, [session]);

  // Clean up timers on unmount
  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) {
        clearTimeout(feedbackTimerRef.current);
      }
    };
  }, []);

  const handleRetry = async () => {
    setFeedbackMessage(null);
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);

    const triggered = await availabilityService.manualRetry();
    if (!triggered) {
      setFeedbackMessage(tr("Vui lòng đợi vài giây trước khi thử lại...", "Please wait a few seconds before trying again..."));
      feedbackTimerRef.current = setTimeout(() => setFeedbackMessage(null), 3000);
    }
  };

  const handleContinueOffline = () => {
    setOfflineBypass(true);
    if (onContinueOffline) {
      onContinueOffline();
    }
  };

  const handleSwitchToFallback = async () => {
    setFeedbackMessage(null);
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
    setIsSwitching(true);
    try {
      const switched = await availabilityService.switchToFallback();
      if (!switched) {
        setFeedbackMessage(
          tr(
            "Máy chủ dự phòng hiện cũng không phản hồi. Vui lòng thử lại sau ít phút hoặc liên hệ hỗ trợ.",
            "The backup server is not responding either. Please try again in a few minutes or contact support."
          )
        );
        feedbackTimerRef.current = setTimeout(() => setFeedbackMessage(null), 6000);
        return;
      }
      // Signed-in users: refresh the session against the backup so the app leaves offline mode.
      const currentSession = useAuthStore.getState().session;
      if (currentSession) {
        try {
          const updated = await validateSubscription(currentSession);
          useAuthStore.getState().setSession(updated);
          useAuthStore.getState().setOffline(false);
        } catch {
          // The in-app session heartbeat retries and handles expired sessions.
        }
      }
    } finally {
      setIsSwitching(false);
    }
  };

  const handleOpenSupport = async () => {
    const url = info?.supportUrl || "https://mvd.vn";
    try {
      await openUrl(url);
    } catch {
      window.open(url, "_blank");
    }
  };

  const title = info?.title || tr("Phần mềm đang được bảo trì", "Software Under Maintenance");
  const message =
    info?.message ||
    tr(
      "Hệ thống đang được nâng cấp máy chủ để hoạt động ổn định và mượt mà hơn. Các tính năng trực tuyến sẽ sớm quay trở lại. Dữ liệu và tài khoản của bạn vẫn được bảo toàn.",
      "Our servers are undergoing maintenance to improve stability and performance. Online features will be back shortly. Your data and account remain safe."
    );

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="dlg-MaintenanceScreen-1" className="fixed inset-0 z-[99999] flex items-center justify-center bg-slate-950/95 backdrop-blur-xl text-white select-none animate-fade-in p-6">
      {/* Subtle radial ambient background glow */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div className="absolute -top-[20%] -left-[10%] w-[60vw] h-[60vw] rounded-full bg-blue-600/10 blur-[120px]" />
        <div className="absolute -bottom-[20%] -right-[10%] w-[60vw] h-[60vw] rounded-full bg-indigo-600/10 blur-[120px]" />
      </div>

      {/* Main card panel */}
      <div className="relative w-full max-w-lg rounded-2xl border border-white/10 bg-slate-900/80 p-8 shadow-2xl backdrop-blur-2xl text-center space-y-6 animate-scale-in">
        {/* Brand & Status Icon */}
        <div className="relative mx-auto w-20 h-20 flex items-center justify-center">
          {/* Pulsing halo */}
          <div className="absolute inset-0 rounded-full bg-blue-500/20 animate-ping opacity-75" />
          <div className="relative w-16 h-16 rounded-2xl bg-gradient-to-tr from-blue-600 to-indigo-500 flex items-center justify-center shadow-lg shadow-blue-500/30 border border-white/20">
            <Server className="w-8 h-8 text-white" />
          </div>
        </div>

        {/* Header content */}
        <div className="space-y-3">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-blue-500/10 text-blue-400 border border-blue-500/20">
            <Info className="w-3.5 h-3.5" />
            <span>{tr("Thông báo hệ thống", "System Notice")}</span>
          </div>
          <h1 id="dlg-MaintenanceScreen-1" className="text-2xl font-bold tracking-tight text-white sm:text-3xl">
            {title}
          </h1>
          <p className="text-sm text-slate-300 leading-relaxed max-w-md mx-auto">
            {message}
          </p>
        </div>

        {/* Assurances badge container */}
        <div className="grid grid-cols-2 gap-3 py-1 text-left">
          <div className="flex items-center gap-2.5 p-3 rounded-xl bg-white/[0.04] border border-white/5">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <div className="text-xs">
              <span className="font-semibold text-slate-200 block">
                {tr("Dữ liệu an toàn", "Data Safe")}
              </span>
              <span className="text-slate-400">{tr("Không cần đăng nhập lại", "No re-login required")}</span>
            </div>
          </div>
          <div className="flex items-center gap-2.5 p-3 rounded-xl bg-white/[0.04] border border-white/5">
            <ShieldCheck className="w-4 h-4 text-blue-400 shrink-0" />
            <div className="text-xs">
              <span className="font-semibold text-slate-200 block">
                {tr("Bản quyền lưu giữ", "License Preserved")}
              </span>
              <span className="text-slate-400">{tr("Tự động kết nối lại", "Auto-reconnecting")}</span>
            </div>
          </div>
        </div>

        {/* Dynamic status & countdown indicator */}
        <div className="p-3.5 rounded-xl bg-slate-950/60 border border-white/5 flex items-center justify-between text-xs text-slate-400">
          <div className="flex items-center gap-2">
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75"></span>
              <span className="relative inline-flex rounded-full h-2 w-2 bg-amber-500"></span>
            </span>
            <span>
              {isManualChecking
                ? tr("Đang kiểm tra máy chủ...", "Checking server status...")
                : tr("Tự động kiểm tra lại kết nối...", "Auto-rechecking connection...")}
            </span>
          </div>
          {nextRetryCountdown > 0 && !isManualChecking && (
            <div className="flex items-center gap-1 font-mono text-slate-300">
              <Clock className="w-3.5 h-3.5 text-slate-400" />
              <span>{nextRetryCountdown}s</span>
            </div>
          )}
        </div>

        {feedbackMessage && (
          <p className="text-xs text-amber-400 animate-fade-in">
            {feedbackMessage}
          </p>
        )}

        {/* Action Buttons */}
        <div className="space-y-2.5 pt-2">
          <button
            onClick={handleRetry}
            disabled={isManualChecking}
            className="w-full h-11 px-4 rounded-xl font-semibold text-sm bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white shadow-lg shadow-blue-600/25 transition-all flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed"
          >
            <RefreshCw
              className={`w-4 h-4 ${isManualChecking ? "animate-spin" : ""}`}
            />
            <span>{isManualChecking ? tr("Đang kết nối...", "Connecting...") : tr("Thử lại ngay", "Retry Now")}</span>
          </button>

          {canSwitchToFallback && !showFallbackConfirm && (
            <button
              onClick={() => setShowFallbackConfirm(true)}
              className="w-full h-11 px-4 rounded-xl font-semibold text-sm bg-emerald-600/90 hover:bg-emerald-500 text-white shadow-lg shadow-emerald-600/20 transition-all flex items-center justify-center gap-2 cursor-pointer"
            >
              <Cloud className="w-4 h-4" />
              <span>{tr("Chuyển sang máy chủ dự phòng", "Switch to Backup Server")}</span>
            </button>
          )}

          {canSwitchToFallback && showFallbackConfirm && (
            <div className="text-left rounded-xl border border-amber-500/30 bg-amber-500/[0.07] p-4 space-y-3 animate-fade-in">
              <div className="flex items-center gap-2 text-amber-300 text-sm font-semibold">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{tr("Máy chủ dự phòng có giới hạn", "The backup server has limits")}</span>
              </div>
              <p className="text-xs text-slate-300 leading-relaxed">
                {tr(
                  "Máy chủ dự phòng chỉ dùng tạm để bạn đăng nhập và tiếp tục làm việc trong lúc máy chủ chính được khắc phục. Tài khoản và bản quyền vẫn giữ nguyên.",
                  "The backup server is a temporary way to sign in and keep working while the main server is being fixed. Your account and license stay the same."
                )}
              </p>
              <ul className="text-xs text-slate-400 space-y-1.5 list-disc pl-4">
                <li>{tr("Chỉ tài khoản đã đăng ký mới đăng nhập được; tạm thời không nhận đăng ký tài khoản mới.", "Only existing accounts can sign in; new sign-ups are paused for now.")}</li>
                <li>{tr("Tạm thời chưa thể thanh toán hay gia hạn gói.", "Payments and plan renewals are paused for now.")}</li>
                <li>{tr("Không có đồng bộ thời gian thực (thông báo tức thời, đăng xuất từ xa).", "No real-time sync (instant notifications, remote sign-out).")}</li>
                <li>{tr("Ứng dụng tự quay về máy chủ chính ngay khi máy chủ chính hoạt động lại.", "The app returns to the main server automatically as soon as it is back.")}</li>
              </ul>
              <div className="flex gap-2 pt-1">
                <button
                  onClick={() => setShowFallbackConfirm(false)}
                  disabled={isSwitching}
                  className="flex-1 h-10 rounded-lg text-xs font-semibold bg-white/10 hover:bg-white/15 text-slate-200 border border-white/10 transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {tr("Huỷ", "Cancel")}
                </button>
                <button
                  onClick={handleSwitchToFallback}
                  disabled={isSwitching}
                  className="flex-[2] h-10 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  {isSwitching ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Cloud className="w-3.5 h-3.5" />}
                  <span>
                    {isSwitching
                      ? tr("Đang khởi động máy chủ dự phòng (có thể mất tới 1 phút)...", "Starting the backup server (may take up to a minute)...")
                      : tr("Tôi hiểu, chuyển máy chủ", "I understand, switch server")}
                  </span>
                </button>
              </div>
            </div>
          )}

          {canWorkOffline && (
            <button
              onClick={handleContinueOffline}
              className="w-full h-11 px-4 rounded-xl font-semibold text-sm bg-white/10 hover:bg-white/15 text-slate-200 border border-white/10 transition-all flex items-center justify-center gap-2 cursor-pointer"
            >
              <span>{tr("Tiếp tục làm việc ngoại tuyến", "Continue Working Offline")}</span>
              <ArrowRight className="w-4 h-4 text-slate-400" />
            </button>
          )}

          <button
            onClick={handleOpenSupport}
            className="w-full py-2 text-xs font-medium text-slate-400 hover:text-slate-200 transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <span>{tr("Liên hệ hỗ trợ kỹ thuật", "Contact Technical Support")}</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
