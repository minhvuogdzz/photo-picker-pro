import test from "node:test";
import assert from "node:assert/strict";
import { useAppStore, type SheetFilterContext } from "../../src/core/stores/useAppStore.ts";
import {
  buildBulkReadyItem,
  buildBulkReportRows,
  bulkReportTotals,
  countCopyableFiles,
  findSameNameFolders,
  formatBulkReportText,
  orderedReadyItems,
  parseBulkSession,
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
