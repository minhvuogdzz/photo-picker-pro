import { useState } from "react";
import { Cloud, X } from "lucide-react";
import { useAvailabilityStore } from "@/core/stores/useAvailabilityStore";
import { useTranslation } from "@/core/lib/i18n";

/**
 * Small persistent pill shown while API traffic goes to the Render backup server.
 * Disappears on its own when the app switches back to the main server.
 */
export function BackupServerBanner() {
  const activeServer = useAvailabilityStore((s) => s.activeServer);
  const fallbackUrl = useAvailabilityStore((s) => s.fallbackUrl);
  const [expanded, setExpanded] = useState(false);
  const { tr } = useTranslation();

  if (activeServer !== "fallback" || !fallbackUrl) return null;

  return (
    <div className="fixed bottom-4 left-4 z-[9000] max-w-sm text-xs animate-fade-in" role="status" aria-live="polite">
      {expanded ? (
        <div className="rounded-xl border border-amber-500/30 bg-slate-900/95 text-slate-200 shadow-xl backdrop-blur p-3 space-y-2">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold text-amber-300">
              <Cloud className="w-4 h-4 shrink-0" />
              <span>{tr("Đang dùng máy chủ dự phòng", "Using the backup server")}</span>
            </div>
            <button
              onClick={() => setExpanded(false)}
              className="text-slate-400 hover:text-slate-200 cursor-pointer"
              aria-label={tr("Thu gọn", "Collapse")}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <p className="text-slate-300 leading-relaxed">
            {tr(
              "Máy chủ chính đang gặp sự cố. Đăng ký tài khoản mới, thanh toán và đồng bộ thời gian thực tạm thời chưa dùng được. Ứng dụng sẽ tự quay về máy chủ chính khi khôi phục.",
              "The main server is having problems. New sign-ups, payments and real-time sync are temporarily unavailable. The app switches back automatically once it recovers."
            )}
          </p>
        </div>
      ) : (
        <button
          onClick={() => setExpanded(true)}
          className="flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-slate-900/90 px-3 py-1.5 font-medium text-amber-300 shadow-lg backdrop-blur hover:bg-slate-800 cursor-pointer"
        >
          <span className="relative flex h-2 w-2">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75" />
            <span className="relative inline-flex rounded-full h-2 w-2 bg-amber-500" />
          </span>
          <span>{tr("Máy chủ dự phòng", "Backup server")}</span>
        </button>
      )}
    </div>
  );
}
