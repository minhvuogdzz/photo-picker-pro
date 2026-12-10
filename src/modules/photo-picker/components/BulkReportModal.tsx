import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  CircleSlash,
  Clipboard,
  ClipboardCheck,
  FileSpreadsheet,
  FolderOpen,
  Loader2,
  X,
  XCircle,
} from "lucide-react";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { useAppStore } from "@/core/stores/useAppStore";
import { useTranslation } from "@/core/lib/i18n";
import { formatDuration } from "@/core/lib/utils";
import {
  bulkReportTotals,
  formatBulkReportText,
  type BulkReportRow,
  type BulkSheetState,
} from "../features/bulk/bulkQueue";

type RowFilter = "all" | "issues";

function hasIssue(row: BulkReportRow): boolean {
  return row.status !== "done" || row.missingCodes.length > 0 || row.sheetState === "error";
}

/** Report shown after "Lọc tất cả": totals, then one line per customer. Sheet updates fill in live. */
export function BulkReportModal() {
  const { tr } = useTranslation();
  const report = useAppStore((s) => s.bulkReport);
  const setBulkReport = useAppStore((s) => s.setBulkReport);
  const [filter, setFilter] = useState<RowFilter>("all");
  const [copied, setCopied] = useState(false);

  const totals = useMemo(() => (report ? bulkReportTotals(report.rows) : null), [report]);
  const issueCount = useMemo(() => (report ? report.rows.filter(hasIssue).length : 0), [report]);
  const rows = useMemo(
    () => (report ? (filter === "issues" ? report.rows.filter(hasIssue) : report.rows) : []),
    [report, filter]
  );

  useEffect(() => {
    if (!report) return;
    setFilter(report.rows.some((r) => r.status !== "done") ? "issues" : "all");
    setCopied(false);
  }, [report?.startedAt]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!report) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setBulkReport(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [report, setBulkReport]);

  if (!report || !totals) return null;

  const sheetsPending = report.rows.some((r) => r.sheetState === "pending" || r.sheetState === "updating");
  const elapsed = Math.max(0, (report.finishedAt - report.startedAt) / 1000);
  const allGood = totals.done === totals.customers && totals.errors === 0;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(formatBulkReportText(report, (vi, en) => tr(vi, en)));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard unavailable: nothing else to do
    }
  };

  const handleOpenOutput = async () => {
    const first = report.rows.find((r) => r.status === "done" && r.copied > 0);
    try {
      if (report.outputMode === "Folder" && report.outputFolder) {
        await revealItemInDir(report.outputFolder);
      } else if (first) {
        await revealItemInDir(first.folderPath);
      }
    } catch (err) {
      console.error("[BulkReport] reveal failed:", err);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="dlg-bulk-report-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-background/60 backdrop-blur-sm animate-fade-in p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setBulkReport(null);
      }}
    >
      <div className="bg-card w-[620px] max-w-full max-h-[86vh] rounded-2xl shadow-2xl border border-border/60 animate-scale-up flex flex-col overflow-hidden">
        <div className="px-5 pt-4 pb-3 border-b border-border/60 flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                allGood ? "bg-success/12 text-success" : "bg-warning/15 text-warning"
              }`}
            >
              {allGood ? <CheckCircle2 size={18} strokeWidth={1.75} /> : <AlertTriangle size={18} strokeWidth={1.75} />}
            </div>
            <div className="min-w-0">
              <h3 id="dlg-bulk-report-title" className="text-sm font-semibold text-foreground">
                {report.cancelled
                  ? tr("Đã dừng lọc hàng loạt", "Bulk filter stopped")
                  : allGood
                    ? tr("Lọc hàng loạt hoàn tất", "Bulk filter complete")
                    : tr("Lọc hàng loạt xong, có mục cần xem", "Bulk filter done, some items need a look")}
              </h3>
              <p className="text-[11px] text-muted-foreground mt-0.5 tabular-nums">
                {tr(
                  `${totals.done}/${totals.customers} khách xong · ${formatDuration(elapsed)}`,
                  `${totals.done}/${totals.customers} customers done · ${formatDuration(elapsed)}`
                )}
                {totals.done > 0 && tr(" · khách xong đã vào thùng rác", " · finished customers moved to the trash")}
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label={tr("Đóng", "Close")}
            onClick={() => setBulkReport(null)}
            className="p-1.5 text-muted-foreground hover:text-foreground rounded-lg hover:bg-muted transition-colors cursor-pointer shrink-0"
          >
            <X size={16} />
          </button>
        </div>

        <div className="grid grid-cols-4 border-b border-border/60">
          <ReportStat label={tr("File đã lọc", "Copied")} value={totals.copied} tone="text-success" />
          <ReportStat label={tr("Bỏ qua", "Skipped")} value={totals.skipped} tone="text-foreground" hint={tr("đã có sẵn", "already there")} />
          <ReportStat label={tr("Lỗi", "Errors")} value={totals.errors} tone={totals.errors > 0 ? "text-destructive" : "text-foreground"} />
          <ReportStat label={tr("Mã sai", "Missing codes")} value={totals.missingCodes} tone={totals.missingCodes > 0 ? "text-warning" : "text-foreground"} />
        </div>

        <div className="px-5 py-2 flex items-center justify-between gap-2 border-b border-border/60">
          <div role="radiogroup" aria-label={tr("Lọc danh sách", "Filter list")} className="macos-segmented inline-flex items-center gap-0.5 p-0.5 rounded-[9px]">
            {(
              [
                ["all", tr(`Tất cả (${report.rows.length})`, `All (${report.rows.length})`)],
                ["issues", tr(`Cần xem (${issueCount})`, `Needs a look (${issueCount})`)],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="radio"
                aria-checked={filter === key}
                onClick={() => setFilter(key)}
                className={`h-6.5 px-2.5 rounded-[6.5px] text-xs whitespace-nowrap transition-all ${
                  filter === key ? "macos-segment-active" : "text-foreground/75 hover:text-foreground font-medium"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          {sheetsPending && (
            <span className="text-[11px] text-muted-foreground flex items-center gap-1.5">
              <Loader2 size={11} className="animate-spin" />
              {tr("Đang cập nhật Google Sheet...", "Updating Google Sheet...")}
            </span>
          )}
        </div>

        <ul className="flex-1 overflow-y-auto px-3 py-2 divide-y divide-border/50" style={{ scrollbarWidth: "thin" }}>
          {rows.length === 0 ? (
            <li className="py-8 text-center text-xs text-muted-foreground">
              {tr("Không có khách nào cần xem lại.", "No customers need a second look.")}
            </li>
          ) : (
            rows.map((row) => <ReportRow key={row.folderPath} row={row} />)
          )}
        </ul>

        <div className="px-5 py-3 border-t border-border/60 bg-muted/20 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="btn-macos h-8 px-3 rounded-lg text-xs inline-flex items-center gap-1.5"
            >
              {copied ? <ClipboardCheck size={13} /> : <Clipboard size={13} />}
              {copied ? tr("Đã sao chép", "Copied") : tr("Sao chép báo cáo", "Copy report")}
            </button>
            {totals.copied + totals.skipped > 0 && (
              <button
                type="button"
                onClick={() => void handleOpenOutput()}
                className="btn-macos h-8 px-3 rounded-lg text-xs inline-flex items-center gap-1.5"
              >
                <FolderOpen size={13} strokeWidth={1.75} />
                {tr("Mở thư mục đầu ra", "Open output folder")}
              </button>
            )}
          </div>
          <button
            type="button"
            autoFocus
            onClick={() => setBulkReport(null)}
            className="btn-primary h-8 px-4 rounded-lg text-xs font-medium"
          >
            {tr("Xong", "Done")}
          </button>
        </div>
      </div>
    </div>
  );
}

function ReportStat({
  label,
  value,
  tone,
  hint,
}: {
  readonly label: string;
  readonly value: number;
  readonly tone: string;
  readonly hint?: string;
}) {
  return (
    <div className="px-4 py-2.5 border-r border-border/60 last:border-r-0">
      <div className={`text-lg font-semibold tabular-nums leading-tight ${tone}`}>{value.toLocaleString()}</div>
      <div className="text-[11px] text-muted-foreground">
        {label}
        {hint && <span className="text-muted-foreground/70"> · {hint}</span>}
      </div>
    </div>
  );
}

function ReportRow({ row }: { readonly row: BulkReportRow }) {
  const { tr } = useTranslation();
  const icon =
    row.status === "done" ? (
      <CheckCircle2 size={14} strokeWidth={1.75} className="text-success" />
    ) : row.status === "error" ? (
      <XCircle size={14} strokeWidth={1.75} className="text-destructive" />
    ) : (
      <CircleSlash size={14} strokeWidth={1.75} className="text-muted-foreground" />
    );
  const statusLabel =
    row.status === "done" ? tr("Xong", "Done") : row.status === "error" ? tr("Lỗi", "Error") : tr("Chưa xong, giữ trong hàng đợi", "Unfinished, kept in queue");

  return (
    <li className="py-2 px-2 flex items-start gap-2.5">
      <span className="mt-0.5 shrink-0" role="img" aria-label={statusLabel} title={statusLabel}>
        {icon}
      </span>
      <div className="flex-1 min-w-0">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-foreground truncate" title={row.folderPath}>
            {row.folderName}
          </span>
          <span className="text-[11px] text-muted-foreground tabular-nums whitespace-nowrap">
            {tr(`${row.copied}/${row.total} file`, `${row.copied}/${row.total} files`)}
            {row.skipped > 0 && tr(` · ${row.skipped} bỏ qua`, ` · ${row.skipped} skipped`)}
            {row.errors > 0 && <span className="text-destructive">{tr(` · ${row.errors} lỗi`, ` · ${row.errors} errors`)}</span>}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2 mt-0.5">
          <span className="text-[11px] text-warning truncate min-w-0" title={row.missingCodes.join(", ")}>
            {row.missingCodes.length > 0
              ? tr(`Sai mã: ${row.missingCodes.join(", ")}`, `Missing: ${row.missingCodes.join(", ")}`)
              : ""}
          </span>
          <SheetChip state={row.sheetState} message={row.sheetMessage} />
        </div>
        {row.errorSamples.length > 0 && (
          <p className="text-[11px] text-destructive/90 truncate mt-0.5" title={row.errorSamples.join("\n")}>
            {row.errorSamples[0]}
          </p>
        )}
      </div>
    </li>
  );
}

function SheetChip({ state, message }: { readonly state: BulkSheetState; readonly message?: string }) {
  const { tr } = useTranslation();
  if (state === "none") return null;
  const label =
    state === "success"
      ? tr("Sheet: Đã lọc", "Sheet: marked")
      : state === "error"
        ? tr("Sheet: chưa cập nhật", "Sheet: not updated")
        : tr("Sheet: đang chờ", "Sheet: waiting");
  const tone =
    state === "success" ? "text-success bg-success/10" : state === "error" ? "text-warning bg-warning/12" : "text-muted-foreground bg-foreground/[0.05]";
  return (
    <span
      className={`inline-flex items-center gap-1 px-1.5 h-5 rounded text-[10.5px] font-medium whitespace-nowrap shrink-0 ${tone}`}
      title={message}
    >
      {state === "updating" ? <Loader2 size={10} className="animate-spin" /> : <FileSpreadsheet size={10} strokeWidth={1.75} />}
      {label}
    </span>
  );
}
