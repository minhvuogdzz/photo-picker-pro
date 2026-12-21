/**
 * Pure classification & planning helpers for "Quét tổng quan" (Overview Scan) in Bulk Filter mode.
 *
 * Scans all unqueued customer folders using Auto Find + disk scan + photo match:
 * - Folders with ZERO file errors (no missing codes, no duplicate codes/files, and >= 1 matched photo)
 *   are marked "ready" and batch-queued immediately (green dot) when the user clicks "Bắt đầu kế hoạch".
 * - Folders with ANY error (missing codes, duplicate codes/files, no matched photos, Sheet lookup
 *   failure, or disk scan error) are marked "error" and stay unqueued so the user jumps straight into
 *   reviewing and manually queueing them.
 *
 * Kept free of React, Tauri, and Zustand so it runs directly under `node --experimental-strip-types --test`.
 */
import type { MatchResult } from "../../../../core/types/index.ts";
import type { SheetFilterContext } from "../../../../core/stores/useAppStore.ts";
import {
  buildBulkReadyItem,
  folderBaseName,
  type BulkMatchSettings,
  type BulkReadyItem,
  type BulkReadyMap,
} from "./bulkQueue.ts";

export type BulkOverviewStatus = "ready" | "error";

export type BulkOverviewErrorReason =
  | "missing_and_duplicate"
  | "missing"
  | "duplicate"
  | "no_found_photos"
  | "no_sheet_row"
  | "no_codes_on_sheet"
  | "no_valid_codes"
  | "sheet_fetch_error"
  | "scan_error";

export interface BulkOverviewItem {
  readonly folderPath: string;
  readonly folderName: string;
  readonly status: BulkOverviewStatus;
  /** Populated only when `status === "ready"`. */
  readonly readyItem?: BulkReadyItem;
  readonly rawCodeInput?: string;
  readonly matchResult?: MatchResult | null;
  readonly scanSignature?: string;
  readonly sheetFilterContext?: SheetFilterContext | null;
  readonly foundCount: number;
  readonly missingCount: number;
  readonly duplicateCount: number;
  readonly totalCodes: number;
  readonly missingCodes: readonly string[];
  readonly duplicateCodes: readonly string[];
  readonly errorReason?: BulkOverviewErrorReason;
  readonly errorDetail?: string;
}

/** Lightweight per-folder error badge stored in Zustand for visual indicators in the LeftPanel queue. */
export interface BulkOverviewErrorBadge {
  readonly missingCount: number;
  readonly duplicateCount: number;
  readonly errorReason: BulkOverviewErrorReason;
  readonly errorDetail?: string;
}

export interface BulkOverviewScanState {
  readonly status: "scanning" | "cancelling" | "done" | "cancelled" | "error";
  readonly startedAt: number;
  readonly finishedAt?: number;
  readonly totalFolders: number;
  readonly scannedCount: number;
  readonly alreadyReadyCount: number;
  readonly currentFolderName: string | null;
  readonly items: readonly BulkOverviewItem[];
  readonly fatalError?: string;
}

export interface OverviewScanSelection {
  readonly toScan: readonly string[];
  readonly alreadyReadyCount: number;
}

/** Picks all customer folders in `inputFolders` that are not already queued (green dot). */
export function pickFoldersForOverviewScan(
  inputFolders: readonly string[],
  bulkReadyItems: BulkReadyMap
): OverviewScanSelection {
  const toScan: string[] = [];
  let alreadyReadyCount = 0;
  for (const folder of inputFolders) {
    if (bulkReadyItems[folder]) {
      alreadyReadyCount++;
    } else {
      toScan.push(folder);
    }
  }
  return { toScan, alreadyReadyCount };
}

/**
 * Classifies one customer folder after Auto Find + disk scan + photo matching.
 * A folder is Ready ONLY when it has >= 1 matched photo AND 0 missing codes AND 0 duplicate codes/files.
 */
export function classifyOverviewFolderMatch(input: {
  readonly folderPath: string;
  readonly rawCodeInput: string;
  readonly matchResult: MatchResult;
  readonly sheetFilterContext: SheetFilterContext | null;
  readonly matchSettings: BulkMatchSettings;
  readonly scanSignature: string;
  readonly now?: number;
}): BulkOverviewItem {
  const { folderPath, rawCodeInput, matchResult, sheetFilterContext, matchSettings, scanSignature, now } = input;
  const folderName = folderBaseName(folderPath);
  const missingCodes = matchResult.matches
    .filter((m) => m.status === "Missing")
    .map((m) => m.code);
  const duplicateCodes = matchResult.matches
    .filter((m) => m.status === "InputDuplicate" || m.status === "Duplicate")
    .map((m) => m.code);

  const hasMissing = matchResult.missing_count > 0 || missingCodes.length > 0;
  const hasDuplicate = matchResult.duplicate_count > 0 || duplicateCodes.length > 0;
  const hasFound = matchResult.found_count > 0;

  if (!hasMissing && !hasDuplicate && hasFound) {
    const readyItem = buildBulkReadyItem({
      folderPath,
      matchResult,
      rawCodeInput,
      sheetFilterContext,
      matchSettings,
      now,
    });
    return {
      folderPath,
      folderName,
      status: "ready",
      readyItem,
      rawCodeInput,
      matchResult: readyItem.matchResult,
      scanSignature,
      sheetFilterContext,
      foundCount: matchResult.found_count,
      missingCount: 0,
      duplicateCount: 0,
      totalCodes: matchResult.total_codes,
      missingCodes: [],
      duplicateCodes: [],
    };
  }

  const errorReason: BulkOverviewErrorReason =
    hasMissing && hasDuplicate
      ? "missing_and_duplicate"
      : hasMissing
        ? "missing"
        : hasDuplicate
          ? "duplicate"
          : "no_found_photos";

  return {
    folderPath,
    folderName,
    status: "error",
    rawCodeInput,
    matchResult,
    scanSignature,
    sheetFilterContext,
    foundCount: matchResult.found_count,
    missingCount: Math.max(matchResult.missing_count, missingCodes.length),
    duplicateCount: Math.max(matchResult.duplicate_count, duplicateCodes.length),
    totalCodes: matchResult.total_codes,
    missingCodes,
    duplicateCodes,
    errorReason,
  };
}

/** Builds an error overview item when Auto Find or disk scanning failed before matching. */
export function buildOverviewFailureItem(input: {
  readonly folderPath: string;
  readonly errorReason: BulkOverviewErrorReason;
  readonly errorDetail?: string;
  readonly rawCodeInput?: string;
  readonly sheetFilterContext?: SheetFilterContext | null;
}): BulkOverviewItem {
  return {
    folderPath: input.folderPath,
    folderName: folderBaseName(input.folderPath),
    status: "error",
    rawCodeInput: input.rawCodeInput,
    matchResult: null,
    sheetFilterContext: input.sheetFilterContext ?? null,
    foundCount: 0,
    missingCount: 0,
    duplicateCount: 0,
    totalCodes: 0,
    missingCodes: [],
    duplicateCodes: [],
    errorReason: input.errorReason,
    errorDetail: input.errorDetail,
  };
}

export interface BulkOverviewSummary {
  readonly readyItems: readonly BulkOverviewItem[];
  readonly errorItems: readonly BulkOverviewItem[];
  readonly readyCount: number;
  readonly errorCount: number;
  readonly totalReadyFiles: number;
}

export function summarizeOverviewScan(items: readonly BulkOverviewItem[]): BulkOverviewSummary {
  const readyItems: BulkOverviewItem[] = [];
  const errorItems: BulkOverviewItem[] = [];
  let totalReadyFiles = 0;

  for (const item of items) {
    if (item.status === "ready") {
      readyItems.push(item);
      totalReadyFiles += item.readyItem?.fileCount ?? item.foundCount;
    } else {
      errorItems.push(item);
    }
  }

  return {
    readyItems,
    errorItems,
    readyCount: readyItems.length,
    errorCount: errorItems.length,
    totalReadyFiles,
  };
}

export interface BulkOverviewExecutionPlan {
  readonly readyItems: readonly BulkReadyItem[];
  readonly errorBadges: Readonly<Record<string, BulkOverviewErrorBadge>>;
  readonly firstErrorItem: BulkOverviewItem | null;
}

/**
 * Turns Overview Scan results into the execution plan applied by "Bắt đầu kế hoạch":
 * - Every error-free ready folder goes straight into the ready queue (green dot).
 * - Every folder with errors gets an error badge and the first one is opened immediately for manual checking.
 */
export function buildOverviewPlan(items: readonly BulkOverviewItem[]): BulkOverviewExecutionPlan {
  const readyItems: BulkReadyItem[] = [];
  const errorBadges: Record<string, BulkOverviewErrorBadge> = {};
  let firstErrorItem: BulkOverviewItem | null = null;

  for (const item of items) {
    if (item.status === "ready" && item.readyItem) {
      readyItems.push(item.readyItem);
    } else {
      if (!firstErrorItem) {
        firstErrorItem = item;
      }
      errorBadges[item.folderPath] = {
        missingCount: item.missingCount,
        duplicateCount: item.duplicateCount,
        errorReason: item.errorReason ?? "missing",
        errorDetail: item.errorDetail,
      };
    }
  }

  return {
    readyItems,
    errorBadges,
    firstErrorItem,
  };
}
