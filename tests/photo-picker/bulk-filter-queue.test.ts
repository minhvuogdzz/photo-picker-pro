import test from "node:test";
import assert from "node:assert/strict";
import { useAppStore, type SheetFilterContext } from "../../src/core/stores/useAppStore.ts";
import {
  DEFAULT_BULK_QUEUE_FILTER,
  buildBulkReadyItem,
  buildBulkReportRows,
  bulkReportTotals,
  countCopyableFiles,
  filterBulkQueueFolders,
  findSameNameFolders,
  formatBulkReportText,
  orderedReadyItems,
  parseBulkSession,
  pickNextFolderAfterRemoval,
  pickNextFolderToScan,
  serializeBulkSession,
  summarizeBulkQueue,
  type BulkReadyItem,
} from "../../src/modules/photo-picker/features/bulk/bulkQueue.ts";
import type { MatchResult, MatchedPhoto, PhotoFile } from "../../src/core/types/index.ts";

function photo(folder: string, name: string): PhotoFile {
  return {
    full_path: `${folder}/${name}`,
    filename: name,
    extension: "CR3",
    folder,
    size: 1,
    normalized_number: name.replace(/\D/g, ""),
  };
}

function matchResultFor(folder: string, found: string[], missing: string[] = []): MatchResult {
  const matches: MatchedPhoto[] = [
    ...found.map((n) => {
      const p = photo(folder, `IMG_${n}.CR3`);
      return { code: n, photo: p, status: "Found" as const, all_matches: [p] };
    }),
    ...missing.map((n) => ({ code: n, photo: null, status: "Missing" as const, all_matches: [] })),
  ];
  return {
    matches,
    found_count: found.length,
    missing_count: missing.length,
    duplicate_count: 0,
    total_codes: found.length + missing.length,
  };
}

const SETTINGS = {
  matchMode: "ExactNumber",
  regexPattern: "",
  scanOptions: { filter_raw: true, filter_jpg: false, recursive: true },
  allowedExtensions: null,
};

function readyItem(folder: string, found: string[], missing: string[] = [], ctx: SheetFilterContext | null = null): BulkReadyItem {
  return buildBulkReadyItem({
    folderPath: folder,
    matchResult: matchResultFor(folder, found, missing),
    rawCodeInput: [...found, ...missing].join("\n"),
    sheetFilterContext: ctx,
    matchSettings: SETTINGS,
    now: 1,
  });
}

function sheetCtx(row: number, folderName: string): SheetFilterContext {
  return {
    profileId: "p",
    spreadsheetId: "s",
    tabTitle: "Edit 12/2026",
    matchedRow: row,
    jobName: folderName,
    folderName,
    statusColumnLetter: "G",
    statusValue: "Đã lọc",
  };
}

test("bulk item: counts copyable files, lists missing codes, drops redundant all_matches", () => {
  const item = readyItem("/d/Linh", ["0001", "0002"], ["0099"]);
  assert.equal(item.fileCount, 2);
  assert.equal(item.missingCount, 1);
  assert.deepEqual(item.missingCodes, ["0099"]);
  assert.equal(item.folderName, "Linh");
  assert.ok(item.matchResult);
  assert.ok(item.matchResult!.matches.filter((m) => m.status === "Found").every((m) => m.all_matches.length === 0));
  assert.equal(countCopyableFiles(item.matchResult!.matches), 2);
});

test("next customer to scan: skips ready ones and wraps to the top", () => {
  const queue = ["/a", "/b", "/c", "/d"];
  const ready = { "/b": readyItem("/b", ["1"]), "/c": readyItem("/c", ["2"]) };
  assert.equal(pickNextFolderToScan(queue, ready, "/a"), "/d");
  assert.equal(pickNextFolderToScan(queue, { ...ready, "/d": readyItem("/d", ["3"]) }, "/a"), null);
  assert.equal(pickNextFolderToScan(queue, ready, "/d"), "/a");
  assert.equal(pickNextFolderToScan(queue, {}, null), "/a");
  assert.equal(pickNextFolderToScan([], {}, null), null);
});

test("same folder name detection ignores case, accents form and spacing", () => {
  const others = ["/Ngay 1/Linh ", "/Ngay 2/linh", "/Ngay 2/Trang"];
  assert.deepEqual(findSameNameFolders("/Ngay 3/Linh", others), ["/Ngay 1/Linh ", "/Ngay 2/linh"]);
  assert.deepEqual(findSameNameFolders("/Ngay 3/Vy", others), []);
});

test("queue summary counts only ready customers still in the queue, in queue order", () => {
  const ready = {
    "/x/Linh": readyItem("/x/Linh", ["1", "2"], ["9"]),
    "/y/Linh": readyItem("/y/Linh", ["3"]),
    "/gone": readyItem("/gone", ["4"]),
  };
  const queue = ["/y/Linh", "/z", "/x/Linh"];
  const s = summarizeBulkQueue(queue, ready);
  assert.equal(s.readyCount, 2);
  assert.equal(s.queueCount, 3);
  assert.equal(s.fileCount, 3);
  assert.equal(s.customersWithMissing, 1);
  assert.deepEqual(s.sameNameGroups, [["/y/Linh", "/x/Linh"]]);
  assert.deepEqual(orderedReadyItems(queue, ready).map((i) => i.folderPath), ["/y/Linh", "/x/Linh"]);
});

test("report rows: done, error and unfinished customers; only done ones go to the Sheet", () => {
  const items = [readyItem("/a", ["1", "2"]), readyItem("/b", ["3"], ["8"]), readyItem("/c", ["4"])];
  const rows = buildBulkReportRows(items, {
    cancelled: true,
    elapsed_ms: 10,
    groups: [
      { folder_path: "/a", total: 2, processed: 2, success_count: 1, skipped_count: 1, error_count: 0, errors: [] },
      { folder_path: "/b", total: 1, processed: 1, success_count: 0, skipped_count: 0, error_count: 1, errors: ["disk full"] },
      { folder_path: "/c", total: 1, processed: 0, success_count: 0, skipped_count: 0, error_count: 0, errors: [] },
    ],
  });
  assert.deepEqual(rows.map((r) => r.status), ["done", "error", "cancelled"]);
  assert.deepEqual(rows.map((r) => r.sheetState), ["pending", "none", "none"]);
  assert.deepEqual(rows[1].missingCodes, ["8"]);
  const totals = bulkReportTotals(rows);
  assert.equal(totals.done, 1);
  assert.equal(totals.failed, 1);
  assert.equal(totals.unfinished, 1);
  assert.equal(totals.copied, 1);
  assert.equal(totals.skipped, 1);
  const text = formatBulkReportText(
    { startedAt: 0, finishedAt: 1, cancelled: true, outputFolder: "/out", outputMode: "Folder", rows },
    (vi) => vi
  );
  assert.match(text, /1\/3 khách xong/);
  assert.match(text, /b: Lỗi .* sai mã: 8/);
});

test("saved session round-trips, and drops matches when too large", () => {
  const ready = { "/a": readyItem("/a", ["1"]) };
  const folders = [
    { folder_path: "/a", folder_name: "a", image_count: 0 },
    { folder_path: "/b", folder_name: "b", image_count: 0 },
  ];
  const restored = parseBulkSession(serializeBulkSession({ folders, ready, scanCompleted: true }));
  assert.ok(restored);
  assert.equal(restored!.folders.length, 2);
  assert.equal(restored!.ready["/a"].fileCount, 1);
  assert.ok(restored!.ready["/a"].matchResult);
  assert.equal(restored!.scanCompleted, true);

  const light = parseBulkSession(serializeBulkSession({ folders, ready, scanCompleted: false }, 10));
  assert.equal(light!.ready["/a"].matchResult, null);
  assert.equal(light!.ready["/a"].rawCodeInput, "1");

  // Ready items whose folder is no longer in the queue, or broken data, are dropped.
  const orphan = parseBulkSession(serializeBulkSession({ folders: [folders[1]], ready, scanCompleted: true }));
  assert.deepEqual(Object.keys(orphan!.ready), []);
  assert.equal(orphan!.scanCompleted, false);
  assert.equal(parseBulkSession("{not json"), null);
  assert.equal(parseBulkSession(JSON.stringify({ v: 2, folders: [] })), null);
});

test("store: switching customers never keeps the previous customer's Sheet row", () => {
  const store = useAppStore.getState();
  store.setPickerMode("multi");
  store.clearInputFolders();
  store.addBatchInputFolders(["/q/A", "/q/B"]);
  store.selectSingleInputFolder("/q/A");
  useAppStore.getState().setSheetFilterContext(sheetCtx(12, "A"));
  useAppStore.getState().selectSingleInputFolder("/q/B");
  assert.equal(useAppStore.getState().sheetFilterContext, null);
});

test("store: bulk mode loads a queued customer's codes and clears them for the next one", () => {
  const store = useAppStore.getState();
  store.setPickerMode("bulk");
  store.clearInputFolders();
  store.addBatchInputFolders(["/q/A", "/q/B", "/q/C"]);
  const s0 = useAppStore.getState();
  assert.equal(s0.autoFindEnabled, false);

  s0.selectSingleInputFolder("/q/A");
  useAppStore.getState().setRawCodeInput("1\n2");
  const itemA = readyItem("/q/A", ["1", "2"], [], sheetCtx(5, "A"));
  useAppStore.getState().enqueueBulkItem(itemA);
  assert.equal(useAppStore.getState().bulkEditorSource, "/q/A");

  // Next customer starts blank instead of inheriting A's codes.
  useAppStore.getState().selectSingleInputFolder("/q/B");
  let s = useAppStore.getState();
  assert.equal(s.rawCodeInput, "");
  assert.equal(s.sheetFilterContext, null);
  assert.equal(s.matchResult, null);

  // Codes typed for an unqueued customer survive switching between unqueued customers.
  s.setRawCodeInput("7");
  useAppStore.getState().selectSingleInputFolder("/q/C");
  assert.equal(useAppStore.getState().rawCodeInput, "7");

  // Going back to A shows exactly what was queued, Sheet row included.
  useAppStore.getState().selectSingleInputFolder("/q/A");
  s = useAppStore.getState();
  assert.equal(s.rawCodeInput, "1\n2");
  assert.equal(s.matchResult?.found_count, 2);
  assert.equal(s.sheetFilterContext?.matchedRow, 5);
  assert.equal(s.phase, "matched");
});

test("store: removing a customer drops its green dot and unlocks scanning when none are left", () => {
  const store = useAppStore.getState();
  store.setPickerMode("bulk");
  store.clearInputFolders();
  store.addBatchInputFolders(["/r/A", "/r/B"]);
  useAppStore.getState().enqueueBulkItem(readyItem("/r/A", ["1"]));
  useAppStore.getState().setBulkScanCompleted(true);
  useAppStore.getState().removeInputFolder("/r/A");
  const s = useAppStore.getState();
  assert.deepEqual(Object.keys(s.bulkReadyItems), []);
  assert.equal(s.bulkScanCompleted, false);
});

test("store: queued customers come back after a trip to another mode", () => {
  const store = useAppStore.getState();
  store.setPickerMode("bulk");
  store.clearInputFolders();
  store.addBatchInputFolders(["/m/A", "/m/B"]);
  useAppStore.getState().enqueueBulkItem(readyItem("/m/B", ["1"]));
  useAppStore.getState().setPickerMode("single");
  assert.equal(useAppStore.getState().inputFolders.length, 1);
  useAppStore.getState().setPickerMode("bulk");
  const s = useAppStore.getState();
  assert.ok(s.inputFolders.includes("/m/B"));
  assert.ok(s.bulkReadyItems["/m/B"]);
});

test("store: finishing a run trashes done customers and keeps failed ones marked", () => {
  const store = useAppStore.getState();
  store.setPickerMode("bulk");
  store.clearInputFolders();
  store.clearEjectedCustomers();
  store.addBatchInputFolders(["/f/A", "/f/B", "/f/C"]);
  for (const f of ["/f/A", "/f/B"]) useAppStore.getState().enqueueBulkItem(readyItem(f, ["1"]));
  useAppStore.getState().setBulkScanCompleted(true);
  useAppStore.getState().finishBulkRun({ completed: [{ folderPath: "/f/A", copyCount: 1 }], failed: { "/f/B": 2 } });
  const s = useAppStore.getState();
  assert.deepEqual(s.inputFolders, ["/f/B", "/f/C"]);
  assert.deepEqual(s.selectedInputFolders, ["/f/B"]);
  assert.equal(s.bulkReadyItems["/f/B"].lastRunErrorCount, 2);
  assert.equal(s.bulkScanCompleted, true);
  assert.equal(s.ejectedCustomers[0].folderPath, "/f/A");
  assert.equal(s.ejectedCustomers[0].copyCount, 1);
  assert.equal(s.phase, "idle");
});

test("filterBulkQueueFolders filters Ready and Not-ready folders across all checkbox states", () => {
  const queue = ["/q/R1", "/q/E1", "/q/R2", "/q/E2"];
  const ready = {
    "/q/R1": readyItem("/q/R1", ["1"]),
    "/q/R2": readyItem("/q/R2", ["2"]),
  };

  assert.deepEqual(filterBulkQueueFolders(queue, ready, DEFAULT_BULK_QUEUE_FILTER), queue);
  assert.deepEqual(
    filterBulkQueueFolders(queue, ready, { showReady: true, showNotReady: false }),
    ["/q/R1", "/q/R2"]
  );
  assert.deepEqual(
    filterBulkQueueFolders(queue, ready, { showReady: false, showNotReady: true }),
    ["/q/E1", "/q/E2"]
  );
  assert.deepEqual(
    filterBulkQueueFolders(queue, ready, { showReady: false, showNotReady: false }),
    []
  );
});

test("pickNextFolderAfterRemoval advances to next unready folder instead of snapping to index 0", () => {
  const queue = ["/q/R0", "/q/R1", "/q/E2", "/q/R3", "/q/E4", "/q/R5"];
  const ready = {
    "/q/R0": readyItem("/q/R0", ["1"]),
    "/q/R1": readyItem("/q/R1", ["2"]),
    "/q/R3": readyItem("/q/R3", ["3"]),
    "/q/R5": readyItem("/q/R5", ["4"]),
  };

  // Bulk mode: removing E2 jumps forward to E4 (skips ready R0, R1, R3)
  assert.equal(pickNextFolderAfterRemoval(queue, ready, "/q/E2", true), "/q/E4");

  // Bulk mode: removing E4 wraps to E2 (still skips ready R0)
  assert.equal(pickNextFolderAfterRemoval(queue, ready, "/q/E4", true), "/q/E2");

  // Bulk mode when all remaining folders are ready: stays at neighbor (R3), not R0
  const allOtherReady = { ...ready, "/q/E4": readyItem("/q/E4", ["5"]) };
  assert.equal(pickNextFolderAfterRemoval(queue, allOtherReady, "/q/E2", true), "/q/R3");

  // Multi mode: removing index 2 moves to index 3 (R3), never jumps back to index 0
  assert.equal(pickNextFolderAfterRemoval(queue, {}, "/q/E2", false), "/q/R3");
  // Multi mode: removing last item clamps to previous item (E4)
  assert.equal(pickNextFolderAfterRemoval(queue, {}, "/q/R5", false), "/q/E4");
  assert.equal(pickNextFolderAfterRemoval(["/only"], {}, "/only", true), null);
});

test("store: removing an active error folder in bulk mode advances to next unready folder, not index 0", () => {
  const store = useAppStore.getState();
  store.setPickerMode("bulk");
  store.clearInputFolders();
  store.addBatchInputFolders(["/b/R0", "/b/E1", "/b/R2", "/b/E3", "/b/R4"]);
  useAppStore.getState().enqueueBulkItemsBatch([
    readyItem("/b/R0", ["1"]),
    readyItem("/b/R2", ["2"]),
    readyItem("/b/R4", ["3"]),
  ]);

  // Focus E1 and remove it -> must jump straight to E3, NEVER back to R0
  useAppStore.getState().selectSingleInputFolder("/b/E1");
  useAppStore.getState().removeInputFolder("/b/E1");
  assert.deepEqual(useAppStore.getState().selectedInputFolders, ["/b/E3"]);

  // Remove the last unready folder E3 -> falls back to neighbor R4 and hydrates its ready data
  useAppStore.getState().removeInputFolder("/b/E3");
  const afterAllReady = useAppStore.getState();
  assert.deepEqual(afterAllReady.selectedInputFolders, ["/b/R4"]);
  assert.equal(afterAllReady.rawCodeInput, "3");
  assert.equal(afterAllReady.bulkEditorSource, "/b/R4");
  assert.equal(afterAllReady.phase, "matched");
});

test("store: bulkQueueFilter toggles cleanly and resets on clear/scan-complete", () => {
  const store = useAppStore.getState();
  store.setPickerMode("bulk");
  store.clearInputFolders();
  assert.deepEqual(useAppStore.getState().bulkQueueFilter, DEFAULT_BULK_QUEUE_FILTER);

  store.addBatchInputFolders(["/flt/A", "/flt/B"]);
  useAppStore.getState().enqueueBulkItem(readyItem("/flt/A", ["1"]));
  useAppStore.getState().setBulkQueueFilter({ showReady: false, showNotReady: true });
  assert.deepEqual(useAppStore.getState().bulkQueueFilter, { showReady: false, showNotReady: true });

  // Finishing scan reveals ready folders again so user sees the locked list
  useAppStore.getState().setBulkScanCompleted(true);
  assert.deepEqual(useAppStore.getState().bulkQueueFilter, DEFAULT_BULK_QUEUE_FILTER);

  // Adding a new unready folder while showNotReady is false re-enables showNotReady
  useAppStore.getState().setBulkScanCompleted(false);
  useAppStore.getState().setBulkQueueFilter({ showReady: true, showNotReady: false });
  useAppStore.getState().addInputFolder("/flt/C");
  assert.deepEqual(useAppStore.getState().bulkQueueFilter, { showReady: true, showNotReady: true });

  // Clearing queue resets filter to default
  useAppStore.getState().setBulkQueueFilter({ showReady: false, showNotReady: true });
  useAppStore.getState().clearInputFolders();
  assert.deepEqual(useAppStore.getState().bulkQueueFilter, DEFAULT_BULK_QUEUE_FILTER);
});
