import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, ListPlus, Loader2, Undo2 } from "lucide-react";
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

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, setPending] = useState<{ item: BulkReadyItem; warnings: QueueCheckWarnings } | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // A pending confirmation belongs to one customer and one set of codes.
  useEffect(() => {
    setPending(null);
    setNotice(null);
  }, [activeFolder]);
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
    );
  }

  return (
    <div className="flex flex-col gap-1.5">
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
