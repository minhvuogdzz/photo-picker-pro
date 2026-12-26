import { invoke } from "@tauri-apps/api/core";
import { useAppStore } from "@/core/stores/useAppStore";
import { trText } from "../../../../core/lib/i18n.ts";
import type { CustomerCode, MatchResult, PhotoFile, ScanResult } from "@/core/types";
import { autoFindService } from "@/modules/photo-picker/services/autoFindService";
import { buildScanRequest, recallScan, rememberScan } from "../scanner/hooks/useScanAndMatch";
import { DEFAULT_BULK_QUEUE_FILTER, folderBaseName } from "./bulkQueue";
import {
  buildOverviewFailureItem,
  buildOverviewPlan,
  classifyOverviewFolderMatch,
  pickFoldersForOverviewScan,
  type BulkOverviewItem,
  type BulkOverviewScanState,
} from "./bulkOverview";

interface CachedOverviewErrorSnapshot {
  readonly item: BulkOverviewItem;
  readonly parsedCodes: CustomerCode[];
  readonly scannedFiles: PhotoFile[];
  readonly settingsSignature: string;
}

const cachedOverviewErrors = new Map<string, CachedOverviewErrorSnapshot>();
let overviewCancelRequested = false;

function buildOverviewSettingsSignature(): string {
  const st = useAppStore.getState();
  return JSON.stringify({
    matchMode: st.matchMode,
    regexPattern: st.regexPattern,
    scanOptions: st.scanOptions,
    inheritExtensionEnabled: st.inheritExtensionEnabled,
    inheritedExtensions: st.inheritedExtensions,
    outputMode: st.outputMode,
    outputFolder: st.outputMode === "Folder" ? st.outputFolder.trim() : "",
  });
}

function updateOverviewState(patch: Partial<BulkOverviewScanState>): void {
  const st = useAppStore.getState();
  if (!st.bulkOverviewScan) return;
  st.setBulkOverviewScan({ ...st.bulkOverviewScan, ...patch });
}

export function clearCachedOverviewError(folderPath?: string): void {
  if (folderPath) {
    cachedOverviewErrors.delete(folderPath);
  } else {
    cachedOverviewErrors.clear();
  }
}

/**
 * Loads an error folder previously discovered by Overview Scan straight into the editor/dashboard
 * (codes, scanned files, matches, Sheet row, or Auto Find error banner) without waiting for a
 * redundant round-trip. Returns `true` if hydrated from the cached snapshot.
 */
export function hydrateOverviewErrorFolder(folderPath: string): boolean {
  const snapshot = cachedOverviewErrors.get(folderPath);
  if (!snapshot) return false;
  if (snapshot.settingsSignature !== buildOverviewSettingsSignature()) {
    cachedOverviewErrors.delete(folderPath);
    return false;
  }

  const { item, parsedCodes, scannedFiles } = snapshot;

  // Prevent CenterPanel's Auto Find effect from wiping and re-fetching what we already loaded.
  autoFindService.setActiveTargetFolder(folderPath);

  const hasMatchData = Boolean(item.rawCodeInput && item.matchResult);
  const autoFindStatus = hasMatchData
    ? null
    : {
        state: "error" as const,
        targetCustomerName: item.folderName,
        message:
          item.errorDetail ||
          trText(
            `Chưa thể nạp mã cho "${item.folderName}".`,
            `Unable to load codes for "${item.folderName}".`
          ),
      };

  useAppStore.getState().hydrateBulkCustomerWorkspace({
    folderPath,
    rawCodeInput: item.rawCodeInput ?? "",
    parsedCodes: hasMatchData ? parsedCodes : [],
    scannedFiles: hasMatchData ? scannedFiles : [],
    lastScanSignature: hasMatchData ? (item.scanSignature ?? null) : null,
    matchResult: hasMatchData ? (item.matchResult ?? null) : null,
    sheetFilterContext: item.sheetFilterContext ?? null,
    autoFindStatus,
    phase: hasMatchData ? "matched" : "idle",
  });

  return true;
}

/**
 * Runs "Quét tổng quan" across every unqueued customer folder in Bulk mode using Auto Find:
 * - Fetches codes from Google Sheet (reusing in-memory tab caches so API calls stay minimal)
 * - Scans each customer folder (caching files for instant re-match later)
 * - Matches photos and classifies each folder as Ready (0 missing & 0 duplicate) or Error.
 */
export async function runBulkOverviewScan(): Promise<void> {
  const init = useAppStore.getState();
  if (
    init.pickerMode !== "bulk" ||
    init.bulkScanCompleted ||
    init.bulkRun !== null ||
    init.bulkOverviewScan?.status === "scanning" ||
    init.bulkOverviewScan?.status === "cancelling" ||
    init.phase === "scanning" ||
    init.phase === "copying"
  ) {
    return;
  }

  const { toScan, alreadyReadyCount } = pickFoldersForOverviewScan(
    init.inputFolders,
    init.bulkReadyItems
  );
  if (toScan.length === 0) {
    return;
  }

  overviewCancelRequested = false;
  cachedOverviewErrors.clear();

  // Supersede any in-flight single-customer Auto Find so it does not clobber the editor mid-scan
  autoFindService.setActiveTargetFolder(init.selectedInputFolders[0] ?? null);
  if (init.isAutoFinding) {
    init.setIsAutoFinding(false);
  }

  const startedAt = Date.now();
  const settingsSignature = buildOverviewSettingsSignature();
  const allowedExtensions = init.inheritExtensionEnabled ? [...init.inheritedExtensions] : null;
  const matchMode = init.matchMode;
  const regexPattern = init.regexPattern;
  const scanOptionsBase = { ...init.scanOptions };
  const outputMode = init.outputMode;
  const outputFolder = init.outputFolder;

  init.setBulkOverviewScan({
    status: "scanning",
    startedAt,
    totalFolders: toScan.length,
    scannedCount: 0,
    alreadyReadyCount,
    currentFolderName: folderBaseName(toScan[0]),
    items: [],
  });

  const refreshedTabs = new Set<string>();
  const collected: BulkOverviewItem[] = [];

  for (let i = 0; i < toScan.length; i++) {
    if (overviewCancelRequested) break;

    const folderPath = toScan[i];
    const folderName = folderBaseName(folderPath);
    updateOverviewState({ currentFolderName: folderName });

    // 1. Lookup codes from Google Sheet without touching the active editor
    const lookup = await autoFindService.lookupCodesForCustomer(folderPath, folderName, {
      refreshedTabs,
    });
    if (overviewCancelRequested) break;

    if (!lookup.success) {
      if (
        lookup.errorKind === "config_missing" ||
        lookup.errorKind === "google_disconnected" ||
        lookup.errorKind === "no_tabs"
      ) {
        updateOverviewState({
          status: "error",
          finishedAt: Date.now(),
          currentFolderName: null,
          fatalError: lookup.reason,
        });
        return;
      }

      const failItem = buildOverviewFailureItem({
        folderPath,
        errorReason:
          lookup.errorKind === "no_codes_on_sheet"
            ? "no_codes_on_sheet"
            : lookup.errorKind === "sheet_fetch_error"
              ? "sheet_fetch_error"
              : "no_sheet_row",
        errorDetail: lookup.reason,
      });
      cachedOverviewErrors.set(folderPath, {
        item: failItem,
        parsedCodes: [],
        scannedFiles: [],
        settingsSignature,
      });
      collected.push(failItem);
      updateOverviewState({
        scannedCount: collected.length,
        items: [...collected],
      });
      continue;
    }

    // 2. Parse customer codes via Rust
    let parsedCodes: CustomerCode[] = [];
    try {
      parsedCodes = await invoke<CustomerCode[]>("parse_customer_codes", {
        input: lookup.formattedCodes,
        allowedExtensions,
      });
    } catch (err) {
      const failItem = buildOverviewFailureItem({
        folderPath,
        errorReason: "scan_error",
        errorDetail: typeof err === "string" ? err : String(err),
        rawCodeInput: lookup.formattedCodes,
        sheetFilterContext: lookup.sheetFilterContext,
      });
      cachedOverviewErrors.set(folderPath, {
        item: failItem,
        parsedCodes: [],
        scannedFiles: [],
        settingsSignature,
      });
      collected.push(failItem);
      updateOverviewState({
        scannedCount: collected.length,
        items: [...collected],
      });
      continue;
    }

    if (overviewCancelRequested) break;

    if (parsedCodes.length === 0) {
      const failItem = buildOverviewFailureItem({
        folderPath,
        errorReason: "no_valid_codes",
        errorDetail: trText(
          "Dữ liệu trên Sheet không chứa mã ảnh hợp lệ.",
          "Sheet data contains no valid photo codes."
        ),
        rawCodeInput: lookup.formattedCodes,
        sheetFilterContext: lookup.sheetFilterContext,
      });
      cachedOverviewErrors.set(folderPath, {
        item: failItem,
        parsedCodes: [],
        scannedFiles: [],
        settingsSignature,
      });
      collected.push(failItem);
      updateOverviewState({
        scannedCount: collected.length,
        items: [...collected],
      });
      continue;
    }

    // 3. Scan customer folder (reusing LRU scan cache when available)
    const req = buildScanRequest({
      selectedInputFolders: [folderPath],
      inputFolders: [folderPath],
      scanOptions: scanOptionsBase,
      outputMode,
      outputFolder,
    });

    let files: PhotoFile[];
    try {
      const recalled = recallScan(req.signature);
      if (recalled && recalled.length > 0) {
        files = recalled;
      } else {
        const scanResult = await invoke<ScanResult>("scan_folders", {
          paths: [folderPath],
          options: req.options,
        });
        if (overviewCancelRequested) break;
        files = [...scanResult.files];
        rememberScan(req.signature, files);
      }
    } catch (err) {
      const failItem = buildOverviewFailureItem({
        folderPath,
        errorReason: "scan_error",
        errorDetail: typeof err === "string" ? err : String(err),
        rawCodeInput: lookup.formattedCodes,
        sheetFilterContext: lookup.sheetFilterContext,
      });
      cachedOverviewErrors.set(folderPath, {
        item: failItem,
        parsedCodes,
        scannedFiles: [],
        settingsSignature,
      });
      collected.push(failItem);
      updateOverviewState({
        scannedCount: collected.length,
        items: [...collected],
      });
      continue;
    }

    if (overviewCancelRequested) break;

    // 4. Match photos against parsed codes
    try {
      const matchResult = await invoke<MatchResult>("match_photos", {
        codes: parsedCodes,
        files,
        mode: matchMode,
        regexPattern: matchMode === "Regex" ? regexPattern : null,
        folderCount: 1,
        allowedExtensions,
      });
      if (overviewCancelRequested) break;

      const classified = classifyOverviewFolderMatch({
        folderPath,
        rawCodeInput: lookup.formattedCodes,
        matchResult,
        sheetFilterContext: lookup.sheetFilterContext,
        matchSettings: {
          matchMode,
          regexPattern,
          scanOptions: req.options,
          allowedExtensions,
        },
        scanSignature: req.signature,
      });

      if (classified.status === "error") {
        cachedOverviewErrors.set(folderPath, {
          item: classified,
          parsedCodes,
          scannedFiles: files,
          settingsSignature,
        });
      }

      collected.push(classified);
      updateOverviewState({
        scannedCount: collected.length,
        items: [...collected],
      });
    } catch (err) {
      const failItem = buildOverviewFailureItem({
        folderPath,
        errorReason: "scan_error",
        errorDetail: typeof err === "string" ? err : String(err),
        rawCodeInput: lookup.formattedCodes,
        sheetFilterContext: lookup.sheetFilterContext,
      });
      cachedOverviewErrors.set(folderPath, {
        item: failItem,
        parsedCodes,
        scannedFiles: files,
        settingsSignature,
      });
      collected.push(failItem);
      updateOverviewState({
        scannedCount: collected.length,
        items: [...collected],
      });
    }
  }

  updateOverviewState({
    status: overviewCancelRequested ? "cancelled" : "done",
    finishedAt: Date.now(),
    currentFolderName: null,
    items: [...collected],
    scannedCount: collected.length,
  });
}

export async function cancelBulkOverviewScan(): Promise<void> {
  overviewCancelRequested = true;
  updateOverviewState({ status: "cancelling" });
  try {
    await invoke("cancel_scan");
  } catch {
    // Ignore cancel errors if scan wasn't active
  }
}

/**
 * Applies the Overview Scan plan ("Bắt đầu kế hoạch"):
 * 1. Moves ALL error-free ready folders straight into the ready queue (green dot).
 * 2. Marks error folders and jumps immediately into the first error folder so the user can review,
 *    fix codes/files, and add them to the queue manually (with auto-advance to subsequent error folders).
 */
export function executeBulkOverviewPlan(): void {
  const st = useAppStore.getState();
  const scan = st.bulkOverviewScan;
  if (!scan || scan.status === "scanning" || scan.status === "cancelling") {
    return;
  }

  const plan = buildOverviewPlan(scan.items);

  if (plan.readyItems.length > 0) {
    st.enqueueBulkItemsBatch(plan.readyItems);
  }
  st.setBulkOverviewErrors(plan.errorBadges);
  st.setBulkOverviewScan(null);

  // Auto-collapse ready folders so the user only sees folders that still need attention,
  // while keeping Ready folders accessible anytime via the collapsed bar or Filter checkboxes.
  const updated = useAppStore.getState();
  const hasReady = updated.inputFolders.some((f) => Boolean(updated.bulkReadyItems[f]));
  const hasUnready = updated.inputFolders.some((f) => !updated.bulkReadyItems[f]);
  if (hasReady && hasUnready) {
    updated.setBulkQueueFilter({ showReady: false, showNotReady: true });
  } else {
    updated.setBulkQueueFilter(DEFAULT_BULK_QUEUE_FILTER);
  }

  if (plan.firstErrorItem) {
    const hydrated = hydrateOverviewErrorFolder(plan.firstErrorItem.folderPath);
    if (!hydrated) {
      useAppStore.getState().selectSingleInputFolder(plan.firstErrorItem.folderPath);
    }
  } else if (plan.readyItems.length > 0) {
    useAppStore.getState().selectSingleInputFolder(plan.readyItems[0].folderPath);
  }
}

export function closeBulkOverviewScan(): void {
  const st = useAppStore.getState();
  if (st.bulkOverviewScan?.status === "scanning" || st.bulkOverviewScan?.status === "cancelling") {
    return;
  }
  st.setBulkOverviewScan(null);
}
