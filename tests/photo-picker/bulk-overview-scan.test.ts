import test from "node:test";
import assert from "node:assert/strict";
import { useAppStore, type SheetFilterContext } from "../../src/core/stores/useAppStore.ts";
import {
  buildOverviewFailureItem,
  buildOverviewPlan,
  classifyOverviewFolderMatch,
  pickFoldersForOverviewScan,
  summarizeOverviewScan,
} from "../../src/modules/photo-picker/features/bulk/bulkOverview.ts";
import { buildBulkReadyItem } from "../../src/modules/photo-picker/features/bulk/bulkQueue.ts";
import type { MatchResult, MatchedPhoto, PhotoFile } from "../../src/core/types/index.ts";

function makePhoto(folder: string, name: string): PhotoFile {
  return {
    full_path: `${folder}/${name}`,
    filename: name,
    extension: "CR3",
    folder,
    size: 0,
    normalized_number: name.replace(/\D/g, ""),
  };
}

const MATCH_SETTINGS = {
  matchMode: "ExactNumber",
  regexPattern: "",
  scanOptions: { filter_raw: true, filter_jpg: false, recursive: true, exclude_paths: [] },
  allowedExtensions: null,
};

function makeSheetCtx(row: number, name: string): SheetFilterContext {
  return {
    profileId: "p1",
    spreadsheetId: "s1",
    tabTitle: "Edit 12/2026",
    matchedRow: row,
    jobName: name,
    folderName: name,
    statusColumnLetter: "G",
    statusValue: "Đã lọc",
  };
}

function makeMatchResult(
  folder: string,
  opts: { found?: string[]; missing?: string[]; inputDup?: string[]; fileDup?: string[] }
): MatchResult {
  const matches: MatchedPhoto[] = [];
  for (const code of opts.found ?? []) {
    const p = makePhoto(folder, `BEAR${code}.CR3`);
    matches.push({ code, photo: p, status: "Found", all_matches: [p] });
  }
  for (const code of opts.missing ?? []) {
    matches.push({ code, photo: null, status: "Missing", all_matches: [] });
  }
  for (const code of opts.inputDup ?? []) {
    matches.push({ code, photo: null, status: "InputDuplicate", all_matches: [] });
  }
  for (const code of opts.fileDup ?? []) {
    const p1 = makePhoto(folder, `A_${code}.CR3`);
    const p2 = makePhoto(folder, `B_${code}.CR3`);
    matches.push({ code, photo: p1, status: "Duplicate", all_matches: [p1, p2] });
  }
  const foundCount = (opts.found?.length ?? 0) + (opts.fileDup?.length ?? 0);
  const missingCount = opts.missing?.length ?? 0;
  const dupCount = (opts.inputDup?.length ?? 0) + (opts.fileDup?.length ?? 0);
  return {
    matches,
    found_count: foundCount,
    missing_count: missingCount,
    duplicate_count: dupCount,
    total_codes: matches.length,
  };
}

test("pickFoldersForOverviewScan skips customers already queued with green dot", () => {
  const readyA = buildBulkReadyItem({
    folderPath: "/day/A",
    matchResult: makeMatchResult("/day/A", { found: ["0001"] }),
    rawCodeInput: "0001",
    sheetFilterContext: null,
    matchSettings: MATCH_SETTINGS,
  });
  const sel = pickFoldersForOverviewScan(["/day/A", "/day/B", "/day/C"], { "/day/A": readyA });
  assert.deepEqual(sel.toScan, ["/day/B", "/day/C"]);
  assert.equal(sel.alreadyReadyCount, 1);
});

test("classifyOverviewFolderMatch marks error-free folder as ready and missing/duplicate folders as error", () => {
  // 1. Clean folder: 0 missing, 0 duplicate, >= 1 found -> READY
  const clean = classifyOverviewFolderMatch({
    folderPath: "/day/Khach_Sach",
    rawCodeInput: "0001\n0002",
    matchResult: makeMatchResult("/day/Khach_Sach", { found: ["0001", "0002"] }),
    sheetFilterContext: makeSheetCtx(4, "Khach_Sach"),
    matchSettings: MATCH_SETTINGS,
    scanSignature: "sig-clean",
    now: 100,
  });
  assert.equal(clean.status, "ready");
  assert.ok(clean.readyItem);
  assert.equal(clean.readyItem!.fileCount, 2);
  assert.equal(clean.readyItem!.sheetFilterContext?.matchedRow, 4);

  // 2. Missing code -> ERROR
  const missing = classifyOverviewFolderMatch({
    folderPath: "/day/Khach_Thieu",
    rawCodeInput: "0001\n9999",
    matchResult: makeMatchResult("/day/Khach_Thieu", { found: ["0001"], missing: ["9999"] }),
    sheetFilterContext: makeSheetCtx(5, "Khach_Thieu"),
    matchSettings: MATCH_SETTINGS,
    scanSignature: "sig-missing",
  });
  assert.equal(missing.status, "error");
  assert.equal(missing.readyItem, undefined);
  assert.equal(missing.errorReason, "missing");
  assert.deepEqual(missing.missingCodes, ["9999"]);

  // 3. Input duplicate -> ERROR (even when missing_count is 0!)
  const inputDup = classifyOverviewFolderMatch({
    folderPath: "/day/Khach_TrungMa",
    rawCodeInput: "0001\n0001",
    matchResult: makeMatchResult("/day/Khach_TrungMa", { found: ["0001"], inputDup: ["0001"] }),
    sheetFilterContext: makeSheetCtx(6, "Khach_TrungMa"),
    matchSettings: MATCH_SETTINGS,
    scanSignature: "sig-dup",
  });
  assert.equal(inputDup.status, "error");
  assert.equal(inputDup.readyItem, undefined);
  assert.equal(inputDup.errorReason, "duplicate");
  assert.deepEqual(inputDup.duplicateCodes, ["0001"]);

  // 4. File duplicate (multiple files on disk matching 1 code) -> ERROR
  const fileDup = classifyOverviewFolderMatch({
    folderPath: "/day/Khach_TrungFile",
    rawCodeInput: "0001",
    matchResult: makeMatchResult("/day/Khach_TrungFile", { fileDup: ["0001"] }),
    sheetFilterContext: makeSheetCtx(7, "Khach_TrungFile"),
    matchSettings: MATCH_SETTINGS,
    scanSignature: "sig-fdup",
  });
  assert.equal(fileDup.status, "error");
  assert.equal(fileDup.errorReason, "duplicate");
  assert.equal(fileDup.duplicateCount, 1);

  // 5. Both missing and duplicate -> ERROR ("missing_and_duplicate")
  const both = classifyOverviewFolderMatch({
    folderPath: "/day/Khach_CaHai",
    rawCodeInput: "0001\n0001\n9999",
    matchResult: makeMatchResult("/day/Khach_CaHai", {
      found: ["0001"],
      missing: ["9999"],
      inputDup: ["0001"],
    }),
    sheetFilterContext: null,
    matchSettings: MATCH_SETTINGS,
    scanSignature: "sig-both",
  });
  assert.equal(both.status, "error");
  assert.equal(both.errorReason, "missing_and_duplicate");
});

test("summarizeOverviewScan and buildOverviewPlan split ready vs error folders and apply cleanly to store", () => {
  const ready1 = classifyOverviewFolderMatch({
    folderPath: "/batch/Khach_1",
    rawCodeInput: "0001\n0002",
    matchResult: makeMatchResult("/batch/Khach_1", { found: ["0001", "0002"] }),
    sheetFilterContext: makeSheetCtx(10, "Khach_1"),
    matchSettings: MATCH_SETTINGS,
    scanSignature: "sig-1",
  });
  const err1 = classifyOverviewFolderMatch({
    folderPath: "/batch/Khach_2",
    rawCodeInput: "0003\n9999",
    matchResult: makeMatchResult("/batch/Khach_2", { found: ["0003"], missing: ["9999"] }),
    sheetFilterContext: makeSheetCtx(11, "Khach_2"),
    matchSettings: MATCH_SETTINGS,
    scanSignature: "sig-2",
  });
  const ready2 = classifyOverviewFolderMatch({
    folderPath: "/batch/Khach_3",
    rawCodeInput: "0004",
    matchResult: makeMatchResult("/batch/Khach_3", { found: ["0004"] }),
    sheetFilterContext: makeSheetCtx(12, "Khach_3"),
    matchSettings: MATCH_SETTINGS,
    scanSignature: "sig-3",
  });
  const err2 = buildOverviewFailureItem({
    folderPath: "/batch/Khach_4",
    errorReason: "no_codes_on_sheet",
    errorDetail: "No codes filled yet",
  });

  const allItems = [ready1, err1, ready2, err2];
  const summary = summarizeOverviewScan(allItems);
  assert.equal(summary.readyCount, 2);
  assert.equal(summary.errorCount, 2);
  assert.equal(summary.totalReadyFiles, 3);

  const plan = buildOverviewPlan(allItems);
  assert.equal(plan.readyItems.length, 2);
  assert.deepEqual(
    plan.readyItems.map((i) => i.folderPath),
    ["/batch/Khach_1", "/batch/Khach_3"]
  );
  assert.equal(plan.firstErrorItem?.folderPath, "/batch/Khach_2");
  assert.deepEqual(Object.keys(plan.errorBadges), ["/batch/Khach_2", "/batch/Khach_4"]);

  // Apply plan into Zustand store
  const st = useAppStore.getState();
  st.setPickerMode("bulk");
  st.clearInputFolders();
  st.addBatchInputFolders(["/batch/Khach_1", "/batch/Khach_2", "/batch/Khach_3", "/batch/Khach_4"]);
  useAppStore.getState().enqueueBulkItemsBatch(plan.readyItems);
  useAppStore.getState().setBulkOverviewErrors(plan.errorBadges);

  const afterPlan = useAppStore.getState();
  assert.ok(afterPlan.bulkReadyItems["/batch/Khach_1"]);
  assert.ok(afterPlan.bulkReadyItems["/batch/Khach_3"]);
  assert.equal(afterPlan.bulkReadyItems["/batch/Khach_2"], undefined);
  assert.equal(afterPlan.bulkOverviewErrors["/batch/Khach_2"]?.missingCount, 1);
  assert.equal(afterPlan.bulkOverviewErrors["/batch/Khach_4"]?.errorReason, "no_codes_on_sheet");

  // Manually queueing Khach_2 clears its overview error badge and lights up green dot
  const fixed2 = buildBulkReadyItem({
    folderPath: "/batch/Khach_2",
    matchResult: makeMatchResult("/batch/Khach_2", { found: ["0003"] }),
    rawCodeInput: "0003",
    sheetFilterContext: makeSheetCtx(11, "Khach_2"),
    matchSettings: MATCH_SETTINGS,
  });
  useAppStore.getState().enqueueBulkItem(fixed2);
  const afterFix = useAppStore.getState();
  assert.ok(afterFix.bulkReadyItems["/batch/Khach_2"]);
  assert.equal(afterFix.bulkOverviewErrors["/batch/Khach_2"], undefined);
  assert.equal(afterFix.bulkOverviewErrors["/batch/Khach_4"]?.errorReason, "no_codes_on_sheet");
});
