import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Play,
  Radar,
  Square,
  X,
  XCircle,
} from "lucide-react";
import { useAppStore } from "@/core/stores/useAppStore";
import { useTranslation } from "@/core/lib/i18n";
import { formatDuration } from "@/core/lib/utils";
import {
  summarizeOverviewScan,
  type BulkOverviewErrorReason,
  type BulkOverviewItem,
} from "../features/bulk/bulkOverview";
import {
  cancelBulkOverviewScan,
  closeBulkOverviewScan,
  executeBulkOverviewPlan,
} from "../features/bulk/bulkOverviewService";

type OverviewFilter = "all" | "ready" | "errors";

function formatErrorReasonBadge(
  reason: BulkOverviewErrorReason | undefined,
  tr: (vi: string, en: string) => string
): string {
  switch (reason) {
    case "no_sheet_row":
      return tr("Không thấy trên Sheet", "Not found on Sheet");
    case "no_codes_on_sheet":
      return tr("Chưa có mã trên Sheet", "No codes on Sheet");
    case "no_valid_codes":
      return tr("Không có mã ảnh hợp lệ", "No valid photo codes");
    case "sheet_fetch_error":
      return tr("Lỗi tải Google Sheet", "Sheet fetch error");
    case "no_found_photos":
      return tr("Không khớp ảnh nào", "No matched photos");
    case "scan_error":
      return tr("Lỗi đọc thư mục", "Folder scan error");
    default:
      return tr("Có lỗi", "Has errors");
  }
}

/**
 * Modal for "Quét tổng quan" (Overview Scan) inside Lọc hàng loạt:
 * - Shows live scan progress across all unqueued customer folders
 * - Summarizes Ready folders (0 missing/duplicate errors) vs Error folders
 * - "Bắt đầu kế hoạch" queues every Ready folder (green dot) and jumps straight into the first Error folder.
 */
export function BulkOverviewScanModal() {
  const { tr } = useTranslation();
  const scan = useAppStore((s) => s.bulkOverviewScan);
  const [filter, setFilter] = useState<OverviewFilter>("all");

  const summary = useMemo(
    () => (scan ? summarizeOverviewScan(scan.items) : null),
    [scan]
  );

  const visibleItems = useMemo(() => {
    if (!scan) return [];
    if (filter === "ready") return scan.items.filter((it) => it.status === "ready");
    if (filter === "errors") return scan.items.filter((it) => it.status === "error");
    return scan.items;
  }, [scan, filter]);

  useEffect(() => {
    if (!scan) return;
    setFilter("all");
  }, [scan?.startedAt]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!scan) return;
    const isRunning = scan.status === "scanning" || scan.status === "cancelling";
    if (isRunning) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeBulkOverviewScan();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [scan]);

  if (!scan || !summary) return null;

  const isScanning = scan.status === "scanning" || scan.status === "cancelling";
  const isCancelling = scan.status === "cancelling";
  const pct =
    scan.totalFolders > 0
      ? Math.min(100, Math.round((scan.scannedCount / scan.totalFolders) * 100))
      : 0;
  const elapsedSeconds =
    scan.finishedAt != null ? Math.max(0, (scan.finishedAt - scan.startedAt) / 1000) : null;
  const hasFatalError = scan.status === "error" && Boolean(scan.fatalError);
  const canStartPlan = !isScanning && !hasFatalError && scan.items.length > 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="dlg-bulk-overview-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-background/60 backdrop-blur-sm animate-fade-in p-4"
      onMouseDown={(e) => {
        if (!isScanning && e.target === e.currentTarget) {
          closeBulkOverviewScan();
        }
      }}
    >
      <div className="bg-card w-[640px] max-w-full max-h-[86vh] rounded-2xl shadow-2xl border border-border/60 animate-scale-up flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 pt-4 pb-3 border-b border-border/60 flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                isScanning
                  ? "bg-primary/12 text-primary"
                  : hasFatalError
                    ? "bg-destructive/12 text-destructive"
                    : summary.errorCount === 0
                      ? "bg-success/12 text-success"
                      : "bg-warning/15 text-warning"
              }`}
            >
              {isScanning ? (
                <Loader2 size={18} className="animate-spin" />
              ) : hasFatalError ? (
                <XCircle size={18} strokeWidth={1.75} />
              ) : summary.errorCount === 0 ? (
                <CheckCircle2 size={18} strokeWidth={1.75} />
              ) : (
                <Radar size={18} strokeWidth={1.75} />
              )}
            </div>
            <div className="min-w-0">
              <h3 id="dlg-bulk-overview-title" className="text-sm font-semibold text-foreground">
                {isCancelling
                  ? tr("Đang dừng quét tổng quan...", "Stopping overview scan...")
                  : isScanning
                    ? tr("Đang quét tổng quan thư mục khách", "Scanning customer folders overview")
                    : hasFatalError
                      ? tr("Không thể quét tổng quan", "Unable to run overview scan")
                      : scan.status === "cancelled"
                        ? tr("Đã dừng quét tổng quan", "Overview scan stopped")
                        : tr("Kết quả quét tổng quan", "Overview scan summary")}
              </h3>
              <p className="text-[11px] text-muted-foreground mt-0.5 truncate tabular-nums">
                {isScanning && scan.currentFolderName
                  ? tr(
                      `Đang kiểm tra (${scan.scannedCount + 1}/${scan.totalFolders}): ${scan.currentFolderName}`,
                      `Checking (${scan.scannedCount + 1}/${scan.totalFolders}): ${scan.currentFolderName}`
                    )
                  : tr(
                      `Đã quét ${scan.scannedCount}/${scan.totalFolders} thư mục khách`,
                      `Scanned ${scan.scannedCount}/${scan.totalFolders} customer folders`
                    )}
                {!isScanning && elapsedSeconds !== null && ` · ${formatDuration(elapsedSeconds)}`}
                {scan.alreadyReadyCount > 0 &&
                  tr(
                    ` · ${scan.alreadyReadyCount} khách đã trong hàng đợi`,
                    ` · ${scan.alreadyReadyCount} already queued`
                  )}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isScanning}
            aria-label={tr("Đóng", "Close")}
            onClick={closeBulkOverviewScan}
            className="p-1.5 text-muted-foreground hover:text-foreground rounded-lg hover:bg-muted transition-colors cursor-pointer shrink-0 disabled:opacity-35 disabled:cursor-not-allowed"
          >
            <X size={16} />
          </button>
        </div>

        {/* Live Progress Bar */}
        {isScanning && (
          <div className="px-5 py-2.5 border-b border-border/60 bg-foreground/[0.015] space-y-1.5">
            <div className="flex items-center justify-between text-xs tabular-nums">
              <span className="text-foreground/85 font-medium">
                {tr(
                  `Tiến độ: ${scan.scannedCount}/${scan.totalFolders} thư mục`,
                  `Progress: ${scan.scannedCount}/${scan.totalFolders} folders`
                )}
              </span>
              <span className="text-primary font-semibold">{pct}%</span>
            </div>
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={scan.totalFolders}
              aria-valuenow={scan.scannedCount}
              aria-label={tr("Tiến độ quét tổng quan", "Overview scan progress")}
              className="h-1.5 w-full bg-muted rounded-full overflow-hidden"
            >
              <div
                className="h-full bg-primary rounded-full transition-[width] duration-200 ease-out"
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>
        )}

        {/* Fatal Error Banner (e.g. Google Sheet not connected / not configured) */}
        {hasFatalError && (
          <div className="m-5 p-3.5 rounded-xl border border-destructive/30 bg-destructive/[0.06] flex items-start gap-2.5">
            <AlertTriangle size={16} className="text-destructive shrink-0 mt-0.5" />
            <div className="min-w-0 space-y-1">
              <p className="text-xs font-semibold text-foreground">
                {tr("Cần thiết lập Google Sheet trước khi quét tổng quan", "Google Sheet setup required before overview scan")}
              </p>
              <p className="text-xs text-muted-foreground leading-relaxed">{scan.fatalError}</p>
            </div>
          </div>
        )}

        {/* Two Prominent Summary Cards: Ready Folders vs Error Folders */}
        {!hasFatalError && (
          <div className="grid grid-cols-2 border-b border-border/60">
            <button
              type="button"
              onClick={() => setFilter((f) => (f === "ready" ? "all" : "ready"))}
              className={`px-5 py-3.5 text-left border-r border-border/60 transition-colors cursor-pointer ${
                filter === "ready" ? "bg-success/[0.08]" : "hover:bg-foreground/[0.02]"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
                  <span className="w-2 h-2 rounded-full bg-success shrink-0 shadow-[0_0_0_2px_rgba(52,199,89,0.2)]" />
                  {tr("Thư mục sẵn sàng", "Ready folders")}
                </span>
                <span className="text-xl font-bold tabular-nums text-success leading-none">
                  {summary.readyCount}
                </span>
              </div>
              <p className="text-[11px] text-muted-foreground mt-1.5 leading-snug">
                {summary.readyCount > 0
                  ? tr(
                      `${summary.totalReadyFiles.toLocaleString()} ảnh · Không lỗi → đưa vào hàng đợi (chấm xanh)`,
                      `${summary.totalReadyFiles.toLocaleString()} photos · Error-free → auto-queued (green dot)`
                    )
                  : tr(
                      "Không có file thiếu hoặc trùng mã",
                      "Zero missing or duplicate code errors"
                    )}
              </p>
            </button>

            <button
              type="button"
              onClick={() => setFilter((f) => (f === "errors" ? "all" : "errors"))}
              className={`px-5 py-3.5 text-left transition-colors cursor-pointer ${
                filter === "errors" ? "bg-destructive/[0.07]" : "hover:bg-foreground/[0.02]"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
                  <span className="w-2 h-2 rounded-full bg-destructive shrink-0 shadow-[0_0_0_2px_rgba(255,59,48,0.18)]" />
                  {tr("Thư mục có lỗi", "Folders with errors")}
                </span>
                <span
                  className={`text-xl font-bold tabular-nums leading-none ${
                    summary.errorCount > 0 ? "text-destructive" : "text-muted-foreground"
                  }`}
                >
                  {summary.errorCount}
                </span>
              </div>
              <p className="text-[11px] text-muted-foreground mt-1.5 leading-snug">
                {summary.errorCount > 0
                  ? tr(
                      "Thiếu/trùng mã hoặc lỗi Sheet → nhảy vào quét thủ công",
                      "Missing/duplicate codes or Sheet issue → manual review"
                    )
                  : tr(
                      "Không có thư mục lỗi nào",
                      "No folders with errors"
                    )}
              </p>
            </button>
          </div>
        )}

        {/* Filter Bar */}
        {!hasFatalError && (
          <div className="px-5 py-2 flex items-center justify-between gap-2 border-b border-border/60">
            <div
              role="radiogroup"
              aria-label={tr("Lọc danh sách thư mục", "Filter folder list")}
              className="macos-segmented inline-flex items-center gap-0.5 p-0.5 rounded-[9px]"
            >
              {(
                [
                  ["all", tr(`Tất cả (${scan.items.length})`, `All (${scan.items.length})`)],
                  ["ready", tr(`Sẵn sàng (${summary.readyCount})`, `Ready (${summary.readyCount})`)],
                  ["errors", tr(`Có lỗi (${summary.errorCount})`, `Errors (${summary.errorCount})`)],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  role="radio"
                  aria-checked={filter === key}
                  onClick={() => setFilter(key)}
                  className={`h-6.5 px-2.5 rounded-[6.5px] text-xs whitespace-nowrap transition-all cursor-pointer ${
                    filter === key
                      ? "macos-segment-active"
                      : "text-foreground/75 hover:text-foreground font-medium"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {isScanning && (
              <span className="text-[11px] text-muted-foreground flex items-center gap-1.5">
                <Loader2 size={11} className="animate-spin text-primary" />
                {tr("Đang đối chiếu...", "Matching...")}
              </span>
            )}
          </div>
        )}

        {/* Folder List */}
        {!hasFatalError && (
          <ul
            className="flex-1 overflow-y-auto px-3 py-2 divide-y divide-border/50 min-h-[160px]"
            style={{ scrollbarWidth: "thin" }}
          >
            {visibleItems.length === 0 ? (
              <li className="py-10 text-center text-xs text-muted-foreground">
                {isScanning
                  ? tr("Đang tải dữ liệu từ Google Sheet và quét thư mục đầu tiên...", "Loading Google Sheet data and scanning the first folder...")
                  : filter === "ready"
                    ? tr("Chưa có thư mục nào sẵn sàng.", "No ready folders found.")
                    : filter === "errors"
                      ? tr("Không có thư mục lỗi nào — tất cả đều sẵn sàng!", "No error folders — every folder is ready!")
                      : tr("Chưa có kết quả nào.", "No scan results yet.")}
              </li>
            ) : (
              visibleItems.map((item) => <OverviewRow key={item.folderPath} item={item} />)
            )}
          </ul>
        )}

        {/* Footer */}
        <div className="px-5 py-3 border-t border-border/60 bg-muted/20 flex items-center justify-between gap-3">
          <p className="text-[11px] text-muted-foreground leading-relaxed min-w-0">
            {isScanning
              ? tr(
                  "Bạn có thể dừng giữa chừng để áp dụng kế hoạch cho các thư mục đã quét xong.",
                  "You can stop early and still apply the plan for folders already scanned."
                )
              : hasFatalError
                ? tr(
                    "Hãy kiểm tra kết nối Google Sheet trong Cấu hình Sheet rồi thử lại.",
                    "Check your Google Sheet connection in Sheet Config and try again."
                  )
                : summary.readyCount > 0 && summary.errorCount > 0
                  ? tr(
                      `Đưa & gộp gọn ${summary.readyCount} thư mục sẵn sàng (chấm xanh), chỉ hiển thị ${summary.errorCount} thư mục lỗi để bạn kiểm tra.`,
                      `Queue & collapse ${summary.readyCount} ready folder(s) (green dot), showing only ${summary.errorCount} error folder(s) for review.`
                    )
                  : summary.readyCount > 0
                    ? tr(
                        `Đưa toàn bộ ${summary.readyCount} thư mục vào hàng đợi sẵn sàng (chấm xanh).`,
                        `Add all ${summary.readyCount} folder(s) straight to the ready queue (green dot).`
                      )
                    : summary.errorCount > 0
                      ? tr(
                          `Tự động nhảy vào thư mục lỗi đầu tiên trong ${summary.errorCount} thư mục để bạn kiểm tra và đưa vào hàng đợi thủ công.`,
                          `Jump straight into the first of ${summary.errorCount} error folder(s) to review and queue manually.`
                        )
                      : ""}
          </p>

          <div className="flex items-center gap-2 shrink-0">
            {isScanning ? (
              <button
                type="button"
                disabled={isCancelling}
                onClick={() => void cancelBulkOverviewScan()}
                className="btn-macos h-8 px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Square size={11} strokeWidth={2} />
                {isCancelling ? tr("Đang dừng...", "Stopping...") : tr("Dừng quét", "Stop scan")}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={closeBulkOverviewScan}
                  className="btn-macos h-8 px-3 rounded-lg text-xs font-medium cursor-pointer"
                >
                  {tr("Đóng", "Close")}
                </button>
                {canStartPlan && (
                  <button
                    type="button"
                    autoFocus
                    onClick={executeBulkOverviewPlan}
                    className="btn-primary h-8 px-4 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Play size={12} strokeWidth={2} />
                    {tr("Bắt đầu kế hoạch", "Start plan")}
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function OverviewRow({ item }: { readonly item: BulkOverviewItem }) {
  const { tr } = useTranslation();
  const isReady = item.status === "ready";

  return (
    <li className="py-2 px-2 flex items-start gap-2.5">
      <span className="mt-0.5 shrink-0">
        {isReady ? (
          <CheckCircle2 size={14} strokeWidth={1.75} className="text-success" />
        ) : item.missingCount > 0 || item.errorReason === "scan_error" || item.errorReason === "no_sheet_row" ? (
          <XCircle size={14} strokeWidth={1.75} className="text-destructive" />
        ) : (
          <AlertTriangle size={14} strokeWidth={1.75} className="text-warning" />
        )}
      </span>

      <div className="flex-1 min-w-0">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-foreground truncate" title={item.folderPath}>
            {item.folderName}
          </span>

          <div className="flex items-center gap-1.5 shrink-0">
            {isReady ? (
              <span className="inline-flex items-center gap-1 px-1.5 h-5 rounded text-[10.5px] font-medium bg-success/10 text-success tabular-nums whitespace-nowrap">
                {tr(`Sẵn sàng · ${item.foundCount} ảnh`, `Ready · ${item.foundCount} photos`)}
              </span>
            ) : (
              <>
                {item.missingCount > 0 && (
                  <span className="inline-flex items-center px-1.5 h-5 rounded text-[10.5px] font-medium bg-destructive/10 text-destructive tabular-nums whitespace-nowrap">
                    {tr(`Thiếu ${item.missingCount} mã`, `${item.missingCount} missing`)}
                  </span>
                )}
                {item.duplicateCount > 0 && (
                  <span className="inline-flex items-center px-1.5 h-5 rounded text-[10.5px] font-medium bg-warning/15 text-warning tabular-nums whitespace-nowrap">
                    {tr(`Trùng ${item.duplicateCount} mã`, `${item.duplicateCount} duplicate`)}
                  </span>
                )}
                {item.missingCount === 0 && item.duplicateCount === 0 && (
                  <span className="inline-flex items-center px-1.5 h-5 rounded text-[10.5px] font-medium bg-destructive/10 text-destructive whitespace-nowrap">
                    {formatErrorReasonBadge(item.errorReason, tr)}
                  </span>
                )}
              </>
            )}
          </div>
        </div>

        {!isReady && (
          <p className="text-[11px] text-muted-foreground truncate mt-0.5">
            {item.missingCodes.length > 0 &&
              tr(`Sai mã: ${item.missingCodes.slice(0, 6).join(", ")}${item.missingCodes.length > 6 ? "…" : ""}`, `Missing: ${item.missingCodes.slice(0, 6).join(", ")}${item.missingCodes.length > 6 ? "…" : ""}`)}
            {item.missingCodes.length > 0 && item.duplicateCodes.length > 0 && " · "}
            {item.duplicateCodes.length > 0 &&
              tr(`Trùng: ${item.duplicateCodes.slice(0, 6).join(", ")}${item.duplicateCodes.length > 6 ? "…" : ""}`, `Duplicate: ${item.duplicateCodes.slice(0, 6).join(", ")}${item.duplicateCodes.length > 6 ? "…" : ""}`)}
            {item.missingCodes.length === 0 && item.duplicateCodes.length === 0 && (item.errorDetail || "")}
          </p>
        )}
      </div>
    </li>
  );
}
