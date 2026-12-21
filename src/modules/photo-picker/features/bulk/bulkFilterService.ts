import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useAppStore } from "@/core/stores/useAppStore";
import { trText } from "@/core/lib/i18n";
import type { CopyOptions, CopyResult, CustomerCode, MatchResult, PhotoFile, ScanResult } from "@/core/types";
import { sheetFilterAutomationService } from "@/modules/contact-the-sheet/services/sheetFilterAutomationService";
import { googleCredentialManager } from "@/modules/contact-the-sheet/services/googleCredentialBridge";
import { autoFindService } from "@/modules/photo-picker/services/autoFindService";
import { buildScanRequest } from "../scanner/hooks/useScanAndMatch";
import { clearCachedOverviewError, hydrateOverviewErrorFolder } from "./bulkOverviewService";
import {
  buildBulkReadyItem,
  buildBulkReportRows,
  findSameNameFolders,
  orderedReadyItems,
  pickNextFolderToScan,
  type BulkCopyProgressEvent,
  type BulkCopyResult,
  type BulkReadyItem,
  type BulkReportRow,
  type BulkRunProgress,
} from "./bulkQueue";

export interface QueueCheckWarnings {
  readonly missingCodes: readonly string[];
  /** Ready customers with the same folder name: in "Folder" output their photos share one folder. */
  readonly sameNameFolders: readonly string[];
}

export type QueueCheck =
  | { readonly status: "ready"; readonly item: BulkReadyItem; readonly warnings: QueueCheckWarnings | null }
  | { readonly status: "error"; readonly message: string };

/**
 * Re-matches the active customer from the codes in the editor right now (so a code typed a moment ago is
 * never lost to the parse debounce) and builds the item "Đưa vào hàng đợi" would store.
 */
export async function checkActiveCustomerForQueue(): Promise<QueueCheck> {
  const st = useAppStore.getState();
  const folder = st.selectedInputFolders[0];
  if (!folder) {
    return { status: "error", message: trText("Chọn một khách trong hàng đợi trước.", "Select a customer in the queue first.") };
  }
  const { options: scanOptions, signature } = buildScanRequest(st);
  if (st.scannedFiles.length === 0 || st.lastScanSignature !== signature) {
    return { status: "error", message: trText("Bấm Quét file cho khách này trước.", "Scan this customer first.") };
  }
  const allowedExtensions = st.inheritExtensionEnabled ? st.inheritedExtensions : null;
  const rawCodeInput = st.rawCodeInput;
  const codes = rawCodeInput.trim()
    ? await invoke<CustomerCode[]>("parse_customer_codes", { input: rawCodeInput, allowedExtensions })
    : [];
  if (codes.length === 0) {
    return { status: "error", message: trText("Khách này chưa có mã nào.", "This customer has no codes yet.") };
  }
  const matchResult = await invoke<MatchResult>("match_photos", {
    codes,
    files: st.scannedFiles,
    mode: st.matchMode,
    regexPattern: st.matchMode === "Regex" ? st.regexPattern : null,
    folderCount: 1,
    allowedExtensions,
  });

  const now = useAppStore.getState();
  if (now.selectedInputFolders[0] !== folder || now.rawCodeInput !== rawCodeInput) {
    return { status: "error", message: trText("Mã vừa thay đổi, bấm lại để đưa vào hàng đợi.", "Codes just changed. Press again to queue.") };
  }
  now.setParsedCodes(codes);
  now.setMatchResult(matchResult);
  if (matchResult.found_count === 0) {
    return { status: "error", message: trText("Chưa có ảnh nào khớp mã.", "No photos match these codes yet.") };
  }

  const item = buildBulkReadyItem({
    folderPath: folder,
    matchResult,
    rawCodeInput,
    sheetFilterContext: now.sheetFilterContext,
    matchSettings: {
      matchMode: now.matchMode,
      regexPattern: now.regexPattern,
      scanOptions,
      allowedExtensions,
    },
  });

  const otherReady = Object.keys(now.bulkReadyItems).filter((f) => now.inputFolders.includes(f));
  const sameNameFolders = now.outputMode === "Folder" ? findSameNameFolders(folder, otherReady) : [];
  const warnings =
    item.missingCodes.length > 0 || sameNameFolders.length > 0
      ? { missingCodes: item.missingCodes, sameNameFolders }
      : null;
  return { status: "ready", item, warnings };
}

/** Stores the customer (green dot) and moves straight on to the next customer that still needs scanning. */
export function commitBulkItem(item: BulkReadyItem): void {
  clearCachedOverviewError(item.folderPath);
  const st = useAppStore.getState();
  st.enqueueBulkItem(item);
  const after = useAppStore.getState();
  const next = pickNextFolderToScan(after.inputFolders, after.bulkReadyItems, item.folderPath);
  if (next) {
    if (!hydrateOverviewErrorFolder(next)) {
      after.selectSingleInputFolder(next);
    }
  }
}

// --- Lọc tất cả ---

let cancelRequested = false;

function setRunProgress(patch: Partial<BulkRunProgress>): void {
  const st = useAppStore.getState();
  if (!st.bulkRun) return;
  st.setBulkRun({ ...st.bulkRun, progress: { ...st.bulkRun.progress, ...patch } });
}

/** Rebuilds the matches of a customer restored from a saved session that was too large to keep them. */
async function rebuildMatches(item: BulkReadyItem): Promise<MatchResult> {
  const settings = item.matchSettings;
  const scan = await invoke<ScanResult>("scan_folders", {
    paths: [item.folderPath],
    options: { ...settings.scanOptions, exclude_paths: [...(settings.scanOptions.exclude_paths ?? [])] },
  });
  const codes = await invoke<CustomerCode[]>("parse_customer_codes", {
    input: item.rawCodeInput,
    allowedExtensions: settings.allowedExtensions,
  });
  return invoke<MatchResult>("match_photos", {
    codes,
    files: scan.files as PhotoFile[],
    mode: settings.matchMode,
    regexPattern: settings.matchMode === "Regex" ? settings.regexPattern : null,
    folderCount: 1,
    allowedExtensions: settings.allowedExtensions,
  });
}

/** Copies every ready customer in one run, then writes the report and updates Google Sheet in the background. */
export async function runBulkFilter(): Promise<void> {
  const st = useAppStore.getState();
  if (st.bulkRun) return;
  const items = orderedReadyItems(st.inputFolders, st.bulkReadyItems);
  if (items.length === 0) return;
  if (st.outputMode === "Folder" && !st.outputFolder) {
    alert(trText("Vui lòng chọn thư mục đầu ra.", "Please select an output folder."));
    return;
  }

  cancelRequested = false;
  const startedAt = Date.now();
  const outputMode = st.outputMode;
  const outputFolder = st.outputMode === "Folder" ? st.outputFolder : "";
  st.setPhase("copying");
  st.setProgress(null);
  st.setBulkRun({
    status: "running",
    startedAt,
    progress: {
      stage: "preparing",
      filesDone: 0,
      filesTotal: items.reduce((n, it) => n + it.fileCount, 0),
      foldersDone: 0,
      foldersTotal: items.length,
      currentFolderName: null,
      filesPerSecond: null,
      etaSeconds: null,
    },
  });

  const matchesByFolder = new Map<string, MatchResult>();
  const prepareErrors = new Map<string, string>();
  for (const item of items) {
    if (item.matchResult) matchesByFolder.set(item.folderPath, item.matchResult);
  }
  const toRebuild = items.filter((it) => !it.matchResult);
  for (let i = 0; i < toRebuild.length && !cancelRequested; i++) {
    const item = toRebuild[i];
    setRunProgress({ currentFolderName: item.folderName, foldersDone: i, foldersTotal: toRebuild.length });
    try {
      matchesByFolder.set(item.folderPath, await rebuildMatches(item));
    } catch (err) {
      prepareErrors.set(item.folderPath, typeof err === "string" ? err : String(err));
    }
  }

  let result: BulkCopyResult = { groups: [], cancelled: cancelRequested, elapsed_ms: 0 };
  let unlisten: (() => void) | null = null;
  try {
    if (!cancelRequested) {
      const groups = items
        .filter((it) => matchesByFolder.has(it.folderPath))
        .map((it) => ({ folder_path: it.folderPath, matches: matchesByFolder.get(it.folderPath)!.matches }));
      setRunProgress({ stage: "copying", foldersDone: 0, foldersTotal: groups.length, currentFolderName: null });
      unlisten = await listen<BulkCopyProgressEvent>("bulk-copy-progress", (event) => {
        const p = event.payload;
        setRunProgress({
          filesDone: p.files_done,
          filesTotal: p.files_total,
          foldersDone: p.folders_done,
          foldersTotal: p.folders_total,
          currentFolderName: p.current_folder ?? null,
          filesPerSecond: p.files_per_second ?? null,
          etaSeconds: p.eta_seconds ?? null,
        });
      });
      const options: CopyOptions = {
        operation: "Copy",
        output_mode: outputMode,
        output_folder: outputFolder,
        duplicate_policy: "CopyFirst",
        folder_structure: "Flat",
        prefix: null,
        suffix: null,
        input_folders: [],
      };
      result = await invoke<BulkCopyResult>("copy_files_bulk", { groups, options });
    }
  } catch (error) {
    console.error("[BulkFilter] copy_files_bulk failed:", error);
    alert(trText("Lỗi lọc hàng loạt: ", "Bulk filter error: ") + (typeof error === "string" ? error : JSON.stringify(error)));
    const now = useAppStore.getState();
    now.setBulkRun(null);
    now.setPhase("idle");
    return;
  } finally {
    if (unlisten) unlisten();
  }

  const rows: BulkReportRow[] = buildBulkReportRows(items, result).map((row) => {
    const prepError = prepareErrors.get(row.folderPath);
    return prepError
      ? { ...row, status: "error", errors: Math.max(row.errors, 1), errorSamples: [prepError], sheetState: "none" }
      : row;
  });

  const completed = rows
    .filter((r) => r.status === "done")
    .map((r) => ({ folderPath: r.folderPath, copyCount: r.copied }));
  const failed: Record<string, number> = {};
  for (const r of rows) if (r.status === "error") failed[r.folderPath] = r.errors;

  const done = useAppStore.getState();
  done.finishBulkRun({ completed, failed });
  done.setBulkRun(null);
  done.setBulkReport({
    startedAt,
    finishedAt: Date.now(),
    cancelled: result.cancelled || cancelRequested,
    outputFolder,
    outputMode,
    rows,
  });
  if (completed.length > 0) {
    const anchor = document.getElementById("bulk-queue-footer")?.getBoundingClientRect();
    done.triggerTossAnimation(
      trText(`${completed.length} khách`, `${completed.length} customers`),
      anchor ? { x: Math.round(anchor.left + anchor.width / 2), y: Math.round(anchor.top) } : undefined
    );
  }

  void updateSheetsInBackground(rows, items);
}

/** Marks each finished customer "Đã lọc" on its own Sheet row, one request at a time to stay under Google's rate limit. */
async function updateSheetsInBackground(rows: readonly BulkReportRow[], items: readonly BulkReadyItem[]): Promise<void> {
  const byFolder = new Map(items.map((it) => [it.folderPath, it]));
  const googleConnected = googleCredentialManager.isConnected();
  for (const row of rows) {
    if (row.sheetState !== "pending") continue;
    const ctx = byFolder.get(row.folderPath)?.sheetFilterContext ?? null;
    const st = useAppStore.getState();
    if (!ctx && !googleConnected) {
      st.updateBulkReportRow(row.folderPath, { sheetState: "none" });
      continue;
    }
    if (ctx) {
      autoFindService.updateCachedRowStatus(
        ctx.spreadsheetId,
        ctx.tabTitle,
        ctx.matchedRow,
        ctx.statusColumnLetter || "G",
        ctx.statusValue || "Đã lọc"
      );
    }
    st.updateBulkReportRow(row.folderPath, { sheetState: "updating" });
    const copyResult: CopyResult = {
      success_count: row.copied,
      skipped_count: row.skipped,
      error_count: row.errors,
      errors: [],
    };
    try {
      const res = await sheetFilterAutomationService.updateStatusOnFilterComplete([row.folderPath], copyResult, ctx);
      useAppStore
        .getState()
        .updateBulkReportRow(row.folderPath, { sheetState: res.success ? "success" : "error", sheetMessage: res.message });
    } catch (err) {
      useAppStore.getState().updateBulkReportRow(row.folderPath, { sheetState: "error", sheetMessage: String(err) });
    }
  }
}

export async function cancelBulkFilter(): Promise<void> {
  cancelRequested = true;
  const st = useAppStore.getState();
  if (st.bulkRun) st.setBulkRun({ ...st.bulkRun, status: "cancelling" });
  try {
    await invoke("cancel_copy");
  } catch (err) {
    console.error("[BulkFilter] cancel failed:", err);
  }
}
