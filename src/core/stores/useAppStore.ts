import { create } from "zustand";
import type {
  AppPhase,
  CustomerCode,
  MatchResult,
  PhotoFile,
  MainTab,
  CopyResult,
  ProgressEvent,
  PickerMode,
  CustomerFolderItem,
} from "@/core/types";
import type {
  BulkQueueFilter,
  BulkReadyItem,
  BulkReadyMap,
  BulkReport,
  BulkReportRow,
  BulkRunState,
} from "../../modules/photo-picker/features/bulk/bulkQueue.ts";
import type {
  BulkOverviewErrorBadge,
  BulkOverviewScanState,
} from "../../modules/photo-picker/features/bulk/bulkOverview.ts";
import {
  BULK_SESSION_STORAGE_KEY,
  DEFAULT_BULK_QUEUE_FILTER,
  folderBaseName,
  parseBulkSession,
  pickNextFolderAfterRemoval,
  pickNextFolderToScan,
  serializeBulkSession,
} from "../../modules/photo-picker/features/bulk/bulkQueue.ts";

/** Lọc nhiều khách and Lọc hàng loạt both work from a customer queue. */
export function isQueuePickerMode(mode: PickerMode): boolean {
  return mode === "multi" || mode === "bulk";
}

interface AppState {
  // Navigation
  readonly activeTab: MainTab;
  setActiveTab: (tab: MainTab) => void;

  readonly activeModule: string;
  setActiveModule: (module: string) => void;

  readonly hasSeenWelcome: boolean;
  setHasSeenWelcome: (val: boolean) => void;

  // App Transition
  readonly sidebarCollapsed: boolean;
  setSidebarCollapsed: (val: boolean) => void;

  readonly lastClickPos: { x: number; y: number } | null;
  setLastClickPos: (pos: { x: number; y: number } | null) => void;

  // Drag and Drop Zone
  readonly activeDropZone: "input" | "sync" | null;
  setActiveDropZone: (zone: "input" | "sync" | null) => void;

  // Sync folders
  readonly syncFolders: string[];
  addSyncFolders: (folders: string[]) => void;
  removeSyncFolder: (folder: string) => void;
  clearSyncFolders: () => void;

  // Mode: Single customer vs Multi-customer batch queue
  readonly pickerMode: PickerMode;
  setPickerMode: (mode: PickerMode) => void;

  // Auto Find mode (Auto next customer sheet extraction)
  readonly autoFindEnabled: boolean;
  setAutoFindEnabled: (val: boolean) => void;
  readonly isAutoFinding: boolean;
  setIsAutoFinding: (val: boolean) => void;
  readonly autoFindStatus: AutoFindProcessStatus | null;
  setAutoFindStatus: (status: AutoFindProcessStatus | null) => void;

  // Ejected customers & Trash Can
  readonly ejectedCustomers: EjectedCustomerItem[];
  addEjectedCustomer: (item: { folderPath: string; folderName: string; copyCount?: number; dayName?: string }) => void;
  restoreEjectedCustomer: (folderPath: string) => void;
  clearEjectedCustomers: () => void;
  readonly isTrashModalOpen: boolean;
  setIsTrashModalOpen: (open: boolean) => void;

  // Crumpled paper toss animation trigger
  readonly tossAnimationTrigger: {
    id: number;
    folderName: string;
    startPos?: { x: number; y: number };
  } | null;
  triggerTossAnimation: (folderName: string, startPos?: { x: number; y: number }) => void;

  // Input folders & Batch Customer Queue
  readonly inputFolders: string[];
  readonly selectedInputFolders: string[];
  readonly batchCustomerFolders: CustomerFolderItem[];
  addInputFolder: (folder: string) => void;
  addBatchInputFolders: (items: (CustomerFolderItem | string)[]) => void;
  selectSingleInputFolder: (folder: string) => void;
  removeInputFolder: (folder: string) => void;
  clearInputFolders: () => void;
  toggleInputFolderSelection: (folder: string) => void;
  setBatchCustomerFolders: (folders: CustomerFolderItem[]) => void;

  // Post-filter completion removal prompt
  readonly dontAskRemoveCompleted: boolean;
  setDontAskRemoveCompleted: (val: boolean) => void;
  readonly completedCustomerPendingRemoval: { folderPath: string; folderName: string } | null;
  setCompletedCustomerPendingRemoval: (item: { folderPath: string; folderName: string } | null) => void;

  // Customer codes
  readonly rawCodeInput: string;
  readonly parsedCodes: CustomerCode[];
  setRawCodeInput: (input: string) => void;
  setParsedCodes: (codes: CustomerCode[]) => void;
  readonly codeLineFocusRequest: CodeLineFocusRequest | null;
  requestCodeLineFocus: (lineIndex: number, code?: string) => void;
  clearCodeLineFocusRequest: () => void;

  // Scan results
  readonly scannedFiles: PhotoFile[];
  setScannedFiles: (files: PhotoFile[]) => void;
  readonly lastScanSignature: string | null;
  setLastScanSignature: (sig: string | null) => void;

  // Match results
  readonly matchResult: MatchResult | null;
  setMatchResult: (result: MatchResult | null) => void;

  // Copy results
  readonly copyResult: CopyResult | null;
  setCopyResult: (result: CopyResult | null) => void;

  // Output folder
  readonly outputFolder: string;
  readonly studioOutputFolder: string;
  readonly outputMode: import("@/core/types").OutputMode;
  setOutputFolder: (folder: string) => void;
  setStudioOutputFolder: (folder: string) => void;
  setOutputMode: (mode: import("@/core/types").OutputMode) => void;

  // App phase
  readonly phase: AppPhase;
  setPhase: (phase: AppPhase) => void;

  // Progress
  readonly progress: ProgressEvent | null;
  setProgress: (progress: ProgressEvent | null) => void;

  // Scan Options
  readonly scanOptions: import("@/core/types").ScanOptions;
  setScanOptions: (options: Partial<import("@/core/types").ScanOptions>) => void;

  // Opt-in Cascading File Extension Inheritance (.CR2, .CR3, .ARW, .NEF, etc.)
  readonly inheritExtensionEnabled: boolean;
  setInheritExtensionEnabled: (enabled: boolean) => void;
  readonly inheritedExtensions: string[];
  setInheritedExtensions: (exts: string[]) => void;
  toggleInheritedExtension: (ext: string) => void;

  // Match mode
  readonly matchMode: string;
  setMatchMode: (mode: string) => void;

  // Regex pattern
  readonly regexPattern: string;
  setRegexPattern: (pattern: string) => void;

  // Google Sheets Auto-Update on Filter Complete
  readonly sheetFilterContext: SheetFilterContext | null;
  setSheetFilterContext: (ctx: SheetFilterContext | null) => void;
  readonly sheetUpdateStatus: SheetUpdateStatus | null;
  setSheetUpdateStatus: (status: SheetUpdateStatus | null) => void;

  // Lọc hàng loạt (bulk filter): customers scanned one by one, copied together
  /** Customers put into the bulk queue (green dot), by folder path. */
  readonly bulkReadyItems: BulkReadyMap;
  /** "Hoàn tất quét" pressed: scanning is locked and "Lọc tất cả" is available. */
  readonly bulkScanCompleted: boolean;
  /** Folder whose stored codes are shown in the editor, so switching to another customer clears them. */
  readonly bulkEditorSource: string | null;
  readonly bulkRun: BulkRunState | null;
  readonly bulkReport: BulkReport | null;
  readonly bulkOverviewScan: BulkOverviewScanState | null;
  readonly bulkOverviewErrors: Readonly<Record<string, BulkOverviewErrorBadge>>;
  /** Status checkbox filter for Bulk queue ("Đã sẵn sàng" / "Chưa sẵn sàng"). */
  readonly bulkQueueFilter: BulkQueueFilter;
  enqueueBulkItem: (item: BulkReadyItem) => void;
  enqueueBulkItemsBatch: (items: readonly BulkReadyItem[]) => void;
  removeBulkItem: (folder: string) => void;
  setBulkScanCompleted: (val: boolean) => void;
  setBulkRun: (run: BulkRunState | null) => void;
  setBulkReport: (report: BulkReport | null) => void;
  setBulkOverviewScan: (scan: BulkOverviewScanState | null) => void;
  setBulkOverviewErrors: (errors: Readonly<Record<string, BulkOverviewErrorBadge>>) => void;
  setBulkQueueFilter: (filter: BulkQueueFilter) => void;
  clearBulkOverviewError: (folderPath: string) => void;
  hydrateBulkCustomerWorkspace: (payload: {
    readonly folderPath: string;
    readonly rawCodeInput: string;
    readonly parsedCodes: CustomerCode[];
    readonly scannedFiles: PhotoFile[];
    readonly lastScanSignature: string | null;
    readonly matchResult: MatchResult | null;
    readonly sheetFilterContext: SheetFilterContext | null;
    readonly autoFindStatus: AutoFindProcessStatus | null;
    readonly phase: AppPhase;
  }) => void;
  updateBulkReportRow: (folderPath: string, patch: Partial<BulkReportRow>) => void;
  /** Applies a finished bulk run: done customers leave the queue for the trash, failed ones stay marked. */
  finishBulkRun: (outcome: {
    completed: readonly { folderPath: string; copyCount: number }[];
    failed: Readonly<Record<string, number>>;
  }) => void;

  // Donate modal
  readonly isDonateModalOpen: boolean;
  setIsDonateModalOpen: (open: boolean) => void;

  // Reset
  resetAll: () => void;
}

export interface SheetFilterContext {
  profileId: string;
  spreadsheetId: string;
  tabTitle: string;
  matchedRow: number;
  jobName: string;
  folderName: string;
  statusColumnLetter?: string;
  statusValue?: string;
  autoUpdateOnFilterComplete?: boolean;
}

export interface SheetUpdateStatus {
  state: "idle" | "updating" | "success" | "error";
  message?: string;
  updatedAt?: string;
}

export interface EjectedCustomerItem {
  id: string;
  folderPath: string;
  folderName: string;
  completedAt: string;
  copyCount?: number;
  dayName?: string;
}

export interface AutoFindProcessStatus {
  state: "idle" | "loading" | "success" | "error";
  targetCustomerName?: string;
  message?: string;
  codeCount?: number;
  updatedAt?: string;
}

export interface CodeLineFocusRequest {
  readonly id: number;
  readonly lineIndex: number;
  readonly code?: string;
}

const loadStoredAutoFind = (): boolean => {
  try {
    return localStorage.getItem("mvd_picker_auto_find") === "true";
  } catch {
    return false;
  }
};

const loadStoredDontAsk = (): boolean => {
  try {
    return localStorage.getItem("mvd_picker_dont_ask_remove_completed") === "true";
  } catch {
    return false;
  }
};

const loadStoredPickerMode = (): PickerMode => {
  try {
    const val = localStorage.getItem("mvd_picker_mode");
    return val === "multi" || val === "bulk" ? val : "single";
  } catch {
    return "single";
  }
};

const EMPTY_BULK_READY: BulkReadyMap = {};
const EMPTY_BULK_OVERVIEW_ERRORS: Readonly<Record<string, BulkOverviewErrorBadge>> = {};

/** Restores the Lọc hàng loạt queue saved before the app was closed. */
const loadStoredBulkState = (mode: PickerMode) => {
  const empty = {
    inputFolders: [] as string[],
    selectedInputFolders: [] as string[],
    batchCustomerFolders: [] as CustomerFolderItem[],
    bulkReadyItems: EMPTY_BULK_READY,
    bulkScanCompleted: false,
  };
  if (mode !== "bulk") return empty;
  try {
    const session = parseBulkSession(localStorage.getItem(BULK_SESSION_STORAGE_KEY));
    if (!session || session.folders.length === 0) return empty;
    const paths = session.folders.map((f) => f.folder_path);
    const initialActive = pickNextFolderToScan(paths, session.ready, null) ?? paths[0];
    return {
      inputFolders: paths,
      selectedInputFolders: [initialActive],
      batchCustomerFolders: [...session.folders],
      bulkReadyItems: session.ready,
      bulkScanCompleted: session.scanCompleted,
    };
  } catch {
    return empty;
  }
};

const initialPickerMode = loadStoredPickerMode();
const initialBulkState = loadStoredBulkState(initialPickerMode);

const initialState = {
  activeTab: "home" as MainTab,
  activeModule: "launcher",
  sidebarCollapsed: false,
  hasSeenWelcome: false,
  lastClickPos: null as { x: number; y: number } | null,
  activeDropZone: null as "input" | "sync" | null,
  syncFolders: [] as string[],
  pickerMode: initialPickerMode,
  autoFindEnabled: loadStoredAutoFind(),
  isAutoFinding: false,
  autoFindStatus: null as AutoFindProcessStatus | null,
  ejectedCustomers: [] as EjectedCustomerItem[],
  isTrashModalOpen: false,
  tossAnimationTrigger: null as {
    id: number;
    folderName: string;
    startPos?: { x: number; y: number };
  } | null,
  inputFolders: initialBulkState.inputFolders,
  selectedInputFolders: initialBulkState.selectedInputFolders,
  batchCustomerFolders: initialBulkState.batchCustomerFolders,
  bulkReadyItems: initialBulkState.bulkReadyItems,
  bulkScanCompleted: initialBulkState.bulkScanCompleted,
  bulkEditorSource: null as string | null,
  bulkRun: null as BulkRunState | null,
  bulkReport: null as BulkReport | null,
  bulkOverviewScan: null as BulkOverviewScanState | null,
  bulkOverviewErrors: EMPTY_BULK_OVERVIEW_ERRORS,
  bulkQueueFilter: DEFAULT_BULK_QUEUE_FILTER,
  dontAskRemoveCompleted: loadStoredDontAsk(),
  completedCustomerPendingRemoval: null as { folderPath: string; folderName: string } | null,
  rawCodeInput: "",
  parsedCodes: [] as CustomerCode[],
  codeLineFocusRequest: null as CodeLineFocusRequest | null,
  scannedFiles: [] as PhotoFile[],
  lastScanSignature: null as string | null,
  matchResult: null as MatchResult | null,
  copyResult: null as CopyResult | null,
  outputFolder: "",
  studioOutputFolder: "",
  outputMode: "Folder" as import("@/core/types").OutputMode,
  phase: "idle" as AppPhase,
  progress: null as ProgressEvent | null,
  matchMode: "ExactNumber",
  regexPattern: "",
  scanOptions: {
    filter_raw: true,
    filter_jpg: false,
    recursive: true,
  },
  inheritExtensionEnabled: false,
  inheritedExtensions: ["cr2", "cr3", "arw", "nef", "raf", "dng", "orf", "rw2"],
  sheetFilterContext: null as SheetFilterContext | null,
  sheetUpdateStatus: null as SheetUpdateStatus | null,
  isDonateModalOpen: false,
};

export const useAppStore = create<AppState>((set) => ({
  ...initialState,

  setIsDonateModalOpen: (open) => set({ isDonateModalOpen: open }),
  setActiveTab: (tab) => set({ activeTab: tab }),
  setActiveModule: (module) => set({ activeModule: module }),
  setSidebarCollapsed: (val) => set({ sidebarCollapsed: val }),
  setHasSeenWelcome: (val) => set({ hasSeenWelcome: val }),
  setLastClickPos: (pos) => set({ lastClickPos: pos }),

  setActiveDropZone: (zone) => set({ activeDropZone: zone }),

  addSyncFolders: (folders) =>
    set((state) => {
      const newFolders = folders.filter((p) => !state.syncFolders.includes(p));
      return { syncFolders: [...state.syncFolders, ...newFolders] };
    }),
  removeSyncFolder: (folder) =>
    set((state) => ({ syncFolders: state.syncFolders.filter((f) => f !== folder) })),
  clearSyncFolders: () => set({ syncFolders: [] }),

  setPickerMode: (mode) => {
    try {
      localStorage.setItem("mvd_picker_mode", mode);
    } catch {}
    set((state) => {
      if (mode === "single" && state.inputFolders.length > 1) {
        const keep = state.selectedInputFolders[0] || state.inputFolders[0];
        const keepItem = state.batchCustomerFolders.find((f) => f.folder_path === keep);
        return {
          pickerMode: mode,
          inputFolders: keep ? [keep] : [],
          selectedInputFolders: keep ? [keep] : [],
          batchCustomerFolders: keepItem ? [keepItem] : [],
        };
      }
      if (mode === "multi" || mode === "bulk") {
        try {
          localStorage.setItem("mvd_picker_auto_find", "false");
        } catch {}
        // Customers queued in Lọc hàng loạt stay queued after a trip to another mode.
        const missingReady =
          mode === "bulk"
            ? Object.values(state.bulkReadyItems).filter((it) => !state.inputFolders.includes(it.folderPath))
            : [];
        const restored =
          missingReady.length > 0
            ? {
                inputFolders: [...state.inputFolders, ...missingReady.map((it) => it.folderPath)],
                batchCustomerFolders: [
                  ...state.batchCustomerFolders,
                  ...missingReady.map((it) => ({
                    folder_path: it.folderPath,
                    folder_name: it.folderName,
                    image_count: 0,
                  })),
                ],
                selectedInputFolders:
                  state.selectedInputFolders.length > 0
                    ? state.selectedInputFolders
                    : [state.inputFolders[0] ?? missingReady[0].folderPath],
              }
            : {};
        return {
          pickerMode: mode,
          autoFindEnabled: false,
          autoFindStatus: null,
          ...restored,
        };
      }
      return { pickerMode: mode };
    });
  },

  setAutoFindEnabled: (val) => {
    try {
      localStorage.setItem("mvd_picker_auto_find", String(val));
    } catch {}
    set({ autoFindEnabled: val });
  },

  setIsAutoFinding: (val) => set({ isAutoFinding: val }),

  setAutoFindStatus: (status) => set({ autoFindStatus: status }),

  addEjectedCustomer: (item) =>
    set((state) => {
      const existing = state.ejectedCustomers.filter((c) => c.folderPath !== item.folderPath);
      const newItem: EjectedCustomerItem = {
        id: `eject_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        folderPath: item.folderPath,
        folderName: item.folderName,
        completedAt: new Date().toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" }),
        copyCount: item.copyCount,
        dayName: item.dayName,
      };
      return { ejectedCustomers: [newItem, ...existing] };
    }),

  restoreEjectedCustomer: (folderPath) =>
    set((state) => {
      const remainingEjected = state.ejectedCustomers.filter((c) => c.folderPath !== folderPath);
      const folderName = folderPath.split(/[/\\]+/).filter(Boolean).pop() || folderPath;
      const newItem: CustomerFolderItem = {
        folder_path: folderPath,
        folder_name: folderName,
        image_count: 0,
      };

      const hasFolder = state.inputFolders.includes(folderPath);
      const nextInputFolders = hasFolder ? state.inputFolders : [folderPath, ...state.inputFolders];
      const nextBatchFolders = hasFolder
        ? state.batchCustomerFolders
        : [newItem, ...state.batchCustomerFolders.filter((b) => b.folder_path !== folderPath)];

      return {
        ejectedCustomers: remainingEjected,
        inputFolders: nextInputFolders,
        batchCustomerFolders: nextBatchFolders,
        selectedInputFolders: [folderPath],
        scannedFiles: [],
        lastScanSignature: null,
        matchResult: null,
        copyResult: null,
        phase: "idle",
      };
    }),

  clearEjectedCustomers: () => set({ ejectedCustomers: [] }),

  setIsTrashModalOpen: (open) => set({ isTrashModalOpen: open }),

  triggerTossAnimation: (folderName, startPos) =>
    set({ tossAnimationTrigger: { id: Date.now(), folderName, startPos } }),

  setBatchCustomerFolders: (folders) => set({ batchCustomerFolders: folders }),

  addInputFolder: (folder) =>
    set((state) => {
      const folderName = folder.split(/[/\\]+/).filter(Boolean).pop() || folder;
      const newItem: CustomerFolderItem = {
        folder_path: folder,
        folder_name: folderName,
        image_count: 0,
      };

      if (state.pickerMode === "single") {
        const isDifferent = state.selectedInputFolders[0] !== folder;
        return {
          inputFolders: [folder],
          selectedInputFolders: [folder],
          batchCustomerFolders: [newItem],
          ...(isDifferent
            ? {
                scannedFiles: [],
                lastScanSignature: null,
                matchResult: null,
                copyResult: null,
                phase: "idle" as AppPhase,
              }
            : {}),
        };
      } else {
        if (state.inputFolders.includes(folder)) return state;
        const nextInputFolders = [...state.inputFolders, folder];
        const nextBatchFolders = [...state.batchCustomerFolders, newItem];
        const nextSelected = state.selectedInputFolders.length > 0 ? state.selectedInputFolders : [folder];
        const nextFilter = state.bulkQueueFilter.showNotReady
          ? state.bulkQueueFilter
          : { ...state.bulkQueueFilter, showNotReady: true };
        return {
          inputFolders: nextInputFolders,
          batchCustomerFolders: nextBatchFolders,
          selectedInputFolders: nextSelected,
          bulkQueueFilter: nextFilter,
        };
      }
    }),

  addBatchInputFolders: (items) =>
    set((state) => {
      if (!items || items.length === 0) return state;

      const normalized: CustomerFolderItem[] = items.map((item) => {
        if (typeof item === "string") {
          const folderName = item.split(/[/\\]+/).filter(Boolean).pop() || item;
          return {
            folder_path: item,
            folder_name: folderName,
            image_count: 0,
          };
        }
        return item;
      });

      if (state.pickerMode === "single") {
        const first = normalized[0];
        return {
          inputFolders: [first.folder_path],
          selectedInputFolders: [first.folder_path],
          batchCustomerFolders: [first],
        };
      }

      const existingPaths = new Set(state.inputFolders);
      const newItems = normalized.filter((it) => !existingPaths.has(it.folder_path));
      if (newItems.length === 0) return state;

      const nextInputFolders = [...state.inputFolders, ...newItems.map((it) => it.folder_path)];
      const nextBatchFolders = [...state.batchCustomerFolders, ...newItems];
      const nextSelected =
        state.selectedInputFolders.length > 0 ? state.selectedInputFolders : [nextInputFolders[0]];

      // Enforce Auto Find OFF by default when folders are dropped/ingested into multi-customer mode
      try {
        localStorage.setItem("mvd_picker_auto_find", "false");
      } catch {}

      const nextFilter =
        Object.keys(state.bulkReadyItems).length === 0
          ? DEFAULT_BULK_QUEUE_FILTER
          : state.bulkQueueFilter.showNotReady
            ? state.bulkQueueFilter
            : { ...state.bulkQueueFilter, showNotReady: true };

      return {
        inputFolders: nextInputFolders,
        batchCustomerFolders: nextBatchFolders,
        selectedInputFolders: nextSelected,
        autoFindEnabled: false,
        autoFindStatus: null,
        bulkQueueFilter: nextFilter,
      };
    }),

  selectSingleInputFolder: (folder) =>
    set((state) => {
      if (state.selectedInputFolders.length === 1 && state.selectedInputFolders[0] === folder) {
        return state;
      }
      const base = {
        selectedInputFolders: [folder],
        scannedFiles: [],
        lastScanSignature: null,
        matchResult: null,
        copyResult: null,
        phase: "idle" as AppPhase,
        // The remembered Sheet row belongs to the previous customer: keeping it would mark the wrong
        // row "Đã lọc" when this customer is filtered. Sheet extraction / Auto Find set it again.
        sheetFilterContext: null,
      };
      if (state.pickerMode !== "bulk") return base;

      const ready = state.bulkReadyItems[folder];
      if (ready) {
        // Show the queued customer exactly as it was checked: codes, matches and Sheet row.
        return {
          ...base,
          rawCodeInput: ready.rawCodeInput,
          parsedCodes: [],
          matchResult: ready.matchResult,
          sheetFilterContext: ready.sheetFilterContext,
          phase: (ready.matchResult ? "matched" : "idle") as AppPhase,
          bulkEditorSource: folder,
          autoFindStatus: null,
          codeLineFocusRequest: null,
        };
      }
      if (state.bulkEditorSource) {
        // The editor holds another queued customer's codes: start this customer blank.
        return { ...base, rawCodeInput: "", parsedCodes: [], bulkEditorSource: null };
      }
      return base;
    }),

  removeInputFolder: (folder) =>
    set((state) => {
      const wasSelected =
        state.selectedInputFolders.includes(folder) ||
        (state.selectedInputFolders.length === 0 && state.inputFolders[0] === folder);
      const nextInputFolders = state.inputFolders.filter((f) => f !== folder);
      const nextBatchFolders = state.batchCustomerFolders.filter((f) => f.folder_path !== folder);

      let nextReady = state.bulkReadyItems;
      let bulkPatch: Partial<AppState> = {};
      if (state.bulkReadyItems[folder]) {
        const { [folder]: _removed, ...rest } = state.bulkReadyItems;
        nextReady = rest;
        bulkPatch = {
          bulkReadyItems: rest,
          bulkScanCompleted: state.bulkScanCompleted && Object.keys(rest).length > 0,
        };
      }

      let nextSelected = state.selectedInputFolders.filter((f) => f !== folder);
      if (nextSelected.length === 0 && nextInputFolders.length > 0) {
        const next = pickNextFolderAfterRemoval(
          state.inputFolders,
          nextReady,
          folder,
          state.pickerMode === "bulk"
        );
        nextSelected = next ? [next] : [];
      }

      let overviewErrorPatch: Partial<AppState> = {};
      if (state.bulkOverviewErrors[folder]) {
        const { [folder]: _removedErr, ...restErr } = state.bulkOverviewErrors;
        overviewErrorPatch = { bulkOverviewErrors: restErr };
      }

      let workspacePatch: Partial<AppState> = {};
      if (wasSelected) {
        const nextFolder = nextSelected[0];
        const nextReadyItem =
          state.pickerMode === "bulk" && nextFolder ? nextReady[nextFolder] : undefined;
        if (nextReadyItem) {
          workspacePatch = {
            scannedFiles: [],
            lastScanSignature: null,
            copyResult: null,
            rawCodeInput: nextReadyItem.rawCodeInput,
            parsedCodes: [],
            matchResult: nextReadyItem.matchResult,
            sheetFilterContext: nextReadyItem.sheetFilterContext,
            autoFindStatus: null,
            phase: (nextReadyItem.matchResult ? "matched" : "idle") as AppPhase,
            bulkEditorSource: nextFolder,
            codeLineFocusRequest: null,
          };
        } else {
          workspacePatch = {
            bulkEditorSource: null,
            scannedFiles: [],
            lastScanSignature: null,
            matchResult: null,
            copyResult: null,
            rawCodeInput: "",
            parsedCodes: [],
            autoFindStatus: null,
            sheetFilterContext: null,
            phase: "idle" as AppPhase,
          };
        }
      }

      return {
        inputFolders: nextInputFolders,
        batchCustomerFolders: nextBatchFolders,
        selectedInputFolders: nextSelected,
        ...bulkPatch,
        ...overviewErrorPatch,
        ...workspacePatch,
      };
    }),

  clearInputFolders: () =>
    set({
      inputFolders: [],
      selectedInputFolders: [],
      batchCustomerFolders: [],
      scannedFiles: [],
      lastScanSignature: null,
      matchResult: null,
      copyResult: null,
      rawCodeInput: "",
      parsedCodes: [],
      autoFindStatus: null,
      sheetFilterContext: null,
      phase: "idle",
      bulkReadyItems: EMPTY_BULK_READY,
      bulkScanCompleted: false,
      bulkEditorSource: null,
      bulkOverviewScan: null,
      bulkOverviewErrors: EMPTY_BULK_OVERVIEW_ERRORS,
      bulkQueueFilter: DEFAULT_BULK_QUEUE_FILTER,
    }),

  enqueueBulkItem: (item) =>
    set((state) => {
      const nextOverviewErrors = state.bulkOverviewErrors[item.folderPath]
        ? (() => {
            const { [item.folderPath]: _removed, ...rest } = state.bulkOverviewErrors;
            return rest;
          })()
        : state.bulkOverviewErrors;
      return {
        bulkReadyItems: { ...state.bulkReadyItems, [item.folderPath]: item },
        bulkOverviewErrors: nextOverviewErrors,
        // The editor now shows codes that belong to this queued customer.
        bulkEditorSource: item.folderPath,
      };
    }),

  enqueueBulkItemsBatch: (items) =>
    set((state) => {
      if (items.length === 0) return state;
      const nextReady: Record<string, BulkReadyItem> = { ...state.bulkReadyItems };
      const nextErrors: Record<string, BulkOverviewErrorBadge> = { ...state.bulkOverviewErrors };
      for (const item of items) {
        nextReady[item.folderPath] = item;
        delete nextErrors[item.folderPath];
      }
      return {
        bulkReadyItems: nextReady,
        bulkOverviewErrors: nextErrors,
      };
    }),

  removeBulkItem: (folder) =>
    set((state) => {
      if (!state.bulkReadyItems[folder]) return state;
      const { [folder]: _removed, ...rest } = state.bulkReadyItems;
      return {
        bulkReadyItems: rest,
        bulkScanCompleted: state.bulkScanCompleted && Object.keys(rest).length > 0,
      };
    }),

  setBulkScanCompleted: (val) =>
    set((state) => ({
      bulkScanCompleted: val,
      ...(val ? { bulkQueueFilter: DEFAULT_BULK_QUEUE_FILTER } : { bulkQueueFilter: state.bulkQueueFilter }),
    })),
  setBulkRun: (run) => set({ bulkRun: run }),
  setBulkReport: (report) => set({ bulkReport: report }),
  setBulkOverviewScan: (scan) => set({ bulkOverviewScan: scan }),
  setBulkOverviewErrors: (errors) => set({ bulkOverviewErrors: errors }),
  setBulkQueueFilter: (filter) => set({ bulkQueueFilter: filter }),
  clearBulkOverviewError: (folderPath) =>
    set((state) => {
      if (!state.bulkOverviewErrors[folderPath]) return state;
      const { [folderPath]: _removed, ...rest } = state.bulkOverviewErrors;
      return { bulkOverviewErrors: rest };
    }),
  hydrateBulkCustomerWorkspace: (payload) =>
    set({
      selectedInputFolders: [payload.folderPath],
      rawCodeInput: payload.rawCodeInput,
      parsedCodes: payload.parsedCodes,
      scannedFiles: payload.scannedFiles,
      lastScanSignature: payload.lastScanSignature,
      matchResult: payload.matchResult,
      copyResult: null,
      sheetFilterContext: payload.sheetFilterContext,
      autoFindStatus: payload.autoFindStatus,
      phase: payload.phase,
      bulkEditorSource: null,
      codeLineFocusRequest: null,
    }),
  updateBulkReportRow: (folderPath, patch) =>
    set((state) => {
      if (!state.bulkReport) return state;
      return {
        bulkReport: {
          ...state.bulkReport,
          rows: state.bulkReport.rows.map((r) => (r.folderPath === folderPath ? { ...r, ...patch } : r)),
        },
      };
    }),

  finishBulkRun: ({ completed, failed }) =>
    set((state) => {
      const done = new Set(completed.map((c) => c.folderPath));
      const nextInputFolders = state.inputFolders.filter((f) => !done.has(f));
      const nextReady: Record<string, BulkReadyItem> = {};
      for (const [folder, item] of Object.entries(state.bulkReadyItems)) {
        if (done.has(folder)) continue;
        nextReady[folder] = folder in failed ? { ...item, lastRunErrorCount: failed[folder] } : item;
      }
      const completedAt = new Date().toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });
      const ejected: EjectedCustomerItem[] = completed.map((c, i) => ({
        id: `eject_${Date.now()}_${i}_${Math.random().toString(36).substring(2, 7)}`,
        folderPath: c.folderPath,
        folderName: folderBaseName(c.folderPath),
        completedAt,
        copyCount: c.copyCount,
        dayName: state.batchCustomerFolders.find((b) => b.folder_path === c.folderPath)?.day_name ?? undefined,
      }));
      const firstFailed = nextInputFolders.find((f) => f in failed);
      const nextActive = firstFailed ?? nextInputFolders[0];
      return {
        inputFolders: nextInputFolders,
        batchCustomerFolders: state.batchCustomerFolders.filter((b) => !done.has(b.folder_path)),
        selectedInputFolders: nextActive ? [nextActive] : [],
        bulkReadyItems: nextReady,
        bulkOverviewErrors: EMPTY_BULK_OVERVIEW_ERRORS,
        bulkQueueFilter: DEFAULT_BULK_QUEUE_FILTER,
        bulkScanCompleted: state.bulkScanCompleted && Object.keys(nextReady).length > 0,
        bulkEditorSource: null,
        ejectedCustomers: [
          ...ejected.reverse(),
          ...state.ejectedCustomers.filter((e) => !done.has(e.folderPath)),
        ],
        scannedFiles: [],
        lastScanSignature: null,
        matchResult: null,
        copyResult: null,
        rawCodeInput: "",
        parsedCodes: [],
        sheetFilterContext: null,
        autoFindStatus: null,
        phase: "idle" as AppPhase,
      };
    }),

  toggleInputFolderSelection: (folder) =>
    set((state) => {
      // In single mode or multi mode, rule is: active 1 folder at a time
      return { selectedInputFolders: [folder] };
    }),

  setDontAskRemoveCompleted: (val) => {
    try {
      localStorage.setItem("mvd_picker_dont_ask_remove_completed", String(val));
    } catch {}
    set({ dontAskRemoveCompleted: val });
  },

  setCompletedCustomerPendingRemoval: (item) =>
    set({ completedCustomerPendingRemoval: item }),

  setRawCodeInput: (input) => set({ rawCodeInput: input, codeLineFocusRequest: null }),
  setParsedCodes: (codes) => set({ parsedCodes: codes }),
  requestCodeLineFocus: (lineIndex, code) =>
    set({
      codeLineFocusRequest: {
        id: Date.now() + Math.random(),
        lineIndex,
        code,
      },
    }),
  clearCodeLineFocusRequest: () => set({ codeLineFocusRequest: null }),
  setScannedFiles: (files) => set({ scannedFiles: files }),
  setLastScanSignature: (sig) => set({ lastScanSignature: sig }),
  setMatchResult: (result) => set({ matchResult: result, codeLineFocusRequest: null }),
  setCopyResult: (result) => set({ copyResult: result }),
  setOutputFolder: (folder) => set({ outputFolder: folder }),
  setStudioOutputFolder: (folder) => set({ studioOutputFolder: folder }),
  setOutputMode: (mode) => set({ outputMode: mode }),
  setPhase: (phase) => set({ phase: phase }),
  setProgress: (progress) => set({ progress: progress }),
  setScanOptions: (options) =>
    set((state) => ({
      scanOptions: { ...state.scanOptions, ...options },
      lastScanSignature: null,
    })),
  setInheritExtensionEnabled: (enabled) => set({ inheritExtensionEnabled: enabled }),
  setInheritedExtensions: (exts) =>
    set({ inheritedExtensions: exts.map((e) => e.toLowerCase()) }),
  toggleInheritedExtension: (ext) =>
    set((state) => {
      const norm = ext.toLowerCase();
      const exists = state.inheritedExtensions.includes(norm);
      const next = exists
        ? state.inheritedExtensions.filter((e) => e !== norm)
        : [...state.inheritedExtensions, norm];
      return { inheritedExtensions: next };
    }),
  setMatchMode: (mode) => set({ matchMode: mode }),
  setRegexPattern: (pattern) => set({ regexPattern: pattern }),
  setSheetFilterContext: (ctx) => set({ sheetFilterContext: ctx }),
  setSheetUpdateStatus: (status) => set({ sheetUpdateStatus: status }),

  resetAll: () => set(initialState),
}));

/**
 * Saves the Lọc hàng loạt queue (customers, green dots, "Hoàn tất quét") shortly after it changes, so
 * closing the app by mistake does not lose the scanning already done. Browser-only: skipped under node tests.
 */
function startBulkSessionPersistence(): void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const save = () => {
    timer = null;
    const s = useAppStore.getState();
    if (s.pickerMode !== "bulk") return;
    const folders: CustomerFolderItem[] = s.inputFolders.map(
      (path) =>
        s.batchCustomerFolders.find((b) => b.folder_path === path) ?? {
          folder_path: path,
          folder_name: folderBaseName(path),
          image_count: 0,
        }
    );
    const session = { folders, ready: s.bulkReadyItems, scanCompleted: s.bulkScanCompleted };
    try {
      localStorage.setItem(BULK_SESSION_STORAGE_KEY, serializeBulkSession(session));
    } catch {
      // Storage full: keep the queue and codes without the matches (rebuilt before copying).
      try {
        localStorage.setItem(BULK_SESSION_STORAGE_KEY, serializeBulkSession(session, 0));
      } catch (err) {
        console.warn("[BulkSession] Could not save the bulk queue:", err);
      }
    }
  };
  useAppStore.subscribe((state, prev) => {
    if (state.pickerMode !== "bulk") return;
    if (
      state.pickerMode === prev.pickerMode &&
      state.inputFolders === prev.inputFolders &&
      state.batchCustomerFolders === prev.batchCustomerFolders &&
      state.bulkReadyItems === prev.bulkReadyItems &&
      state.bulkScanCompleted === prev.bulkScanCompleted
    ) {
      return;
    }
    if (timer) clearTimeout(timer);
    timer = setTimeout(save, 400);
  });
}

if (typeof window !== "undefined") {
  startBulkSessionPersistence();
}
