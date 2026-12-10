import { Gauge, Layers, Loader2, Square, Timer } from "lucide-react";
import { useAppStore } from "@/core/stores/useAppStore";
import { useTranslation } from "@/core/lib/i18n";
import { formatDuration } from "@/core/lib/utils";
import { cancelBulkFilter } from "../features/bulk/bulkFilterService";

function percent(done: number, total: number): number {
  if (total <= 0) return 0;
  return Math.min(100, (done / total) * 100);
}

/** Two-line progress of "Lọc tất cả": files copied, then customer folders finished. */
export function BulkProgressPopup() {
  const { tr } = useTranslation();
  const run = useAppStore((s) => s.bulkRun);
  if (!run) return null;

  const p = run.progress;
  const preparing = p.stage === "preparing";
  const cancelling = run.status === "cancelling";
  const filePct = percent(p.filesDone, p.filesTotal);
  const folderPct = percent(p.foldersDone, p.foldersTotal);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="dlg-bulk-progress-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-background/60 backdrop-blur-sm animate-fade-in"
    >
      <div className="bg-card w-[380px] max-w-[calc(100vw-32px)] rounded-2xl p-5 shadow-2xl border border-border/50 animate-scale-up flex flex-col gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
            {preparing ? (
              <Loader2 className="w-5 h-5 text-primary animate-spin" />
            ) : (
              <Layers className="w-5 h-5 text-primary" strokeWidth={1.75} />
            )}
          </div>
          <div className="flex-1 min-w-0">
            <h3 id="dlg-bulk-progress-title" className="font-semibold text-sm text-foreground">
              {cancelling
                ? tr("Đang dừng...", "Stopping...")
                : preparing
                  ? tr("Đang chuẩn bị danh sách khách...", "Preparing customers...")
                  : tr("Đang lọc hàng loạt", "Bulk filtering")}
            </h3>
            <p className="text-xs text-muted-foreground mt-0.5 truncate">
              {p.currentFolderName
                ? tr(`Đang xử lý: ${p.currentFolderName}`, `Working on: ${p.currentFolderName}`)
                : tr("Ảnh vào thư mục riêng của từng khách", "Photos go to each customer's own folder")}
            </p>
          </div>
        </div>

        <div className="flex flex-col gap-3" aria-live="polite">
          {!preparing && (
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs tabular-nums">
                <span className="font-medium text-foreground">
                  {tr(
                    `Đã lọc ${p.filesDone.toLocaleString()}/${p.filesTotal.toLocaleString()} file`,
                    `Copied ${p.filesDone.toLocaleString()}/${p.filesTotal.toLocaleString()} files`
                  )}
                </span>
                <span className="text-primary font-medium">{filePct.toFixed(0)}%</span>
              </div>
              <div
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={p.filesTotal}
                aria-valuenow={p.filesDone}
                aria-label={tr("Tiến độ file", "File progress")}
                className="h-1.5 w-full bg-muted rounded-full overflow-hidden"
              >
                <div className="h-full bg-primary rounded-full transition-[width] duration-200 ease-out" style={{ width: `${filePct}%` }} />
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <div className="flex justify-between text-xs tabular-nums">
              <span className="text-foreground/85">
                {preparing
                  ? tr(`Đã chuẩn bị ${p.foldersDone}/${p.foldersTotal} khách`, `Prepared ${p.foldersDone}/${p.foldersTotal} customers`)
                  : tr(`${p.foldersDone}/${p.foldersTotal} thư mục khách`, `${p.foldersDone}/${p.foldersTotal} customer folders`)}
              </span>
              <span className="text-muted-foreground">{folderPct.toFixed(0)}%</span>
            </div>
            <div
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={p.foldersTotal}
              aria-valuenow={p.foldersDone}
              aria-label={tr("Tiến độ thư mục", "Folder progress")}
              className="h-1 w-full bg-muted rounded-full overflow-hidden"
            >
              <div className="h-full bg-success rounded-full transition-[width] duration-200 ease-out" style={{ width: `${folderPct}%` }} />
            </div>
          </div>

          {!preparing && (p.filesPerSecond || (p.etaSeconds != null && p.etaSeconds > 0)) && (
            <div className="flex items-center justify-end gap-3 text-[11px] text-muted-foreground tabular-nums">
              {p.filesPerSecond != null && (
                <span className="flex items-center gap-1">
                  <Gauge size={11} />
                  {tr(`${p.filesPerSecond.toFixed(0)} file/giây`, `${p.filesPerSecond.toFixed(0)} files/s`)}
                </span>
              )}
              {p.etaSeconds != null && p.etaSeconds > 0 && (
                <span className="flex items-center gap-1">
                  <Timer size={11} />
                  {tr(`còn ${formatDuration(p.etaSeconds)}`, `${formatDuration(p.etaSeconds)} left`)}
                </span>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-2">
          <p className="text-[11px] text-muted-foreground leading-relaxed">
            {tr("Dừng giữa chừng: khách chưa xong vẫn giữ chấm xanh.", "If you stop, unfinished customers keep their green dot.")}
          </p>
          <button
            type="button"
            onClick={() => void cancelBulkFilter()}
            disabled={cancelling}
            className="btn-macos h-8 px-3 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 shrink-0 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Square size={11} strokeWidth={2} />
            {cancelling ? tr("Đang dừng", "Stopping") : tr("Dừng", "Stop")}
          </button>
        </div>
      </div>
    </div>
  );
}
