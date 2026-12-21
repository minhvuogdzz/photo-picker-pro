import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, ListPlus, Loader2, Radar, Undo2, Zap } from "lucide-react";
import { useAppStore } from "@/core/stores/useAppStore";
import { useTranslation } from "@/core/lib/i18n";
import { getFolderName } from "@/core/lib/utils";
import { buildScanRequest } from "../features/scanner/hooks/useScanAndMatch";
import { summarizeBulkQueue, type BulkReadyItem } from "../features/bulk/bulkQueue";
import {
  checkActiveCustomerForQueue,
  commitBulkItem,
  type QueueCheckWarnings,
} from "../features/bulk/bulkFilterService";
import { runBulkOverviewScan } from "../features/bulk/bulkOverviewService";
import { autoFindService } from "../services/autoFindService";

/** Fired by the ⌘⇧↩ shortcut in the right panel. */
export const BULK_ENQUEUE_SHORTCUT_EVENT = "photo-picker:bulk-enqueue";

/**
 * Lọc hàng loạt controls above "Quét file / Lọc tất cả": "Đưa vào hàng đợi" for the checked customer,
 * the queued state of a green-dot customer, or the locked summary after "Hoàn tất quét".
 */
export function BulkQueueActions() {
  const { tr } = useTranslation();
  const activeFolder = useAppStore((s) => s.selectedInputFolders[0] ?? null);
  const readyItem = useAppStore((s) => (activeFolder ? s.bulkReadyItems[activeFolder] : undefined));
  const bulkScanCompleted = useAppStore((s) => s.bulkScanCompleted);
  const rawCodeInput = useAppStore((s) => s.rawCodeInput);
  const matchResult = useAppStore((s) => s.matchResult);
  const outputMode = useAppStore((s) => s.outputMode);
  const isAutoFinding = useAppStore((s) => s.isAutoFinding);
  const isScanFresh = useAppStore((s) => s.scannedFiles.length > 0 && s.lastScanSignature === buildScanRequest(s).signature);
  const inputFolders = useAppStore((s) => s.inputFolders);
  const bulkReadyItems = useAppStore((s) => s.bulkReadyItems);
  const removeBulkItem = useAppStore((s) => s.removeBulkItem);
  const autoFindEnabled = useAppStore((s) => s.autoFindEnabled);
  const setAutoFindEnabled = useAppStore((s) => s.setAutoFindEnabled);
  const isOverviewScanning = useAppStore(
    (s) => s.bulkOverviewScan?.status === "scanning" || s.bulkOverviewScan?.status === "cancelling"
  );

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [needsAutoFindPrompt, setNeedsAutoFindPrompt] = useState(false);
  const [pending, setPending] = useState<{ item: BulkReadyItem; warnings: QueueCheckWarnings } | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const unscannedCount = inputFolders.reduce((n, f) => (bulkReadyItems[f] ? n : n + 1), 0);

  // A pending confirmation belongs to one customer and one set of codes.
  useEffect(() => {
    setPending(null);
    setNotice(null);
  }, [activeFolder]);
  useEffect(() => {
    if (autoFindEnabled) setNeedsAutoFindPrompt(false);
  }, [autoFindEnabled]);
  useEffect(() => {
    if (pending && pending.item.rawCodeInput !== rawCodeInput) setPending(null);
  }, [pending, rawCodeInput]);
  useEffect(() => () => {
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
  }, []);

  const showNotice = useCallback((message: string) => {
    setNotice(message);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(null), 3500);
  }, []);

  const handleOverviewScanClick = useCallback(() => {
    if (isOverviewScanning || bulkScanCompleted) return;
    if (inputFolders.length === 0) {
      showNotice(tr("Hãy thêm thư mục khách vào hàng đợi trước.", "Add customer folders to the queue first."));
      return;
    }
    if (unscannedCount === 0) {
      showNotice(tr("Tất cả thư mục khách đã ở trong hàng đợi sẵn sàng.", "All customer folders are already queued."));
      return;
    }
    if (!autoFindEnabled) {
      setNeedsAutoFindPrompt(true);
      return;
    }
    setNeedsAutoFindPrompt(false);
    void runBulkOverviewScan();
  }, [isOverviewScanning, bulkScanCompleted, inputFolders.length, unscannedCount, autoFindEnabled, showNotice, tr]);

  const handleEnableAutoFindAndScan = useCallback(() => {
    setNeedsAutoFindPrompt(false);
    const currentActive = useAppStore.getState().selectedInputFolders[0] ?? null;
    if (currentActive) {
      // Prevent CenterPanel's single-customer Auto Find effect from racing with Overview Scan
      autoFindService.setActiveTargetFolder(currentActive);
    }
    setAutoFindEnabled(true);
    void runBulkOverviewScan();
  }, [setAutoFindEnabled]);

  const overviewScanButton =
    !bulkScanCompleted && inputFolders.length > 0 ? (
      <div className="flex flex-col gap-1.5">
        {needsAutoFindPrompt && !autoFindEnabled && (
          <div
            role="status"
            className="rounded-xl border border-primary/30 bg-primary/[0.06] px-3 py-2 flex flex-col gap-1.5 animate-slide-up"
          >
            <span className="text-xs font-medium text-foreground flex items-center gap-1.5">
              <Zap size={13} strokeWidth={1.75} className="text-primary shrink-0" />
              {tr("Cần bật Auto Find trước", "Auto Find required")}
            </span>
            <p className="text-[11px] text-muted-foreground leading-relaxed">
              {tr(
                "Quét tổng quan dùng Auto Find để tự động nạp mã từng khách từ Google Sheet rồi phân loại thư mục sẵn sàng và thư mục lỗi.",
                "Overview scan uses Auto Find to fetch each customer's codes from Google Sheet and split ready vs error folders."
              )}
            </p>
            <div className="flex items-center justify-end gap-1.5 pt-0.5">
              <button
                type="button"
                onClick={() => setNeedsAutoFindPrompt(false)}
                className="h-7 px-2.5 rounded-md text-xs font-medium text-foreground hover:bg-foreground/[0.07] transition-colors cursor-pointer"
              >
                {tr("Đóng", "Close")}
              </button>
              <button
                type="button"
                onClick={handleEnableAutoFindAndScan}
                className="btn-primary h-7 px-2.5 rounded-md text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
              >
                <Zap size={11} strokeWidth={2} />
                {tr("Bật Auto Find & Quét", "Enable & Scan")}
              </button>
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={handleOverviewScanClick}
          disabled={isOverviewScanning || unscannedCount === 0}
          title={
            unscannedCount === 0
              ? tr("Tất cả thư mục khách đã sẵn sàng trong hàng đợi", "All customer folders are already queued")
              : !autoFindEnabled
                ? tr(
                    "Bật Auto Find trước để Quét tổng quan toàn bộ thư mục khách",
                    "Turn on Auto Find first to run Overview Scan across all customer folders"
                  )
                : tr(
                    "Quét toàn bộ thư mục khách chưa lọc bằng Auto Find: thư mục không lỗi tự động vào hàng đợi (chấm xanh), thư mục có lỗi nhảy vào kiểm tra thủ công",
                    "Scan all unqueued customer folders using Auto Find: error-free folders are auto-queued (green dot), error folders open for manual review"
                  )
          }
          className="btn-macos w-full h-8.5 rounded-full text-xs font-medium flex justify-center items-center gap-1.5 transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
        >
          {isOverviewScanning ? (
            <Loader2 size={13} className="animate-spin text-primary" />
          ) : (
            <Radar size={13} strokeWidth={1.75} className={autoFindEnabled ? "text-primary" : "text-muted-foreground"} />
          )}
          <span>{tr("Quét tổng quan", "Overview scan")}</span>
          {unscannedCount > 0 && (
            <span className="px-1.5 py-0.2 rounded-full bg-secondary text-[10.5px] font-medium text-muted-foreground tabular-nums">
              {unscannedCount}
            </span>
          )}
        </button>
      </div>
    ) : null;

  const canEnqueue =
    !bulkScanCompleted && !readyItem && !busy && !isAutoFinding && isScanFresh && (matchResult?.found_count ?? 0) > 0;

  const handleEnqueue = useCallback(async () => {
    if (!canEnqueue) return;
    setBusy(true);
    try {
      const check = await checkActiveCustomerForQueue();
      if (check.status === "error") {
        showNotice(check.message);
      } else if (check.warnings) {
        setPending({ item: check.item, warnings: check.warnings });
      } else {
        commitBulkItem(check.item);
      }
    } catch (err) {
      showNotice(String(err));
    } finally {
      setBusy(false);
    }
  }, [canEnqueue, showNotice]);

  useEffect(() => {
    const onShortcut = () => void handleEnqueue();
    window.addEventListener(BULK_ENQUEUE_SHORTCUT_EVENT, onShortcut);
    return () => window.removeEventListener(BULK_ENQUEUE_SHORTCUT_EVENT, onShortcut);
  }, [handleEnqueue]);

  if (bulkScanCompleted) {
    const summary = summarizeBulkQueue(inputFolders, bulkReadyItems);
    const sameName = outputMode === "Folder" ? summary.sameNameGroups : [];
    return (
      <div className="rounded-xl border border-success/30 bg-success/[0.06] px-3 py-2 flex flex-col gap-1 animate-fade-in">
        <span className="text-xs font-medium text-foreground flex items-center gap-1.5">
          <CheckCircle2 size={13} strokeWidth={1.75} className="text-success shrink-0" />
          {tr(
            `Đã chốt ${summary.readyCount} khách · ${summary.fileCount} file`,
            `${summary.readyCount} customers locked · ${summary.fileCount} files`
          )}
        </span>
        {summary.customersWithMissing > 0 && (
          <span className="text-[11px] text-warning">
            {tr(
              `${summary.customersWithMissing} khách còn thiếu mã (vẫn lọc phần đã khớp)`,
              `${summary.customersWithMissing} customers still have missing codes (matched photos are still copied)`
            )}
          </span>
        )}
        {sameName.length > 0 && (
          <span className="text-[11px] text-warning">
            {tr(
              `${sameName.length} nhóm khách trùng tên thư mục: ảnh trùng tên sẽ được bỏ qua để không ghi đè`,
              `${sameName.length} groups of customers share a folder name: files with the same name are skipped, not overwritten`
            )}
          </span>
        )}
        <span className="text-[11px] text-muted-foreground">
          {tr("Bấm Lọc tất cả để bắt đầu.", "Press Filter all to start.")}
        </span>
      </div>
    );
  }

  if (readyItem) {
    const codesEdited = readyItem.rawCodeInput !== rawCodeInput;
    return (
      <div className="flex flex-col gap-1.5">
        {overviewScanButton}
        <div className="rounded-xl border border-success/30 bg-success/[0.06] px-3 py-2 flex flex-col gap-1.5 animate-fade-in">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-foreground flex items-center gap-1.5 min-w-0">
              <span className="w-2 h-2 rounded-full bg-success shrink-0" />
              <span className="truncate">
                {tr(`Đã trong hàng đợi · ${readyItem.fileCount} file`, `Queued · ${readyItem.fileCount} files`)}
              </span>
            </span>
            <button
              type="button"
              onClick={() => activeFolder && removeBulkItem(activeFolder)}
              className="h-6.5 px-2 rounded-md text-[11px] font-medium text-muted-foreground hover:text-foreground hover:bg-foreground/[0.07] inline-flex items-center gap-1 transition-colors shrink-0"
              title={tr("Bỏ chấm xanh để quét lại khách này", "Remove the green dot to rescan this customer")}
            >
              <Undo2 size={12} strokeWidth={1.75} />
              {tr("Bỏ khỏi hàng đợi", "Unqueue")}
            </button>
          </div>
          {codesEdited ? (
            <span className="text-[11px] text-warning">
              {tr(
                "Mã đã sửa: bấm Quét file rồi Đưa vào hàng đợi lại để áp dụng.",
                "Codes edited: press Scan, then queue again to apply."
              )}
            </span>
          ) : readyItem.missingCount > 0 ? (
            <span className="text-[11px] text-warning">
              {tr(`Thiếu ${readyItem.missingCount} mã: ${readyItem.missingCodes.join(", ")}`, `${readyItem.missingCount} missing: ${readyItem.missingCodes.join(", ")}`)}
            </span>
          ) : null}
        </div>
        {notice && (
          <p role="status" className="text-[11px] text-warning text-center animate-fade-in">
            {notice}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1.5">
      {overviewScanButton}
      {pending && (
        <div
          role="alertdialog"
          aria-label={tr("Xác nhận đưa vào hàng đợi", "Confirm queueing")}
          className="rounded-xl border border-warning/35 bg-warning/[0.08] px-3 py-2 flex flex-col gap-1.5 animate-slide-up"
        >
          <span className="text-xs font-medium text-foreground flex items-center gap-1.5">
            <AlertTriangle size={13} strokeWidth={1.75} className="text-warning shrink-0" />
            {tr("Kiểm tra trước khi đưa vào", "Check before queueing")}
          </span>
          {pending.warnings.missingCodes.length > 0 && (
            <span className="text-[11px] text-foreground/85 break-words">
              {tr(
                `Còn ${pending.warnings.missingCodes.length} mã chưa thấy ảnh: ${pending.warnings.missingCodes.join(", ")}`,
                `${pending.warnings.missingCodes.length} codes have no photo: ${pending.warnings.missingCodes.join(", ")}`
              )}
            </span>
          )}
          {pending.warnings.sameNameFolders.length > 0 && (
            <span className="text-[11px] text-foreground/85 break-words">
              {tr(
                `Trùng tên thư mục với ${pending.warnings.sameNameFolders.map(getFolderName).join(", ")} đã trong hàng đợi: ảnh sẽ vào chung một thư mục, file trùng tên được bỏ qua.`,
                `Same folder name as ${pending.warnings.sameNameFolders.map(getFolderName).join(", ")} already queued: photos share one folder and same-name files are skipped.`
              )}
            </span>
          )}
          <div className="flex items-center justify-end gap-1.5 pt-0.5">
            <button
              type="button"
              onClick={() => setPending(null)}
              className="h-7 px-2.5 rounded-md text-xs font-medium text-foreground hover:bg-foreground/[0.07] transition-colors"
            >
              {tr("Huỷ", "Cancel")}
            </button>
            <button
              type="button"
              autoFocus
              onClick={() => {
                const item = pending.item;
                setPending(null);
                commitBulkItem(item);
              }}
              className="btn-primary h-7 px-2.5 rounded-md text-xs font-medium"
            >
              {tr("Vẫn đưa vào", "Queue anyway")}
            </button>
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={() => void handleEnqueue()}
        disabled={!canEnqueue || pending !== null}
        title={
          !activeFolder
            ? tr("Chọn một khách trong hàng đợi", "Select a customer in the queue")
            : !isScanFresh || !matchResult
              ? tr("Quét file cho khách này trước", "Scan this customer first")
              : matchResult.found_count === 0
                ? tr("Chưa có ảnh nào khớp mã", "No photos match yet")
                : tr("Đưa khách này vào hàng đợi lọc và chuyển sang khách kế (⌘⇧↩)", "Queue this customer and move to the next one (⌘⇧↩)")
        }
        className="btn-primary w-full h-9 rounded-full text-sm flex justify-center items-center gap-1.5 transition-all disabled:opacity-45 disabled:cursor-not-allowed"
      >
        {busy ? <Loader2 size={14} className="animate-spin" /> : <ListPlus size={14} strokeWidth={1.75} />}
        {tr("Đưa vào hàng đợi", "Add to queue")}
        {canEnqueue && matchResult && (
          <span className="text-xs font-normal opacity-80 tabular-nums">
            {tr(`· ${matchResult.found_count} ảnh`, `· ${matchResult.found_count} photos`)}
          </span>
        )}
      </button>

      {notice && (
        <p role="status" className="text-[11px] text-warning text-center animate-fade-in">
          {notice}
        </p>
      )}
    </div>
  );
}
