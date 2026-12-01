import { useState } from "react";
import { ChevronDown, Cloud } from "lucide-react";
import { useAvailabilityStore } from "@/core/stores/useAvailabilityStore";
import { useAuthStore } from "@/core/stores/useAuthStore";
import { useTranslation } from "@/core/lib/i18n";

/** True while API traffic goes to the backup server. */
function useOnBackupServer(): boolean {
  const activeServer = useAvailabilityStore((s) => s.activeServer);
  const fallbackUrl = useAvailabilityStore((s) => s.fallbackUrl);
  return activeServer === "fallback" && Boolean(fallbackUrl);
}

function useBackupServerTexts() {
  const { tr } = useTranslation();
  return {
    label: tr("Máy chủ dự phòng", "Backup server"),
    title: tr("Đang dùng máy chủ dự phòng", "Using the backup server"),
    description: tr(
      "Máy chủ chính đang gặp sự cố. Đăng ký tài khoản mới, thanh toán và đồng bộ thời gian thực tạm thời chưa dùng được. Ứng dụng sẽ tự quay về máy chủ chính khi khôi phục.",
      "The main server is having problems. New sign-ups, payments and real-time sync are temporarily unavailable. The app switches back automatically once it recovers."
    ),
  };
}

function PulseDot() {
  return (
    <span className="relative flex h-2 w-2 shrink-0">
      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-warning opacity-75" />
      <span className="relative inline-flex rounded-full h-2 w-2 bg-warning" />
    </span>
  );
}

/**
 * Backup-server indicator inside the sidebar footer (signed-in app shell), so it never
 * covers the account row. Collapsed sidebar → icon with tooltip.
 */
export function BackupServerSidebarIndicator({ collapsed }: { readonly collapsed: boolean }) {
  const onBackup = useOnBackupServer();
  const [expanded, setExpanded] = useState(false);
  const { label, title, description } = useBackupServerTexts();

  if (!onBackup) return null;

  if (collapsed) {
    return (
      <div
        role="status"
        className="relative w-9 h-9 rounded-[10px] flex items-center justify-center text-warning bg-warning/10"
        title={`${title}. ${description}`}
        aria-label={title}
      >
        <Cloud size={16} strokeWidth={1.75} />
        <span className="absolute top-1.5 right-1.5">
          <PulseDot />
        </span>
      </div>
    );
  }

  return (
    <div role="status" aria-live="polite" className="rounded-[10px] border border-warning/25 bg-warning/[0.06]">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="w-full h-8 px-2.5 flex items-center gap-2.5 text-[12.5px] font-medium text-warning cursor-pointer"
        title={title}
      >
        <PulseDot />
        <span className="truncate flex-1 text-left">{label}</span>
        <ChevronDown
          size={13}
          strokeWidth={1.75}
          className={`shrink-0 opacity-70 transition-transform ${expanded ? "rotate-180" : ""}`}
        />
      </button>
      {expanded && (
        <p className="px-2.5 pb-2.5 text-[11.5px] leading-relaxed text-muted-foreground">{description}</p>
      )}
    </div>
  );
}

/**
 * Floating indicator for screens without the app shell (login screen while signed out).
 * Signed-in users see BackupServerSidebarIndicator instead.
 */
export function BackupServerBanner() {
  const onBackup = useOnBackupServer();
  const signedIn = useAuthStore((s) => Boolean(s.session));
  const [expanded, setExpanded] = useState(false);
  const { label, title, description } = useBackupServerTexts();
  const { tr } = useTranslation();

  if (!onBackup || signedIn) return null;

  return (
    <div
      className="fixed top-4 left-1/2 -translate-x-1/2 z-[9000] w-max max-w-sm text-xs animate-fade-in"
      role="status"
      aria-live="polite"
    >
      {expanded ? (
        <div className="rounded-xl border border-warning/30 bg-background/95 text-foreground shadow-xl backdrop-blur p-3 space-y-1.5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 font-semibold text-warning">
              <Cloud className="w-4 h-4 shrink-0" />
              <span>{title}</span>
            </div>
            <button
              type="button"
              onClick={() => setExpanded(false)}
              className="text-muted-foreground hover:text-foreground cursor-pointer"
              aria-label={tr("Thu gọn", "Collapse")}
            >
              <ChevronDown className="w-3.5 h-3.5 rotate-180" />
            </button>
          </div>
          <p className="text-muted-foreground leading-relaxed">{description}</p>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setExpanded(true)}
          className="flex items-center gap-1.5 rounded-full border border-warning/30 bg-background/90 px-3 py-1.5 font-medium text-warning shadow-lg backdrop-blur hover:bg-background cursor-pointer"
          title={title}
        >
          <PulseDot />
          <span>{label}</span>
        </button>
      )}
    </div>
  );
}
