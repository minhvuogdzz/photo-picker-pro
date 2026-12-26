/**
 * Pure helpers for the "Lọc hàng loạt" (bulk filter) mode: each customer is scanned and checked one by
 * one, "Đưa vào hàng đợi" stores that customer's result, and one "Lọc tất cả" copies every ready customer.
 *
 * Kept free of React, Tauri and the store so it runs under `node --experimental-strip-types --test`.
 */
import type {
  CustomerFolderItem,
  MatchResult,
  MatchedPhoto,
  ScanOptions,
} from "../../../../core/types/index.ts";
import type { SheetFilterContext } from "../../../../core/stores/useAppStore.ts";

/** Match settings captured when a customer was queued, so the customer can be matched again identically. */
export interface BulkMatchSettings {
  readonly matchMode: string;
  readonly regexPattern: string;
  readonly scanOptions: ScanOptions & { readonly exclude_paths?: readonly string[] };
  readonly allowedExtensions: readonly string[] | null;
}

/** A customer that was scanned, checked and put into the bulk queue (green dot). */
export interface BulkReadyItem {
  readonly folderPath: string;
  readonly folderName: string;
  readonly rawCodeInput: string;
  /** The Google Sheet row of this customer, so the right row is marked "Đã lọc" after copying. */
  readonly sheetFilterContext: SheetFilterContext | null;
  /** `null` only when restored from a saved session that was too large to keep matches: matched again before copying. */
  readonly matchResult: MatchResult | null;
  readonly fileCount: number;
  readonly foundCount: number;
  readonly missingCount: number;
  readonly duplicateCount: number;
  readonly totalCodes: number;
  readonly missingCodes: readonly string[];
  readonly matchSettings: BulkMatchSettings;
  readonly queuedAt: number;
  /** Set when the last bulk run left this customer with copy errors or unfinished. */
  readonly lastRunErrorCount?: number;
}

export type BulkReadyMap = Readonly<Record<string, BulkReadyItem>>;

export interface BulkQueueFilter {
  readonly showReady: boolean;
  readonly showNotReady: boolean;
}

export const DEFAULT_BULK_QUEUE_FILTER: BulkQueueFilter = {
  showReady: true,
  showNotReady: true,
};

/** Live progress of a bulk run, counted in files and in customer folders. */
export interface BulkRunProgress {
  readonly stage: "preparing" | "copying";
  readonly filesDone: number;
  readonly filesTotal: number;
  readonly foldersDone: number;
  readonly foldersTotal: number;
  readonly currentFolderName: string | null;
  readonly filesPerSecond: number | null;
  readonly etaSeconds: number | null;
}

export interface BulkRunState {
  readonly status: "running" | "cancelling";
  readonly startedAt: number;
  readonly progress: BulkRunProgress;
}

export type BulkSheetState = "none" | "pending" | "updating" | "success" | "error";

export interface BulkReportRow {
  readonly folderPath: string;
  readonly folderName: string;
  readonly status: "done" | "error" | "cancelled";
  readonly copied: number;
  readonly skipped: number;
  readonly errors: number;
  readonly total: number;
  readonly errorSamples: readonly string[];
  readonly missingCodes: readonly string[];
  readonly sheetState: BulkSheetState;
  readonly sheetMessage?: string;
}

export interface BulkReport {
  readonly startedAt: number;
  readonly finishedAt: number;
  readonly cancelled: boolean;
  readonly outputFolder: string;
  readonly outputMode: string;
  readonly rows: readonly BulkReportRow[];
}

/** Shape returned by the Rust `copy_files_bulk` command. */
export interface BulkCopyGroupResult {
  readonly folder_path: string;
  readonly total: number;
  readonly processed: number;
  readonly success_count: number;
  readonly error_count: number;
  readonly skipped_count: number;
  readonly errors: readonly string[];
}

export interface BulkCopyResult {
  readonly groups: readonly BulkCopyGroupResult[];
  readonly cancelled: boolean;
  readonly elapsed_ms: number;
}

export interface BulkCopyProgressEvent {
  readonly files_done: number;
  readonly files_total: number;
  readonly folders_done: number;
  readonly folders_total: number;
  readonly current_folder: string | null;
  readonly files_per_second: number | null;
  readonly eta_seconds: number | null;
}

export function folderBaseName(path: string): string {
  const parts = path.replace(/\\/g, "/").split("/").filter(Boolean);
  return parts[parts.length - 1] || path;
}

function isCopyable(m: MatchedPhoto): boolean {
  return (m.status === "Found" || m.status === "Duplicate") && m.photo !== null;
}

/** Number of files one "Lọc" copies for this result (first match of each code, like the single copy). */
export function countCopyableFiles(matches: readonly MatchedPhoto[]): number {
  let n = 0;
  for (const m of matches) if (isCopyable(m)) n++;
  return n;
}

/**
 * Drops the redundant `all_matches` copy on plain "Found" codes (it only repeats `photo`), which roughly
 * halves the memory and saved-session size of a queued customer. Duplicates keep theirs for the error list.
 */
export function compactMatchResult(result: MatchResult): MatchResult {
  return {
    ...result,
    matches: result.matches.map((m) =>
      m.status === "Found" && m.all_matches.length <= 1 ? { ...m, all_matches: [] } : m
    ),
  };
}

export function buildBulkReadyItem(input: {
  readonly folderPath: string;
  readonly matchResult: MatchResult;
  readonly rawCodeInput: string;
  readonly sheetFilterContext: SheetFilterContext | null;
  readonly matchSettings: BulkMatchSettings;
  readonly now?: number;
}): BulkReadyItem {
  const compact = compactMatchResult(input.matchResult);
  return {
    folderPath: input.folderPath,
    folderName: folderBaseName(input.folderPath),
    rawCodeInput: input.rawCodeInput,
    sheetFilterContext: input.sheetFilterContext,
    matchResult: compact,
    fileCount: countCopyableFiles(compact.matches),
    foundCount: compact.found_count,
    missingCount: compact.missing_count,
    duplicateCount: compact.duplicate_count,
    totalCodes: compact.total_codes,
    missingCodes: compact.matches.filter((m) => m.status === "Missing").map((m) => m.code),
    matchSettings: input.matchSettings,
    queuedAt: input.now ?? Date.now(),
  };
}

/**
 * The customer to show after one is queued: the next one below it that is not ready yet, wrapping to the
 * top of the queue. `null` when every customer is ready.
 */
export function pickNextFolderToScan(
  queue: readonly string[],
  ready: BulkReadyMap,
  current: string | null
): string | null {
  if (queue.length === 0) return null;
  const start = current ? queue.indexOf(current) : -1;
  for (let step = 1; step <= queue.length; step++) {
    const folder = queue[(start + step + queue.length) % queue.length];
    if (folder !== current && !ready[folder]) return folder;
  }
  return null;
}

/**
 * Picks the next customer to focus after `removedFolder` is deleted or skipped from `queue`.
 * - In Bulk mode: jumps straight to the next unready folder after `removedFolder`'s position
 *   instead of snapping back to index 0 (which is usually an already-ready folder).
 * - In Queue (multi) mode, or when every remaining folder is ready: stays at the folder
 *   immediately after the removed position (clamped to the last item).
 */
export function pickNextFolderAfterRemoval(
  queue: readonly string[],
  ready: BulkReadyMap,
  removedFolder: string,
  isBulkMode: boolean
): string | null {
  const remaining = queue.filter((f) => f !== removedFolder);
  if (remaining.length === 0) return null;

  if (isBulkMode) {
    const nextUnready = pickNextFolderToScan(queue, ready, removedFolder);
    if (nextUnready) return nextUnready;
  }

  const removedIdx = queue.indexOf(removedFolder);
  if (removedIdx < 0) return remaining[0];
  return remaining[Math.min(removedIdx, remaining.length - 1)];
}

/** Filters bulk queue folders by Ready ("Đã sẵn sàng") and Not-ready ("Chưa sẵn sàng") checkboxes. */
export function filterBulkQueueFolders(
  folders: readonly string[],
  ready: BulkReadyMap,
  filter: BulkQueueFilter
): string[] {
  return folders.filter((folder) => {
    const isReady = Boolean(ready[folder]);
    return isReady ? filter.showReady : filter.showNotReady;
  });
}

function normalizedName(name: string): string {
  return name.normalize("NFC").trim().toLocaleLowerCase();
}

/** Other folders whose last path part equals `folderPath`'s: their photos would land in the same output folder. */
export function findSameNameFolders(folderPath: string, candidates: readonly string[]): string[] {
  const target = normalizedName(folderBaseName(folderPath));
  return candidates.filter((c) => c !== folderPath && normalizedName(folderBaseName(c)) === target);
}

/** Ready customers in queue order (the order they are copied and reported in). */
export function orderedReadyItems(queue: readonly string[], ready: BulkReadyMap): BulkReadyItem[] {
  const items: BulkReadyItem[] = [];
  for (const folder of queue) {
    const item = ready[folder];
    if (item) items.push(item);
  }
  return items;
}

export interface BulkQueueSummary {
  readonly queueCount: number;
  readonly readyCount: number;
  readonly fileCount: number;
  readonly customersWithMissing: number;
  /** Groups of ready customers that share a folder name (only matters for "Folder" output). */
  readonly sameNameGroups: readonly (readonly string[])[];
}

export function summarizeBulkQueue(queue: readonly string[], ready: BulkReadyMap): BulkQueueSummary {
  const items = orderedReadyItems(queue, ready);
  const byName = new Map<string, string[]>();
  let fileCount = 0;
  let customersWithMissing = 0;
  for (const item of items) {
    fileCount += item.fileCount;
    if (item.missingCount > 0) customersWithMissing++;
    const key = normalizedName(item.folderName);
    byName.set(key, [...(byName.get(key) ?? []), item.folderPath]);
  }
  return {
    queueCount: queue.length,
    readyCount: items.length,
    fileCount,
    customersWithMissing,
    sameNameGroups: [...byName.values()].filter((g) => g.length > 1),
  };
}

/** Turns the Rust bulk result into one report row per customer, in queue order. */
export function buildBulkReportRows(
  items: readonly BulkReadyItem[],
  result: BulkCopyResult
): BulkReportRow[] {
  const byFolder = new Map(result.groups.map((g) => [g.folder_path, g]));
  return items.map((item) => {
    const g = byFolder.get(item.folderPath);
    const total = g?.total ?? item.fileCount;
    const processed = g?.processed ?? 0;
    const errors = g?.error_count ?? 0;
    const copied = g?.success_count ?? 0;
    const skipped = g?.skipped_count ?? 0;
    const status: BulkReportRow["status"] =
      errors > 0 ? "error" : processed < total ? "cancelled" : "done";
    const touchedSheet = status === "done" && copied + skipped > 0;
    return {
      folderPath: item.folderPath,
      folderName: item.folderName,
      status,
      copied,
      skipped,
      errors,
      total,
      errorSamples: (g?.errors ?? []).slice(0, 5),
      missingCodes: item.missingCodes,
      sheetState: touchedSheet ? "pending" : "none",
    };
  });
}

export interface BulkReportTotals {
  readonly customers: number;
  readonly done: number;
  readonly failed: number;
  readonly unfinished: number;
  readonly copied: number;
  readonly skipped: number;
  readonly errors: number;
  readonly missingCodes: number;
}

export function bulkReportTotals(rows: readonly BulkReportRow[]): BulkReportTotals {
  return rows.reduce<BulkReportTotals>(
    (acc, r) => ({
      customers: acc.customers + 1,
      done: acc.done + (r.status === "done" ? 1 : 0),
      failed: acc.failed + (r.status === "error" ? 1 : 0),
      unfinished: acc.unfinished + (r.status === "cancelled" ? 1 : 0),
      copied: acc.copied + r.copied,
      skipped: acc.skipped + r.skipped,
      errors: acc.errors + r.errors,
      missingCodes: acc.missingCodes + r.missingCodes.length,
    }),
    { customers: 0, done: 0, failed: 0, unfinished: 0, copied: 0, skipped: 0, errors: 0, missingCodes: 0 }
  );
}

/** Plain-text report for the clipboard: one line per customer. `tr` picks the Vietnamese or English text. */
export function formatBulkReportText(
  report: BulkReport,
  tr: (vi: string, en: string) => string
): string {
  const totals = bulkReportTotals(report.rows);
  const lines = [
    tr(
      `Lọc hàng loạt: ${totals.done}/${totals.customers} khách xong, ${totals.copied} file đã lọc, ${totals.skipped} bỏ qua, ${totals.errors} lỗi`,
      `Bulk filter: ${totals.done}/${totals.customers} customers done, ${totals.copied} files copied, ${totals.skipped} skipped, ${totals.errors} errors`
    ),
  ];
  for (const r of report.rows) {
    const state =
      r.status === "done" ? tr("Xong", "Done") : r.status === "error" ? tr("Lỗi", "Error") : tr("Chưa xong", "Unfinished");
    let line = `${r.folderName}: ${state} · ${r.copied}/${r.total} file`;
    if (r.skipped > 0) line += tr(` · ${r.skipped} bỏ qua`, ` · ${r.skipped} skipped`);
    if (r.errors > 0) line += tr(` · ${r.errors} lỗi`, ` · ${r.errors} errors`);
    if (r.missingCodes.length > 0) line += tr(` · sai mã: ${r.missingCodes.join(", ")}`, ` · missing: ${r.missingCodes.join(", ")}`);
    lines.push(line);
  }
  return lines.join("\n");
}

// --- Saved session (survives closing the app) ---

export const BULK_SESSION_STORAGE_KEY = "mvd_picker_bulk_session_v1";
/** Above this many characters the saved session drops the matches (they are rebuilt before copying). */
export const BULK_SESSION_MAX_CHARS = 2_500_000;

export interface BulkSession {
  readonly folders: readonly CustomerFolderItem[];
  readonly ready: BulkReadyMap;
  readonly scanCompleted: boolean;
}

export function serializeBulkSession(session: BulkSession, maxChars = BULK_SESSION_MAX_CHARS): string {
  const full = JSON.stringify({ v: 1, ...session });
  if (full.length <= maxChars) return full;
  const lightReady: Record<string, BulkReadyItem> = {};
  for (const [folder, item] of Object.entries(session.ready)) {
    lightReady[folder] = { ...item, matchResult: null };
  }
  return JSON.stringify({ v: 1, ...session, ready: lightReady });
}

function isReadyItem(value: unknown): value is BulkReadyItem {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.folderPath === "string" &&
    typeof v.rawCodeInput === "string" &&
    typeof v.fileCount === "number" &&
    !!v.matchSettings &&
    typeof v.matchSettings === "object" &&
    (v.matchResult === null || (typeof v.matchResult === "object" && Array.isArray((v.matchResult as MatchResult).matches)))
  );
}

/** Reads a saved session; anything malformed is dropped instead of breaking the app. */
export function parseBulkSession(raw: string | null | undefined): BulkSession | null {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw);
    if (!data || data.v !== 1 || !Array.isArray(data.folders)) return null;
    const folders: CustomerFolderItem[] = data.folders.filter(
      (f: unknown): f is CustomerFolderItem =>
        !!f && typeof f === "object" && typeof (f as CustomerFolderItem).folder_path === "string"
    );
    const known = new Set(folders.map((f) => f.folder_path));
    const ready: Record<string, BulkReadyItem> = {};
    if (data.ready && typeof data.ready === "object") {
      for (const [folder, item] of Object.entries(data.ready as Record<string, unknown>)) {
        if (isReadyItem(item) && item.folderPath === folder && known.has(folder)) {
          ready[folder] = { ...item, folderName: item.folderName || folderBaseName(folder) };
        }
      }
    }
    return {
      folders,
      ready,
      scanCompleted: Boolean(data.scanCompleted) && Object.keys(ready).length > 0,
    };
  } catch {
    return null;
  }
}
