import React, { useState, useEffect, useMemo, useRef } from "react";
import {
  FileSpreadsheet,
  X,
  Check,
  Search,
  Folder,
  AlertCircle,
  CheckCircle2,
  RefreshCw,
  Layers,
  LogIn,
  Settings2,
  ExternalLink,
  ChevronDown,
  Save,
  CheckSquare,
  Square,
  ArrowRight,
  LogOut,
  Link,
} from "lucide-react";
import { open } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useAppStore } from "@/core/stores/useAppStore";
import { useAuthStore } from "@/core/stores/useAuthStore";
import { useTranslation } from "@/core/lib/i18n";
import {
  useContactSheetStore,
  DEFAULT_PRODUCTION_PROFILE,
} from "@/modules/contact-the-sheet/stores/useContactSheetStore";
import { googleCredentialManager } from "@/modules/contact-the-sheet/services/googleCredentialBridge";
import { sheetDiscoveryService } from "@/modules/contact-the-sheet/services/sheetDiscoveryService";
import {
  sheetExtractorService,
  type ExtractedCodeColumn,
} from "@/modules/contact-the-sheet/services/sheetExtractorService";
import { sheetUpdateService } from "@/modules/contact-the-sheet/services/sheetUpdateService";
import type { SheetRowRecord } from "@/modules/contact-the-sheet/services/jobMatchingService";
import {
  extractCodesAcrossTabs,
  getTabStartRow,
  getTabStatusMapping,
  parseSavedTabs,
  resolveCheckedTabs,
  type MultiTabExtractionResult,
  type PreferredRow,
  type TabRows,
} from "@/modules/photo-picker/services/sheetTabExtractionService";
import type {
  FieldMapping,
  TabConfiguration,
  WritePolicy,
  FieldPermission,
  SemanticField,
  WorkspaceProfile,
} from "@/modules/contact-the-sheet/types/index";
import { getFolderName } from "@/core/lib/utils";

interface Props {
  isOpen: boolean;
  onClose: () => void;
  initialTab?: "extract" | "config";
}

const DEFAULT_TABS = [
  "Edit 6/2026",
  "Edit 7/2026",
  "Edit 8/2026",
  "Edit 9/2026",
  "Edit 10/2026",
  "Edit 11/2026",
  "Edit 12/2026",
];

const STANDARD_LETTERS = [
  "A", "B", "C", "D", "E", "F", "G", "H", "I", "J",
  "K", "L", "M", "N", "O", "P", "Q", "R", "S", "T",
  "U", "V", "W", "X", "Y", "Z"
];

// Checked sheet tabs in "Truy xuất mã chọn" (several tabs can be searched at once)
const EXTRACT_TABS_STORAGE_KEY = "mvd_extract_selected_tabs";

const readSavedExtractTabs = (): string[] | null => {
  try {
    return parseSavedTabs(localStorage.getItem(EXTRACT_TABS_STORAGE_KEY));
  } catch {
    return null;
  }
};

export function SheetCodeExtractorModal({ isOpen, onClose, initialTab = "extract" }: Props) {
  const { tr, lang } = useTranslation();
  const inputFolders = useAppStore((s) => s.inputFolders);
  const selectedInputFolders = useAppStore((s) => s.selectedInputFolders);
  const selectSingleInputFolder = useAppStore((s) => s.selectSingleInputFolder);
  const rawCodeInput = useAppStore((s) => s.rawCodeInput);
  const setRawCodeInput = useAppStore((s) => s.setRawCodeInput);
  const setSheetFilterContext = useAppStore((s) => s.setSheetFilterContext);

  const profiles = useContactSheetStore((s) => s.profiles);
  const activeProfile = useContactSheetStore((s) => s.activeProfile);
  const setActiveProfile = useContactSheetStore((s) => s.setActiveProfile);
  const switchActiveTab = useContactSheetStore((s) => s.switchActiveTab);
  const saveTabConfiguration = useContactSheetStore((s) => s.saveTabConfiguration);
  const saveProfile = useContactSheetStore((s) => s.saveProfile);
  const googleConnection = useContactSheetStore((s) => s.googleConnection);



  // Active top-level modal tab: 'extract' | 'config'
  const [modalTab, setModalTab] = useState<"extract" | "config">(initialTab);

  // Available sheet tabs
  const [availableTabs, setAvailableTabs] = useState<string[]>(DEFAULT_TABS);
  const [isLoadingMetadata, setIsLoadingMetadata] = useState<boolean>(false);
  // Spreadsheet whose tab list is final (metadata fetched or fell back) — auto-run waits for it
  // so saved tabs like "9/10" are not dropped against the placeholder DEFAULT_TABS
  const [tabsReadyFor, setTabsReadyFor] = useState<string | null>(null);

  // Checked tabs for extraction (null = nothing chosen yet → profile's active tab)
  const [selectedTabs, setSelectedTabs] = useState<string[] | null>(readSavedExtractTabs);

  // Sheet URL input & applying state
  const [sheetUrlInput, setSheetUrlInput] = useState<string>("");
  const [isApplyingSheet, setIsApplyingSheet] = useState<boolean>(false);

  // Selected folder to extract from
  const [selectedFolder, setSelectedFolder] = useState<string>("");
  const [customFolderName, setCustomFolderName] = useState<string>("");
  const [useCustomFolder, setUseCustomFolder] = useState<boolean>(false);

  // Sheet data & matching state (Tab 1: Extract)
  const [isLoadingRows, setIsLoadingRows] = useState(false);
  const [loadedTabRows, setLoadedTabRows] = useState<TabRows[]>([]);
  const [failedTabs, setFailedTabs] = useState<string[]>([]);
  const [extractionResult, setExtractionResult] = useState<MultiTabExtractionResult | null>(null);
  // Bumped to make the auto-run effect reload rows with a fresh closure (after linking / connecting)
  const [reloadToken, setReloadToken] = useState(0);
  // Rows per spreadsheet+tab+startRow for this modal session (in-flight requests are shared too)
  const rowsCacheRef = useRef(new Map<string, Promise<SheetRowRecord[]>>());
  const settledRowsKeysRef = useRef(new Set<string>());
  const loadSeqRef = useRef(0);
  const [selectedColumnLetters, setSelectedColumnLetters] = useState<Set<string>>(new Set());
  const [insertMode, setInsertMode] = useState<"replace" | "append">("replace");
  const [updateFilterStatus, setUpdateFilterStatus] = useState<boolean>(true);
  const [isUpdatingStatus, setIsUpdatingStatus] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const isConnectingGoogle = googleConnection.status === "CONNECTING";

  // Tab 2: Config form state
  const [configTabTitle, setConfigTabTitle] = useState<string>("");
  const [configHeaderRow, setConfigHeaderRow] = useState<number>(4);
  const [configStartRow, setConfigStartRow] = useState<number>(5);
  const [configJobFolderCol, setConfigJobFolderCol] = useState<string>("H");
  const [configCodeCol1, setConfigCodeCol1] = useState<string>("I");
  const [configCodeCol2, setConfigCodeCol2] = useState<string>("J");
  const [configCodeCol2Permission, setConfigCodeCol2Permission] = useState<FieldPermission>("READ_ONLY");
  const [configStatusCol, setConfigStatusCol] = useState<string>("G");
  const [configStatusPermission, setConfigStatusPermission] = useState<FieldPermission>("READ_WRITE");
  const [configStatusValue, setConfigStatusValue] = useState<string>("Đã lọc");
  const [configStatusWritePolicy, setConfigStatusWritePolicy] = useState<WritePolicy>("SET_IF_EMPTY");
  const [isScanningTabColumns, setIsScanningTabColumns] = useState(false);
  const [scannedColumns, setScannedColumns] = useState<Array<{ letter: string; header: string }>>([]);
  const [configSavedSuccess, setConfigSavedSuccess] = useState(false);

  // Current effective profile
  const profile = useMemo(() => {
    return activeProfile || profiles[0] || null;
  }, [activeProfile, profiles]);

  // Current target folder name
  const targetFolderName = useMemo(() => {
    if (useCustomFolder) {
      return customFolderName.trim();
    }
    return getFolderName(selectedFolder) || selectedFolder;
  }, [useCustomFolder, customFolderName, selectedFolder]);

  // Determine current active tab
  const currentTabTitle = useMemo(() => {
    return profile?.selectedTabTitle || "Edit 9/2026";
  }, [profile?.selectedTabTitle]);

  // Tabs searched in Tab 1 (Extract), in sheet order
  const checkedTabs = useMemo(
    () => resolveCheckedTabs(selectedTabs, availableTabs, currentTabTitle),
    [selectedTabs, availableTabs, currentTabTitle]
  );
  const checkedTabsKey = checkedTabs.join("\u0001");

  const tabsReady = !!profile?.spreadsheetId && tabsReadyFor === profile.spreadsheetId;

  const totalLoadedRows = useMemo(
    () => loadedTabRows.reduce((sum, t) => sum + t.rows.length, 0),
    [loadedTabRows]
  );

  // Status is written back on the tab the customer's row was found on
  const statusTabTitle = extractionResult?.matchedTabTitle || checkedTabs[0] || currentTabTitle;

  // Check if status column is configured for READ_WRITE (on the matched row's tab)
  const statusMapping = useMemo(() => {
    if (!profile) return null;
    return getTabStatusMapping(profile, statusTabTitle);
  }, [profile, statusTabTitle]);

  const configuredStatusValue = useMemo(() => {
    return (
      profile?.valueMappings?.find((v) => v.semanticRole === "PHOTO_PICK_STATUS_COMPLETED")?.sheetValue ||
      "Đã lọc"
    );
  }, [profile?.valueMappings]);

  // Initialize modal state on open
  useEffect(() => {
    if (isOpen) {
      setModalTab(initialTab);
      // Fresh sheet data on every open: codes / status may have changed since last time
      clearRowsCache();
      // Prioritize the currently selected/active folder from checkbox queue
      const activeFolder = selectedInputFolders[0] || inputFolders[0] || "";
      if (activeFolder) {
        setSelectedFolder(activeFolder);
        setUseCustomFolder(false);
      } else {
        setUseCustomFolder(true);
      }
      setErrorMessage(null);

      // Load config defaults from current profile
      if (profile) {
        const activeTab = profile.selectedTabTitle || "Edit 9/2026";
        setConfigTabTitle(activeTab);
        loadTabConfigIntoForm(activeTab);

        if (profile.spreadsheetId) {
          const fullUrl =
            useContactSheetStore.getState().lastSheetUrl ||
            `https://docs.google.com/spreadsheets/d/${profile.spreadsheetId}/edit`;
          setSheetUrlInput(fullUrl);
          fetchSheetTabsMetadata(profile.spreadsheetId);
        } else {
          setSheetUrlInput("");
        }
      }
    }
  }, [isOpen, initialTab, profile?.id, profile?.spreadsheetId]);

  // Sync selectedFolder whenever user clicks a different customer checkbox in the queue
  useEffect(() => {
    if (selectedInputFolders.length > 0) {
      const activeFolder = selectedInputFolders[0];
      if (activeFolder !== selectedFolder) {
        setSelectedFolder(activeFolder);
        setUseCustomFolder(false);
      }
    }
  }, [selectedInputFolders]);

  // Fetch real sheet tabs from Google Sheets API
  const fetchSheetTabsMetadata = async (overrideSpreadsheetId?: string) => {
    const sheetId = overrideSpreadsheetId || profile?.spreadsheetId;
    if (!profile || !sheetId) return;
    if (profile.isMockSandbox) {
      // No remote metadata: keep the active + saved tabs selectable so the active tab is not dropped
      const active = profile.selectedTabTitle ? [profile.selectedTabTitle] : [];
      const saved = Object.keys(profile.tabConfigurations || {});
      setAvailableTabs(Array.from(new Set([...active, ...saved, ...DEFAULT_TABS])));
      setTabsReadyFor(sheetId);
      return;
    }
    try {
      setIsLoadingMetadata(true);
      const meta = await sheetDiscoveryService.fetchSpreadsheetMetadata(sheetId, false);
      if (meta && meta.tabs && meta.tabs.length > 0) {
        const tabTitles = meta.tabs.map((t) => t.title);
        setAvailableTabs(tabTitles);
      }
    } catch (err) {
      console.warn("Could not fetch remote tabs metadata, falling back to defaults:", err);
      // Fallback: merge active tab + saved tabConfigurations
      const saved = Object.keys(profile.tabConfigurations || {});
      const active = profile.selectedTabTitle ? [profile.selectedTabTitle] : [];
      const merged = Array.from(new Set([...active, ...saved, ...DEFAULT_TABS]));
      setAvailableTabs(merged);
    } finally {
      setIsLoadingMetadata(false);
      setTabsReadyFor(sheetId);
    }
  };

  // Populate config form when selecting a tab to configure
  const loadTabConfigIntoForm = (tabName: string) => {
    if (!profile) return;
    const tabConfig = profile.tabConfigurations?.[tabName];

    if (tabConfig) {
      setConfigHeaderRow(tabConfig.headerRow);
      setConfigStartRow(tabConfig.rowScope?.startRow || tabConfig.headerRow + 1);

      const job = tabConfig.fieldMappings.find((m) => m.semanticField === "JOB_FOLDER_NAME");
      if (job) setConfigJobFolderCol(job.columnLetter);

      const c1 = tabConfig.fieldMappings.find((m) => m.semanticField === "SELECTED_IMAGE_CODES_PRIMARY");
      if (c1) setConfigCodeCol1(c1.columnLetter);

      const c2 = tabConfig.fieldMappings.find((m) => m.semanticField === "SELECTED_IMAGE_CODES_SECONDARY");
      setConfigCodeCol2(c2 && c2.permission !== "IGNORE" ? c2.columnLetter : (c2?.columnLetter || "NONE"));
      setConfigCodeCol2Permission(c2?.permission === "IGNORE" ? "IGNORE" : "READ_ONLY");

      const st = tabConfig.fieldMappings.find((m) => m.semanticField === "PHOTO_PICK_STATUS");
      if (st) {
        setConfigStatusCol(st.permission !== "IGNORE" ? st.columnLetter : "NONE");
        setConfigStatusPermission(st.permission !== "IGNORE" ? st.permission : "READ_WRITE");
        setConfigStatusWritePolicy(st.writePolicy);
      }
    } else {
      // Fallback to activeProfile mappings or defaults
      const job = profile.fieldMappings.find((m) => m.semanticField === "JOB_FOLDER_NAME");
      setConfigJobFolderCol(job?.columnLetter || "H");

      const c1 = profile.fieldMappings.find((m) => m.semanticField === "SELECTED_IMAGE_CODES_PRIMARY");
      setConfigCodeCol1(c1?.columnLetter || "I");

      const c2 = profile.fieldMappings.find((m) => m.semanticField === "SELECTED_IMAGE_CODES_SECONDARY");
      setConfigCodeCol2(c2 && c2.permission !== "IGNORE" ? c2.columnLetter : "J");
      setConfigCodeCol2Permission(c2?.permission === "IGNORE" ? "IGNORE" : "READ_ONLY");

      const st = profile.fieldMappings.find((m) => m.semanticField === "PHOTO_PICK_STATUS");
      setConfigStatusCol(st && st.permission !== "IGNORE" ? st.columnLetter : "G");
      setConfigStatusPermission(st?.permission && st.permission !== "IGNORE" ? st.permission : "READ_WRITE");
      setConfigStatusWritePolicy(st?.writePolicy || "SET_IF_EMPTY");
      setConfigHeaderRow(profile.headerRow || 4);
      setConfigStartRow(profile.rowScope?.startRow || 5);
    }

    const stVal = profile.valueMappings?.find((v) => v.semanticRole === "PHOTO_PICK_STATUS_COMPLETED");
    setConfigStatusValue(stVal?.sheetValue || "Đã lọc");
  };

  // Tick / untick a tab in Tab 1 (Extract); the auto-run effect reloads & re-matches
  const updateCheckedTabs = (next: string[]) => {
    setSelectedTabs(next);
    try {
      localStorage.setItem(EXTRACT_TABS_STORAGE_KEY, JSON.stringify(next));
    } catch {}
  };

  const handleToggleTab = (tab: string) => {
    updateCheckedTabs(checkedTabs.includes(tab) ? checkedTabs.filter((t) => t !== tab) : [...checkedTabs, tab]);
  };

  const handleToggleAllTabs = () => {
    updateCheckedTabs(checkedTabs.length === availableTabs.length ? [] : [...availableTabs]);
  };

  // Open Tab 2 (Config) on a given sheet tab
  const openConfigForTab = (tab: string) => {
    setConfigTabTitle(tab);
    loadTabConfigIntoForm(tab);
    setModalTab("config");
  };

  const clearRowsCache = () => {
    rowsCacheRef.current.clear();
    settledRowsKeysRef.current.clear();
  };

  // Drop results of loads still in flight (tabs unchecked, sheet unlinked, Google disconnected)
  const cancelPendingLoads = () => {
    loadSeqRef.current++;
    setIsLoadingRows(false);
  };

  // Load rows of every checked tab, each with its own start row. Tabs that fail are skipped;
  // error only when all of them fail. Returns null when a newer load superseded this one.
  const loadRows = async (
    tabs: string[] = checkedTabs,
    options: { force?: boolean } = {}
  ): Promise<TabRows[] | null> => {
    const sheetId = profile?.spreadsheetId;
    if (!profile || !sheetId || tabs.length === 0) return [];

    const seq = ++loadSeqRef.current;
    const keyOf = (tab: string) => [sheetId, tab, getTabStartRow(profile, tab)].join("\u0001");
    if (options.force) {
      tabs.forEach((t) => {
        rowsCacheRef.current.delete(keyOf(t));
        settledRowsKeysRef.current.delete(keyOf(t));
      });
    }
    // Only show the spinner when something really has to be fetched (re-matching cached rows is instant)
    if (tabs.some((t) => !settledRowsKeysRef.current.has(keyOf(t)))) {
      setIsLoadingRows(true);
      setErrorMessage(null);
    }

    const loaded: TabRows[] = [];
    const failed: string[] = [];
    let firstError = "";
    try {
      // Ensure Google token is valid once upfront so parallel requests succeed reliably
      if (!profile.isMockSandbox) {
        try {
          await googleCredentialManager.getValidAccessToken();
        } catch (tokenErr) {
          console.warn("[SheetCodeExtractor] Token check before parallel load:", tokenErr);
        }
      }

      // Parallel fetching for high speed
      const promises = tabs.map(async (tabTitle) => {
        const key = keyOf(tabTitle);
        let pending = rowsCacheRef.current.get(key);
        if (!pending) {
          pending = sheetDiscoveryService.fetchSheetRowsForMatching(
            sheetId,
            tabTitle,
            getTabStartRow(profile, tabTitle),
            undefined,
            profile.isMockSandbox
          );
          rowsCacheRef.current.set(key, pending);
        }
        try {
          const rows = await pending;
          settledRowsKeysRef.current.add(key);
          return { tabTitle, rows };
        } catch (err: any) {
          console.warn(`[SheetCodeExtractor] Could not load tab "${tabTitle}":`, err);
          if (rowsCacheRef.current.get(key) === pending) rowsCacheRef.current.delete(key);
          throw { tabTitle, err };
        }
      });

      const settled = await Promise.allSettled(promises);
      for (const res of settled) {
        if (res.status === "fulfilled") {
          loaded.push(res.value);
        } else {
          const reason = res.reason;
          failed.push(reason.tabTitle);
          if (!firstError) firstError = reason.err?.message || String(reason.err);
        }
      }

      if (seq !== loadSeqRef.current) return null;
      setLoadedTabRows(loaded);
      setFailedTabs(failed);
      if (loaded.length === 0 && failed.length > 0) {
        setErrorMessage(
          tr(
            `Không tải được dữ liệu từ Tab: ${failed.join(", ")}. Hãy chắc chắn tài khoản Google của bạn đã được cấp quyền xem bảng tính.\n${firstError}`,
            `Could not load data from tab(s): ${failed.join(", ")}. Ensure your Google account has view permission.\n${firstError}`
          )
        );
      }
      return loaded;
    } finally {
      if (seq === loadSeqRef.current) setIsLoadingRows(false);
    }
  };

  // Default checked columns for a fresh match result
  const applyDefaultColumns = (result: MultiTabExtractionResult) => {
    // Default checked columns:
    // Auto-activate any candidate column that contains photo codes (codeCount > 0).
    // Specifically for Column 2 (or any column): if empty (codeCount === 0), do NOT check checkbox.
    // If has content (codeCount > 0), automatically activate checkbox.
    const defaultCols = new Set<string>();
    if (result.candidateColumns.length > 0) {
      const columnsWithCodes = result.candidateColumns.filter((c) => c.codeCount > 0);
      if (columnsWithCodes.length > 0) {
        columnsWithCodes.forEach((c) => defaultCols.add(c.columnLetter));
      } else {
        // If all candidate columns are empty, default to primary column
        const primary = result.candidateColumns.find((c) => c.isPrimary) || result.candidateColumns[0];
        if (primary) {
          defaultCols.add(primary.columnLetter);
        }
      }
    }
    setSelectedColumnLetters(defaultCols);
  };

  // Match the target folder against rows of all checked tabs (each tab read with its own column mapping)
  const runExtractionWithRows = (tabRows: TabRows[], preferred?: PreferredRow | null) => {
    if (!profile || !targetFolderName) return;

    try {
      const result = extractCodesAcrossTabs(
        targetFolderName,
        selectedFolder,
        tabRows,
        profile,
        configuredStatusValue,
        preferred
      );
      setExtractionResult(result);
      applyDefaultColumns(result);
    } catch (err: any) {
      console.error("Extraction error:", err);
      setErrorMessage(err.message || String(err));
    }
  };

  // Load rows for the checked tabs (cached per tab) and run extraction matching.
  // silent: called by auto-run / reload buttons, so missing folder is not an error.
  const runExtraction = async (options: { force?: boolean; silent?: boolean } = {}) => {
    if (!profile || !profile.spreadsheetId) {
      if (!options.silent) {
        setErrorMessage(
          tr(
            "Chưa liên kết Google Sheet. Vui lòng dán link Google Sheet vào ô trên và nhấn 'Liên kết Sheet'.",
            "Google Sheet not linked. Paste your Google Sheet URL above and click 'Link Sheet'."
          )
        );
      }
      return;
    }

    if (checkedTabs.length === 0) {
      cancelPendingLoads();
      setLoadedTabRows([]);
      setFailedTabs([]);
      setExtractionResult(null);
      setSelectedColumnLetters(new Set());
      if (!options.silent) setErrorMessage(tr("Vui lòng tích chọn ít nhất một Tab làm việc để dò tìm.", "Please check at least one sheet tab to search."));
      return;
    }

    if (!targetFolderName && !options.silent) {
      setErrorMessage(tr("Vui lòng nhập hoặc chọn một thư mục ảnh đầu vào để đối chiếu.", "Please enter or select an input photo folder to match."));
      return;
    }

    const tabRows = await loadRows(checkedTabs, { force: options.force });
    if (!tabRows) return; // superseded by a newer load
    if (tabRows.length === 0 || !targetFolderName) {
      setExtractionResult(null);
      setSelectedColumnLetters(new Set());
      return;
    }

    runExtractionWithRows(tabRows);
  };

  // User picks another row with the same "Tên file" (customer listed on several rows / tabs)
  const handlePickSameFileRow = (tabTitle: string, row: number) => {
    if (loadedTabRows.length === 0) return;
    runExtractionWithRows(loadedTabRows, { tabTitle, row });
  };

  // Auto-run search when opened, folder or checked tabs change.
  // Waits for the sheet's real tab list so saved tabs are resolved against it.
  useEffect(() => {
    if (isOpen && profile && tabsReady && modalTab === "extract") {
      runExtraction({ silent: true });
    }
  }, [isOpen, profile?.id, profile?.spreadsheetId, tabsReady, checkedTabsKey, targetFolderName, modalTab, reloadToken]);

  // Handle picking custom folder from disk
  const handleBrowseFolder = async () => {
    try {
      const selected = await open({
        directory: true,
        multiple: false,
        title: tr("Chọn thư mục chụp cần lấy mã ảnh", "Select photo folder to extract codes"),
      });
      if (selected && typeof selected === "string") {
        setSelectedFolder(selected);
        setCustomFolderName(getFolderName(selected));
        setUseCustomFolder(false);
      }
    } catch (err) {
      console.error("Open directory error:", err);
    }
  };

  // Handle Google OAuth login
  const handleConnectGoogle = async () => {
    setErrorMessage(null);
    try {
      const connected = await googleCredentialManager.connectGoogle();
      if (connected && profile?.spreadsheetId) {
        await fetchSheetTabsMetadata();
        // Reload checked tabs via the auto-run effect (fresh closure after the awaits)
        clearRowsCache();
        setReloadToken((t) => t + 1);
      }
    } catch (err: any) {
      setErrorMessage(tr(`Lỗi kết nối Google: ${err.message || err}`, `Google connection error: ${err.message || err}`));
    }
  };

  // Handle Google OAuth disconnect
  const handleDisconnectGoogle = async () => {
    try {
      await googleCredentialManager.disconnectGoogle();
      cancelPendingLoads();
      clearRowsCache();
      setLoadedTabRows([]);
      setFailedTabs([]);
      setExtractionResult(null);
      setSelectedColumnLetters(new Set());
    } catch (err: any) {
      console.error("Disconnect Google error:", err);
      setErrorMessage(tr("Lỗi khi đăng xuất Google: ", "Google sign-out error: ") + (err.message || String(err)));
    }
  };

  // Helper to extract spreadsheet ID from URL or raw ID
  const extractSpreadsheetId = (input: string): string => {
    const trimmed = input.trim();
    const match = trimmed.match(/\/spreadsheets(?:\/u\/\d+)?\/d\/([a-zA-Z0-9-_]+)/);
    if (match && match[1]) {
      return match[1];
    }
    if (/^[a-zA-Z0-9-_]{15,}$/.test(trimmed)) {
      return trimmed;
    }
    return trimmed;
  };

  // Handle apply new Sheet URL
  const handleApplySheetUrl = async (customUrl?: string) => {
    const rawUrl = (customUrl !== undefined ? customUrl : sheetUrlInput).trim();
    if (!rawUrl) {
      setErrorMessage(tr("Vui lòng dán link Google Sheet (URL) hoặc nhập mã Spreadsheet ID.", "Please paste a Google Sheet URL or enter the Spreadsheet ID."));
      return;
    }

    const sheetId = extractSpreadsheetId(rawUrl);
    if (!sheetId || sheetId.length < 15) {
      setErrorMessage(
        tr(
          "Link Google Sheet không hợp lệ. Vui lòng dán đầy đủ đường link (ví dụ: https://docs.google.com/spreadsheets/d/...)",
          "Invalid Google Sheet link. Please paste the full URL (e.g., https://docs.google.com/spreadsheets/d/...)"
        )
      );
      return;
    }

    setErrorMessage(null);
    setIsApplyingSheet(true);

    try {
      const baseProfile = activeProfile || profiles[0] || DEFAULT_PRODUCTION_PROFILE;
      const fullUrl = rawUrl.startsWith("http")
        ? rawUrl
        : `https://docs.google.com/spreadsheets/d/${sheetId}/edit`;

      const updatedProfile: WorkspaceProfile = {
        ...baseProfile,
        spreadsheetId: sheetId,
        spreadsheetTitle: "Google Sheet",
        updatedAt: new Date().toISOString(),
      };

      saveProfile(updatedProfile);
      useContactSheetStore.getState().setLastSheetUrl(fullUrl);

      // Fetch remote tabs
      setIsLoadingMetadata(true);
      let tabsList: string[] = [];
      try {
        const meta = await sheetDiscoveryService.fetchSpreadsheetMetadata(sheetId, false);
        if (meta && meta.tabs && meta.tabs.length > 0) {
          tabsList = meta.tabs.map((t) => t.title);
          setAvailableTabs(tabsList);
        }
      } catch (metaErr: any) {
        console.warn("Could not fetch remote tabs for sheet:", metaErr);
      } finally {
        setIsLoadingMetadata(false);
      }

      const targetTab = tabsList.length > 0
        ? (tabsList.includes(updatedProfile.selectedTabTitle) ? updatedProfile.selectedTabTitle : tabsList[0])
        : updatedProfile.selectedTabTitle || "Edit 9/2026";

      if (targetTab !== updatedProfile.selectedTabTitle) {
        switchActiveTab(targetTab);
      }

      // Rows of the checked tabs (those still on this sheet, else the active tab) are loaded
      // and matched by the auto-run effect once the tab list of this sheet is known
      clearRowsCache();
      setTabsReadyFor(sheetId);
      setReloadToken((t) => t + 1);
    } catch (err: any) {
      console.error("Failed to link Google Sheet:", err);
      setErrorMessage(
        err.message ||
          tr(
            "Không thể kết nối hoặc đọc Google Sheet này. Hãy chắc chắn tài khoản Google của bạn đã được cấp quyền xem/sửa bảng tính.",
            "Could not connect or read this Google Sheet. Make sure your Google account has view/edit permission."
          )
      );
    } finally {
      setIsApplyingSheet(false);
    }
  };

  // Handle Unlink Sheet
  const handleUnlinkSheet = () => {
    if (!profile) return;
    saveProfile({
      ...profile,
      spreadsheetId: "",
      spreadsheetTitle: tr("Chưa liên kết", "Unlinked"),
      updatedAt: new Date().toISOString(),
    });
    setSheetUrlInput("");
    cancelPendingLoads();
    clearRowsCache();
    setLoadedTabRows([]);
    setFailedTabs([]);
    setExtractionResult(null);
  };

  // Toggle column selection checkbox
  const handleToggleColumn = (letter: string) => {
    const next = new Set(selectedColumnLetters);
    if (next.has(letter)) {
      next.delete(letter);
    } else {
      next.add(letter);
    }
    setSelectedColumnLetters(next);
  };

  // Calculate selected columns and code items
  const activeSelectedColumns = useMemo(() => {
    if (!extractionResult) return [];
    return extractionResult.candidateColumns.filter((c) => selectedColumnLetters.has(c.columnLetter));
  }, [extractionResult, selectedColumnLetters]);

  const formattedCodePreview = useMemo(() => {
    if (activeSelectedColumns.length === 0) return "";
    return sheetExtractorService.formatExtractedCodes(activeSelectedColumns);
  }, [activeSelectedColumns]);

  const totalCodesCount = useMemo(() => {
    if (!formattedCodePreview) return 0;
    return formattedCodePreview.split("\n").filter(Boolean).length;
  }, [formattedCodePreview]);

  // Apply codes to main input and optionally update status on Sheet
  const handleApplyCodes = () => {
    if (!formattedCodePreview) return;

    // 1. Set codes into Photo Picker
    if (insertMode === "append" && rawCodeInput.trim()) {
      setRawCodeInput(rawCodeInput.trim() + "\n" + formattedCodePreview);
    } else {
      setRawCodeInput(formattedCodePreview);
    }

    // 2. Remember sheet filter context so that when user clicks "Lọc file" and the operation completes,
    // the app automatically updates the status on Google Sheet!
    // Row, tab and status column all belong to the MATCHED row's tab (not the active tab).
    if (profile && extractionResult?.matchedRow) {
      const matchedTab = extractionResult.matchedTabTitle || statusTabTitle;
      setSheetFilterContext({
        profileId: profile.id,
        spreadsheetId: profile.spreadsheetId,
        tabTitle: matchedTab,
        matchedRow: extractionResult.matchedRow,
        jobName: extractionResult.jobFolderName,
        folderName: targetFolderName,
        statusColumnLetter: statusMapping?.columnLetter,
        statusValue: configuredStatusValue,
        autoUpdateOnFilterComplete: updateFilterStatus,
      });
      console.log(
        `[SheetCodeExtractor] Saved sheet filter context for Row ${extractionResult.matchedRow}, tab "${matchedTab}", col ${statusMapping?.columnLetter}, status: "${configuredStatusValue}"`
      );
    }

    // 3. Immediately close modal so user can work in Photo Picker without waiting
    onClose();
  };

  // Tab 2: Scan headers from target tab
  const handleScanTabStructure = async () => {
    if (!profile) return;
    setIsScanningTabColumns(true);
    setErrorMessage(null);
    try {
      const tabInfo = {
        sheetId: profile.selectedTabId,
        title: configTabTitle || currentTabTitle,
        index: 0,
        rowCount: 1000,
        columnCount: 26,
        hidden: false,
      };

      const analysis = await sheetDiscoveryService.analyzeTabSchema(
        profile.spreadsheetId,
        tabInfo,
        30,
        profile.isMockSandbox
      );

      if (analysis.columns && analysis.columns.length > 0) {
        const mapped = analysis.columns.map((c) => ({
          letter: c.letter,
          header: c.headerName || tr(`Cột ${c.letter}`, `Col ${c.letter}`),
        }));
        setScannedColumns(mapped);
      }

      if (analysis.detectedHeaderRow) {
        setConfigHeaderRow(analysis.detectedHeaderRow);
        setConfigStartRow(analysis.detectedHeaderRow + 1);
      }
    } catch (err: any) {
      console.warn("Failed to scan tab structure, falling back to profile mappings:", err);
      // Fallback to active profile mappings
      const fromMappings = profile.fieldMappings.map((m) => ({
        letter: m.columnLetter,
        header: m.columnHeader || tr(`Cột ${m.columnLetter}`, `Col ${m.columnLetter}`),
      }));
      setScannedColumns(fromMappings);
    } finally {
      setIsScanningTabColumns(false);
    }
  };

  // Tab 2: Available column choices - all A-Z columns enriched with detected or mapped headers
  const displayColumnsList = useMemo(() => {
    const headerMap = new Map<string, string>();
    (profile?.fieldMappings || []).forEach((m) => {
      if (m.columnHeader) headerMap.set(m.columnLetter, m.columnHeader);
    });
    scannedColumns.forEach((c) => {
      if (c.header) headerMap.set(c.letter, c.header);
    });

    return STANDARD_LETTERS.map((letter) => ({
      letter,
      header: headerMap.get(letter) || tr(`Cột ${letter}`, `Col ${letter}`),
    }));
  }, [scannedColumns, profile?.fieldMappings, lang]);

  // Tab 2: Save configuration for selected tab
  const handleSaveTabConfig = () => {
    const baseProfile = activeProfile || profiles[0];
    if (!baseProfile) return;

    // Build or clone tab mappings
    const currentTabConfig = baseProfile.tabConfigurations?.[configTabTitle];
    const baseMappings: FieldMapping[] = (
      currentTabConfig?.fieldMappings || baseProfile.fieldMappings || []
    ).map((m) => ({ ...m }));

    const upsertField = (
      semanticField: SemanticField,
      letter: string,
      defaultHeader: string,
      permission: FieldPermission,
      writePolicy: WritePolicy
    ) => {
      const idx = baseMappings.findIndex((m) => m.semanticField === semanticField);
      if (!letter || letter === "NONE") {
        if (idx >= 0) {
          baseMappings[idx].permission = "IGNORE";
        }
        return;
      }

      const colIdx = letter.toUpperCase().charCodeAt(0) - 65;
      const colHeader = displayColumnsList.find((c) => c.letter === letter)?.header || defaultHeader;

      if (idx >= 0) {
        baseMappings[idx].columnLetter = letter.toUpperCase();
        baseMappings[idx].columnIndex = colIdx;
        baseMappings[idx].columnHeader = colHeader;
        baseMappings[idx].permission = permission;
        baseMappings[idx].writePolicy = writePolicy;
      } else {
        baseMappings.push({
          semanticField,
          columnLetter: letter.toUpperCase(),
          columnIndex: colIdx,
          columnHeader: colHeader,
          permission,
          isFormulaDerived: false,
          writePolicy,
        });
      }
    };

    // 1. Tên file (H - Tên file)
    upsertField("JOB_FOLDER_NAME", configJobFolderCol, tr("Tên file", "File Name"), "READ_ONLY", "SET_IF_EMPTY");

    // 2. Mã ảnh chọn (1) (I - Mã ảnh chọn (1))
    upsertField("SELECTED_IMAGE_CODES_PRIMARY", configCodeCol1, tr("Mã ảnh chọn (1)", "Selected Codes (1)"), "READ_ONLY", "SET_IF_EMPTY");

    // 3. Mã ảnh chọn (2) (J - Mã ảnh chọn (2))
    upsertField(
      "SELECTED_IMAGE_CODES_SECONDARY",
      configCodeCol2,
      tr("Mã ảnh chọn (2)", "Selected Codes (2)"),
      configCodeCol2 === "NONE" || configCodeCol2Permission === "IGNORE" ? "IGNORE" : "READ_ONLY",
      "SET_IF_EMPTY"
    );

    // 4. Trạng thái lọc (G - Trạng Thái 1)
    upsertField(
      "PHOTO_PICK_STATUS",
      configStatusCol,
      tr("Trạng Thái 1", "Status 1"),
      configStatusCol === "NONE" ? "IGNORE" : configStatusPermission,
      configStatusWritePolicy
    );

    const tabConfig: TabConfiguration = {
      sheetId: baseProfile.selectedTabId,
      tabTitle: configTabTitle,
      headerRow: configHeaderRow,
      rowScope: {
        startRow: configStartRow,
        ignoreEmptyRows: true,
      },
      fieldMappings: baseMappings,
      schemaFingerprint: `fp_${Date.now()}`,
      updatedAt: new Date().toISOString(),
    };

    const existingConfigs = baseProfile.tabConfigurations || {};
    const updatedConfigs = {
      ...existingConfigs,
      [configTabTitle]: tabConfig,
    };

    const isCurrentTab = baseProfile.selectedTabTitle === configTabTitle;
    const existingValues = baseProfile.valueMappings || [];
    const updatedValues = [
      ...existingValues.filter((v) => v.semanticRole !== "PHOTO_PICK_STATUS_COMPLETED"),
      ...(configStatusValue.trim()
        ? [
            {
              semanticRole: "PHOTO_PICK_STATUS_COMPLETED" as const,
              sheetValue: configStatusValue.trim(),
            },
          ]
        : []),
    ];

    const updatedProfile: WorkspaceProfile = {
      ...baseProfile,
      tabConfigurations: updatedConfigs,
      valueMappings: updatedValues,
      ...(isCurrentTab
        ? {
            selectedTabTitle: configTabTitle,
            selectedTabId: tabConfig.sheetId,
            headerRow: tabConfig.headerRow,
            fieldMappings: tabConfig.fieldMappings,
            rowScope: tabConfig.rowScope,
            schemaFingerprint: tabConfig.schemaFingerprint,
          }
        : {}),
      updatedAt: new Date().toISOString(),
    };

    // Save atomically so tabConfigurations and fieldMappings are preserved together!
    saveProfile(updatedProfile);

    setConfigSavedSuccess(true);
    setTimeout(() => setConfigSavedSuccess(false), 3500);
  };

  if (!isOpen) return null;

  const isConnected = googleConnection.status === "CONNECTED" || profile?.isMockSandbox;

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto flex items-center justify-center p-3 sm:p-4 bg-black/75 backdrop-blur-sm animate-fade-in select-none">
      <div className="bg-card border border-border/80 rounded-xl shadow-2xl w-full max-w-2xl flex flex-col overflow-hidden h-[82vh] max-h-[720px] min-h-[480px] my-auto">
        {/* Header with Navigation Tabs */}
        <div className="shrink-0 px-5 py-3.5 border-b border-border/60 flex items-center justify-between bg-muted/20">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 rounded-lg bg-emerald-500/10 border border-emerald-500/25 flex items-center justify-center text-emerald-500">
              <FileSpreadsheet size={18} />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-foreground flex items-center gap-2">
                {tr("Kết nối & Truy xuất Google Sheet", "Connect & Extract Google Sheet")}
                <span className="text-[10px] font-normal px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30">
                  {tr("Lọc ảnh Studio", "Studio Photo Picker")}
                </span>
              </h2>
              <p className="text-[11px] text-muted-foreground">
                {tr("Tự động lấy mã chọn từ Google Sheet dựa theo tên thư mục ảnh", "Automatically extract photo codes from Google Sheet by customer folder name")}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted/40 transition-colors cursor-pointer"
          >
            <X size={18} />
          </button>
        </div>

        {/* Top Tab Switcher: [ Truy xuất mã ] and [ Cấu hình Sheet & Cột ] */}
        <div className="shrink-0 px-5 pt-2.5 pb-0 bg-muted/10 border-b border-border/40 flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setModalTab("extract");
            }}
            className={`px-3.5 py-1.5 rounded-t-lg text-xs font-medium flex items-center gap-2 border-b-2 transition-all select-none ${
              modalTab === "extract"
                ? "border-emerald-500 text-emerald-600 dark:text-emerald-400 bg-background font-semibold cursor-pointer"
                : "border-transparent text-muted-foreground hover:text-foreground hover:bg-muted/30 cursor-pointer"
            }`}
          >
            <FileSpreadsheet size={13} className={modalTab === "extract" ? "text-emerald-500" : ""} />
            <span>{tr("Truy xuất mã chọn", "Extract Photo Codes")}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setModalTab("config");
            }}
            className={`px-3.5 py-1.5 rounded-t-lg text-xs font-medium flex items-center gap-2 border-b-2 transition-all select-none ${
              modalTab === "config"
                ? "border-primary text-primary bg-background font-semibold cursor-pointer"
                : "border-transparent text-muted-foreground hover:text-foreground hover:bg-muted/30 cursor-pointer"
            }`}
          >
            <Settings2 size={13} className={modalTab === "config" ? "text-primary" : ""} />
            <span>{tr("Cấu hình Sheet & Cột", "Sheet & Column Config")}</span>
          </button>
        </div>

        {/* Modal Body */}
        <div className="min-h-0 flex-1 overflow-y-auto p-5 space-y-4 text-xs">
          {/* Connection status banner: Chưa kết nối */}
          {!isConnected && (
            <div className="p-3 bg-amber-500/10 border border-amber-500/25 rounded-lg flex items-center justify-between">
              <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400">
                <AlertCircle size={16} className="shrink-0" />
                <span>{tr("Chưa kết nối tài khoản Google để truy xuất Google Sheet.", "Google account not connected to access Google Sheets.")}</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {isConnectingGoogle && (
                  <button
                    type="button"
                    onClick={() => void googleCredentialManager.cancelGoogleConnect()}
                    className="px-3 py-1 border border-border text-foreground rounded-md text-xs font-medium hover:bg-foreground/[0.06] transition-colors cursor-pointer"
                  >
                    {tr("Hủy", "Cancel")}
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleConnectGoogle}
                  className="px-3 py-1 bg-amber-500 text-white rounded-md text-xs font-medium hover:bg-amber-600 transition-colors flex items-center gap-1.5 shadow-sm cursor-pointer"
                >
                  {isConnectingGoogle ? <RefreshCw size={12} className="animate-spin" /> : <LogIn size={12} />}
                  {isConnectingGoogle ? tr("Mở lại trình duyệt", "Reopen browser") : tr("Kết nối Google", "Connect Google")}
                </button>
              </div>
            </div>
          )}

          {/* Connection status banner: Đã kết nối + Nút Đăng xuất Google */}
          {isConnected && (
            <div className="p-2.5 bg-emerald-500/10 border border-emerald-500/25 rounded-lg flex items-center justify-between text-xs">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-6 h-6 rounded-full bg-emerald-500/20 border border-emerald-500/40 text-emerald-600 dark:text-emerald-400 flex items-center justify-center font-bold text-[10px] shrink-0 overflow-hidden">
                  {googleConnection.avatarUrl ? (
                    <img src={googleConnection.avatarUrl} alt="Avatar" className="w-6 h-6 rounded-full object-cover" />
                  ) : (
                    <CheckCircle2 size={14} />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-foreground truncate max-w-[220px] sm:max-w-[340px]">
                      {googleConnection.accountEmail || (profile?.isMockSandbox ? "Sandbox Mode (Mock)" : tr("Tài khoản Google", "Google Account"))}
                    </span>
                    <span className="text-[9px] px-1.5 py-0.2 rounded-full bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 font-semibold border border-emerald-500/30">
                      {tr("Đã kết nối", "Connected")}
                    </span>
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={handleDisconnectGoogle}
                className="px-2.5 py-1 bg-muted/60 hover:bg-destructive/15 text-muted-foreground hover:text-destructive border border-border/60 hover:border-destructive/30 rounded text-[11px] font-medium transition-colors flex items-center gap-1.5 cursor-pointer shrink-0"
                title={tr("Đăng xuất tài khoản Google này để kết nối tài khoản khác", "Sign out of this Google account to connect another")}
              >
                <LogOut size={12} />
                <span>{tr("Đăng xuất Google", "Sign out")}</span>
              </button>
            </div>
          )}

          {/* Google Sheet URL / ID Input Bar */}
          <div className="p-3 bg-muted/30 border border-border/60 rounded-lg space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-semibold text-foreground flex items-center gap-1.5">
                <FileSpreadsheet size={13} className="text-emerald-500" />
                <span>{tr("Link Google Sheet (Trang tính cần lấy mã):", "Google Sheet Link (Source spreadsheet):")}</span>
              </label>
              {profile?.spreadsheetId && (
                <div className="flex items-center gap-2">
                  <span className="text-[10px] text-muted-foreground font-mono truncate max-w-[160px]" title={profile.spreadsheetId}>
                    ID: {profile.spreadsheetId}
                  </span>
                  <button
                    type="button"
                    onClick={handleUnlinkSheet}
                    className="text-[10px] text-destructive hover:underline cursor-pointer"
                    title={tr("Gỡ liên kết bảng tính này", "Unlink this spreadsheet")}
                  >
                    {tr("Gỡ link", "Unlink")}
                  </button>
                </div>
              )}
            </div>

            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                <input
                  type="text"
                  placeholder={tr("Dán link Google Sheet (https://docs.google.com/spreadsheets/d/...) hoặc ID tại đây...", "Paste Google Sheet link (https://docs.google.com/spreadsheets/d/...) or ID here...")}
                  value={sheetUrlInput}
                  onChange={(e) => setSheetUrlInput(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && handleApplySheetUrl()}
                  className="w-full bg-background border border-border/60 rounded px-3 py-1.5 text-xs text-foreground focus:outline-none focus:border-primary placeholder:text-muted-foreground/60 pr-8 font-mono"
                />
                {sheetUrlInput && (
                  <button
                    type="button"
                    onClick={() => setSheetUrlInput("")}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground p-0.5 cursor-pointer"
                    title={tr("Xóa ô nhập", "Clear input")}
                  >
                    <X size={12} />
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => handleApplySheetUrl()}
                disabled={isApplyingSheet || !sheetUrlInput.trim()}
                className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white font-semibold rounded text-xs transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shrink-0 shadow-xs"
                title={tr("Áp dụng link Sheet và tải các tab & dữ liệu", "Apply Sheet URL and load tabs & data")}
              >
                {isApplyingSheet ? <RefreshCw size={12} className="animate-spin" /> : <Link size={12} />}
                <span>{profile?.spreadsheetId ? tr("Đổi Sheet", "Change Sheet") : tr("Liên kết Sheet", "Link Sheet")}</span>
              </button>

              {profile?.spreadsheetId && (
                <button
                  type="button"
                  onClick={() => {
                    const url = sheetUrlInput.startsWith("http")
                      ? sheetUrlInput
                      : `https://docs.google.com/spreadsheets/d/${profile.spreadsheetId}/edit`;
                    openUrl(url).catch(() => {});
                  }}
                  className="p-1.5 border border-border/60 hover:bg-muted/50 rounded text-muted-foreground hover:text-foreground cursor-pointer shrink-0"
                  title={tr("Mở Google Sheet trên trình duyệt", "Open Google Sheet in browser")}
                >
                  <ExternalLink size={13} />
                </button>
              )}
            </div>
          </div>

          {/* Error Message */}
          {errorMessage && (
            <div className="p-3 bg-destructive/10 border border-destructive/25 text-destructive rounded-lg flex items-start gap-2 text-xs">
              <AlertCircle size={15} className="shrink-0 mt-0.5" />
              <div className="flex-1 leading-relaxed whitespace-pre-wrap">{errorMessage}</div>
            </div>
          )}

          {/* ========================================================================= */}
          {/* TAB 1: TRUY XUẤT MÃ                                                      */}
          {/* ========================================================================= */}
          {modalTab === "extract" && (
            <div className="space-y-4">
              {!profile?.spreadsheetId ? (
                <div className="p-8 text-center border border-dashed border-border/80 rounded-xl bg-muted/10 flex flex-col items-center justify-center space-y-3">
                  <div className="w-12 h-12 rounded-full bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-500">
                    <FileSpreadsheet size={24} />
                  </div>
                  <div className="space-y-1">
                    <h4 className="text-sm font-semibold text-foreground">{tr("Chưa liên kết Google Sheet", "Google Sheet Not Linked")}</h4>
                    <p className="text-xs text-muted-foreground max-w-md">
                      {tr('Vui lòng dán đường link Google Sheet của bạn vào ô bên trên rồi nhấn', "Paste your Google Sheet link above and click")} <strong>"{tr("Liên kết Sheet", "Link Sheet")}"</strong> {tr("để app đọc danh sách mã ảnh và cập nhật trạng thái tự động.", "so the app can extract photo codes and auto-update status.")}
                    </p>
                  </div>
                </div>
              ) : (
                <>
                  {/* Quick Tab & Sync status */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 bg-muted/30 border border-border/50 rounded-lg">
                    <div className="min-w-0">
                      <div className="flex items-center justify-between mb-1 gap-2">
                        <label className="text-[10px] text-muted-foreground uppercase tracking-wider font-semibold flex items-center gap-1">
                          {tr("Tab làm việc (Trang tính)", "Sheet Tabs")} · {checkedTabs.length}/{availableTabs.length}
                          {isLoadingMetadata && <RefreshCw size={10} className="animate-spin" />}
                        </label>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={handleToggleAllTabs}
                            className="text-[10px] font-medium text-primary hover:underline cursor-pointer"
                          >
                            {checkedTabs.length === availableTabs.length ? tr("Bỏ chọn", "Deselect all") : tr("Chọn tất cả", "Select all")}
                          </button>
                          <button
                            type="button"
                            onClick={() => openConfigForTab(statusTabTitle)}
                            className="p-1 border border-border/60 hover:bg-muted/50 rounded text-muted-foreground hover:text-foreground cursor-pointer"
                            title={tr(`Cấu hình cột cho Tab "${statusTabTitle}"`, `Configure columns for Tab "${statusTabTitle}"`)}
                          >
                            <Settings2 size={12} />
                          </button>
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto custom-scrollbar">
                        {availableTabs.map((t) => {
                          const checked = checkedTabs.includes(t);
                          return (
                            <label
                              key={t}
                              className={`flex items-center gap-1.5 px-2 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer transition-colors ${
                                checked
                                  ? "bg-primary/10 border-primary/50 text-foreground"
                                  : "bg-background border-border/70 text-muted-foreground hover:text-foreground"
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => handleToggleTab(t)}
                                className="w-3 h-3 accent-primary cursor-pointer"
                              />
                              {t}
                            </label>
                          );
                        })}
                      </div>
                      {checkedTabs.length === 0 && (
                        <p className="text-[10px] text-amber-600 dark:text-amber-400 mt-1">
                          {tr("Chưa chọn Tab nào — tích ít nhất một Tab để dò tìm dòng khách.", "No tabs selected — check at least one tab to search customer rows.")}
                        </p>
                      )}
                    </div>

                    <div>
                      <label className="text-[10px] text-muted-foreground uppercase tracking-wider font-semibold block mb-1">
                        {tr("Dữ liệu Sheet đã nạp", "Loaded Sheet Data")}
                      </label>
                      <div className="text-muted-foreground flex items-center justify-between py-1 gap-2">
                        <span className="text-[11px] font-medium text-foreground">
                          {loadedTabRows.length > 0
                            ? `${totalLoadedRows} ${tr("dòng dữ liệu", "rows")}${loadedTabRows.length > 1 ? ` · ${loadedTabRows.length} ${tr("Tab", "Tabs")}` : ""}`
                            : tr("Chưa tải dòng", "No rows loaded")}
                        </span>
                        <button
                          type="button"
                          onClick={() => runExtraction({ force: true, silent: true })}
                          disabled={isLoadingRows || checkedTabs.length === 0}
                          className="px-2.5 py-1 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 rounded-md text-[11px] font-semibold flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-50 shadow-2xs"
                          title={tr("Tải lại toàn bộ dữ liệu dòng Google Sheet mới nhất & quét lại", "Reload latest Google Sheet rows & rescan")}
                        >
                          <RefreshCw size={11} className={isLoadingRows ? "animate-spin" : ""} />
                          <span>{tr("Làm mới dữ liệu", "Refresh Data")}</span>
                        </button>
                      </div>
                      {failedTabs.length > 0 && loadedTabRows.length > 0 && (
                        <p className="text-[10px] text-amber-600 dark:text-amber-400 leading-snug" title={failedTabs.join(", ")}>
                          {tr("Bỏ qua Tab không tải được:", "Skipped failed tab(s):")} {failedTabs.join(", ")}
                        </p>
                      )}
                    </div>
                  </div>

              {/* Folder Selection */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-semibold text-foreground flex items-center gap-1.5">
                    <Folder size={13} className="text-primary" />
                    {tr("Thư mục ảnh đầu vào:", "Input photo folder:")}
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setUseCustomFolder(!useCustomFolder)}
                      className="text-[10px] text-primary hover:underline cursor-pointer"
                    >
                      {useCustomFolder ? tr("Chọn từ thư mục đã thêm vào app", "Select from queued folders") : tr("Nhập tên / đường dẫn khác", "Enter custom name / path")}
                    </button>
                  </div>
                </div>

                {!useCustomFolder && inputFolders.length > 0 ? (
                  <div className="flex gap-2">
                    <select
                      value={selectedFolder}
                      onChange={(e) => {
                        const val = e.target.value;
                        setSelectedFolder(val);
                        selectSingleInputFolder(val);
                      }}
                      className="flex-1 bg-background border border-border/60 rounded-md px-3 py-1.5 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary font-medium"
                    >
                      {inputFolders.map((f, idx) => (
                        <option key={idx} value={f}>
                          {getFolderName(f)} ({f})
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={handleBrowseFolder}
                      className="px-2.5 py-1.5 border border-border/60 bg-muted/30 hover:bg-muted/60 rounded-md text-[11px] text-foreground transition-colors cursor-pointer"
                    >
                      {tr("Thư mục khác", "Other Folder")}
                    </button>
                  </div>
                ) : (
                  <div className="flex gap-2">
                    <input
                      type="text"
                      placeholder={tr("Ví dụ: 4-9 8h phuog_thyur08 - peppa 2cc...", "e.g., 4-9 8h customer_name...")}
                      value={customFolderName}
                      onChange={(e) => setCustomFolderName(e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && runExtraction()}
                      className="flex-1 bg-background border border-border/60 rounded-md px-3 py-1.5 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-primary font-medium"
                    />
                    <button
                      type="button"
                      onClick={handleBrowseFolder}
                      className="px-2.5 py-1.5 border border-border/60 bg-muted/30 hover:bg-muted/60 rounded-md text-[11px] text-foreground transition-colors cursor-pointer"
                    >
                      {tr("Duyệt", "Browse")}
                    </button>
                    <button
                      type="button"
                      onClick={() => runExtraction()}
                      disabled={isLoadingRows}
                      className="px-3 py-1.5 bg-primary text-primary-foreground rounded-md text-xs font-medium hover:bg-primary/90 transition-colors flex items-center gap-1.5 cursor-pointer shadow-xs"
                    >
                      {isLoadingRows ? <RefreshCw size={12} className="animate-spin" /> : <Search size={12} />}
                      {tr("Dò tìm", "Search")}
                    </button>
                  </div>
                )}
              </div>

              {/* Extraction Progress or Results */}
              {isLoadingRows ? (
                <div className="p-8 border border-border/60 rounded-xl bg-muted/10 flex flex-col items-center justify-center gap-2.5 text-muted-foreground">
                  <RefreshCw size={24} className="animate-spin text-primary" />
                  <p className="text-xs text-center">
                    {checkedTabs.length > 1
                      ? tr(
                          `Đang tải & đối chiếu dòng khách hàng trên ${checkedTabs.length} Tab: ${checkedTabs.join(", ")}...`,
                          `Loading & matching customer rows across ${checkedTabs.length} tabs: ${checkedTabs.join(", ")}...`
                        )
                      : tr(
                          `Đang đối chiếu dòng khách hàng trên Tab "${checkedTabs[0] || currentTabTitle}"...`,
                          `Matching customer rows on tab "${checkedTabs[0] || currentTabTitle}"...`
                        )}
                  </p>
                </div>
              ) : extractionResult ? (
                <div className="space-y-3">
                  {/* Row Match Banner */}
                  <div
                    className={`p-3 rounded-lg border flex items-center justify-between ${
                      extractionResult.status === "READY"
                        ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-950 dark:text-emerald-200"
                        : extractionResult.status === "NEEDS_REVIEW"
                        ? "bg-amber-500/10 border-amber-500/30 text-amber-950 dark:text-amber-200"
                        : "bg-destructive/10 border-destructive/30 text-destructive"
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      {extractionResult.status === "READY" ? (
                        <CheckCircle2 size={18} className="text-emerald-500 shrink-0" />
                      ) : extractionResult.status === "NEEDS_REVIEW" ? (
                        <AlertCircle size={18} className="text-amber-500 shrink-0" />
                      ) : (
                        <X size={18} className="text-destructive shrink-0" />
                      )}
                      <div>
                        <div className="font-semibold text-xs flex items-center gap-2">
                          {extractionResult.matchedRow ? (
                            <span>
                              Tab {extractionResult.matchedTabTitle} · {tr("Dòng", "Row")} {extractionResult.matchedRow}:{" "}
                              {extractionResult.customerName || extractionResult.jobFolderName}
                            </span>
                          ) : (
                            <div className="flex items-center gap-2 flex-wrap">
                              <span>
                                {tr(
                                  `Không tìm thấy dòng khớp trên ${extractionResult.searchedTabs.length} tab:`,
                                  `No matching row found across ${extractionResult.searchedTabs.length} tab(s):`
                                )}{" "}
                                {extractionResult.searchedTabs.join(", ")}
                              </span>
                              <button
                                type="button"
                                onClick={() => runExtraction({ force: true, silent: true })}
                                disabled={isLoadingRows}
                                className="px-2 py-0.5 bg-primary/15 hover:bg-primary/25 text-primary border border-primary/30 rounded text-[10px] font-semibold flex items-center gap-1 transition-all cursor-pointer disabled:opacity-50"
                                title={tr("Tải lại dòng từ Google Sheet", "Reload rows from Google Sheet")}
                              >
                                <RefreshCw size={10} className={isLoadingRows ? "animate-spin" : ""} />
                                <span>{tr("Quét lại Sheet", "Rescan Sheet")}</span>
                              </button>
                            </div>
                          )}
                          {extractionResult.confidence && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-background/60 border border-current/20 font-mono">
                              {Math.round(extractionResult.confidence * 100)}% {tr("Khớp", "Match")}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] opacity-80 mt-0.5">
                          {extractionResult.reason || tr("Đã khớp đúng tên thư mục với Cột H (Tên file).", "Exact folder name match with Column H (File Name).")}
                        </div>

                        {/* Same "Tên file" on several rows / tabs: let the user switch row */}
                        {extractionResult.sameFileRows.length > 1 && (
                          <div className="flex items-center gap-1.5 flex-wrap mt-1.5">
                            <span className="text-[10px] opacity-80">{tr("Chọn dòng khác:", "Switch row:")}</span>
                            {extractionResult.sameFileRows.map((r) => {
                              const isActive =
                                r.tabTitle === extractionResult.matchedTabTitle && r.row === extractionResult.matchedRow;
                              return (
                                <button
                                  key={`${r.tabTitle}:${r.row}`}
                                  type="button"
                                  onClick={() => handlePickSameFileRow(r.tabTitle, r.row)}
                                  className={`px-1.5 py-0.5 rounded border text-[10px] font-medium transition-colors cursor-pointer ${
                                    isActive
                                      ? "bg-emerald-500/20 border-emerald-500/50 text-emerald-700 dark:text-emerald-300"
                                      : "bg-background/60 border-border/60 text-muted-foreground hover:text-foreground"
                                  }`}
                                  title={`${r.hasCodes ? tr("Có mã ảnh", "Has codes") : tr("Chưa có mã ảnh", "No codes yet")}${r.isCompleted ? ` · ${tr("Trạng thái", "Status")} "${configuredStatusValue}"` : ""}`}
                                >
                                  Tab {r.tabTitle} · {tr("Dòng", "Row")} {r.row}
                                  {r.isCompleted ? ` · ${configuredStatusValue}` : ""}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Candidate Columns Checkboxes */}
                  {extractionResult.candidateColumns.length > 0 ? (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold text-foreground flex items-center gap-1.5">
                          <Layers size={13} className="text-primary" />
                          {tr("Chọn ô cột mã ảnh cần sao chép:", "Select photo code column(s) to copy:")}
                        </span>
                        <span className="text-[10px] text-muted-foreground">
                          {tr(`${activeSelectedColumns.length} cột đã chọn (${totalCodesCount} mã ảnh)`, `${activeSelectedColumns.length} column(s) selected (${totalCodesCount} codes)`)}
                        </span>
                      </div>

                      <div className="space-y-2 max-h-40 overflow-y-auto pr-1">
                        {extractionResult.candidateColumns.map((col) => {
                          const isChecked = selectedColumnLetters.has(col.columnLetter);
                          return (
                            <div
                              key={col.columnLetter}
                              onClick={() => handleToggleColumn(col.columnLetter)}
                              className={`p-2.5 rounded-lg border transition-all cursor-pointer flex items-start gap-3 ${
                                isChecked
                                  ? "bg-emerald-500/5 border-emerald-500/40 shadow-2xs"
                                  : "bg-muted/10 border-border/60 hover:bg-muted/30"
                              }`}
                            >
                              <button
                                type="button"
                                className="mt-0.5 text-primary focus:outline-none"
                              >
                                {isChecked ? (
                                  <CheckSquare size={16} className="text-emerald-500" />
                                ) : (
                                  <Square size={16} className="text-muted-foreground" />
                                )}
                              </button>

                              <div className="flex-1 min-w-0">
                                <div className="flex items-center justify-between">
                                  <div className="flex items-center gap-2">
                                    <span className="font-semibold text-xs text-foreground">
                                      {tr("Cột", "Col")} {col.columnLetter}: {col.columnHeader}
                                    </span>
                                    {col.isPrimary ? (
                                      <span className="text-[9px] px-1.5 py-0.2 rounded bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 font-medium border border-emerald-500/30">
                                        {tr("Mã chính (1)", "Primary (1)")}
                                      </span>
                                    ) : (
                                      <span className="text-[9px] px-1.5 py-0.2 rounded bg-blue-500/15 text-blue-600 dark:text-blue-400 font-medium border border-blue-500/30">
                                        {tr("Mã phụ (2)", "Secondary (2)")}
                                      </span>
                                    )}
                                  </div>
                                  <span
                                    className={`text-[10px] font-mono px-2 py-0.5 rounded font-medium ${
                                      col.codeCount > 0
                                        ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                                        : "bg-muted/60 text-muted-foreground"
                                    }`}
                                  >
                                    {col.codeCount > 0 ? tr(`${col.codeCount} mã`, `${col.codeCount} codes`) : tr("0 mã (trống)", "0 codes (empty)")}
                                  </span>
                                </div>

                                <p className="text-[11px] font-mono text-muted-foreground mt-1 truncate">
                                  {col.sampleCodes.length > 0
                                    ? col.sampleCodes.join(", ") + (col.codeCount > col.sampleCodes.length ? "..." : "")
                                    : tr("(Ô trên dòng này chưa có mã ảnh)", "(No photo codes in this cell)")}
                                </p>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}

                  {/* Filter Status Update Checkbox */}
                  {statusMapping && statusMapping.permission === "READ_WRITE" && extractionResult.matchedRow && (
                    <div
                      onClick={() => setUpdateFilterStatus(!updateFilterStatus)}
                      className="p-2.5 bg-muted/30 border border-border/60 rounded-lg flex items-center justify-between cursor-pointer hover:bg-muted/40 transition-colors"
                    >
                      <div className="flex items-center gap-2.5">
                        <button type="button" className="text-primary focus:outline-none">
                          {updateFilterStatus ? (
                            <CheckSquare size={15} className="text-emerald-500" />
                          ) : (
                            <Square size={15} className="text-muted-foreground" />
                          )}
                        </button>
                        <span className="text-xs font-medium text-foreground">
                          {tr("Tự động đổi trạng thái thành", "Auto-update status to")} <span className="font-semibold text-emerald-600 dark:text-emerald-400">"{configuredStatusValue}"</span> {tr("vào Cột", "in Col")} {statusMapping.columnLetter} ({statusMapping.columnHeader}) {tr("trên Tab", "on Tab")} "{statusTabTitle}" {tr("ngay khi lọc file xong", "once filtering finishes")}
                        </span>
                      </div>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 font-medium">
                        {tr("Tự động đổi khi lọc xong", "Auto-update on complete")}
                      </span>
                    </div>
                  )}

                  {/* Formatted Preview Box */}
                  {formattedCodePreview && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-semibold text-foreground">{tr("Xem trước mã lọc sẽ đẩy vào:", "Preview of extracted codes:")}</span>
                        <div className="flex items-center gap-3">
                          <label className="flex items-center gap-1 cursor-pointer text-muted-foreground hover:text-foreground">
                            <input
                              type="radio"
                              name="insertMode"
                              checked={insertMode === "replace"}
                              onChange={() => setInsertMode("replace")}
                              className="text-primary"
                            />
                            {tr("Ghi đè ô mã", "Replace codes")}
                          </label>
                          <label className="flex items-center gap-1 cursor-pointer text-muted-foreground hover:text-foreground">
                            <input
                              type="radio"
                              name="insertMode"
                              checked={insertMode === "append"}
                              onChange={() => setInsertMode("append")}
                              className="text-primary"
                            />
                            {tr("Nối tiếp", "Append")}
                          </label>
                        </div>
                      </div>

                      <div className="p-2.5 bg-muted/20 border border-border/50 rounded-lg font-mono text-[11px] text-foreground max-h-24 overflow-y-auto leading-relaxed whitespace-pre">
                        {formattedCodePreview}
                      </div>
                    </div>
                  )}
                </div>
              ) : null}
            </>
          )}
        </div>
      )}

          {/* ========================================================================= */}
          {/* TAB 2: CẤU HÌNH SHEET & CỘT                                              */}
          {/* ========================================================================= */}
          {modalTab === "config" && (
            <div className="space-y-4">
              {!profile?.spreadsheetId && (
                <div className="p-3 bg-amber-500/10 border border-amber-500/25 rounded-lg text-amber-600 dark:text-amber-400 text-xs flex items-center gap-2">
                  <AlertCircle size={15} className="shrink-0" />
                  <span>{tr('Vui lòng dán link Google Sheet vào ô phía trên và nhấn "Liên kết Sheet" trước khi cấu hình cột.', 'Paste your Google Sheet link above and click "Link Sheet" before configuring columns.')}</span>
                </div>
              )}

              {/* Tab Selector & Survey Banner */}
              <div className="p-3 bg-muted/30 border border-border/50 rounded-lg space-y-2.5">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-semibold text-foreground flex items-center gap-1.5">
                    <FileSpreadsheet size={13} className="text-primary" />
                    {tr("Chọn Tab để cấu hình vai trò cột:", "Select Tab to configure column roles:")}
                  </label>
                  <button
                    type="button"
                    onClick={handleScanTabStructure}
                    disabled={isScanningTabColumns}
                    className="text-[11px] text-primary hover:underline flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw size={11} className={isScanningTabColumns ? "animate-spin" : ""} />
                    {isScanningTabColumns ? tr("Đang quét...", "Scanning...") : tr("Quét cấu trúc Tab thực tế", "Scan Live Tab Structure")}
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <select
                    value={configTabTitle}
                    onChange={(e) => {
                      setConfigTabTitle(e.target.value);
                      loadTabConfigIntoForm(e.target.value);
                    }}
                    className="flex-1 bg-background border border-border/60 rounded px-3 py-1.5 text-xs text-foreground font-medium focus:outline-none focus:border-primary"
                  >
                    {availableTabs.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Column Role Mappings */}
              <div className="space-y-3">
                <h3 className="text-xs font-semibold text-foreground uppercase tracking-wider text-[10px] text-muted-foreground">
                  {tr(`Phân công vai trò cột cho Tab "${configTabTitle}"`, `Column role assignment for Tab "${configTabTitle}"`)}
                </h3>

                {/* 1. Job Folder Name */}
                <div className="p-3 bg-background border border-border/60 rounded-lg space-y-1.5">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="font-semibold text-xs text-foreground">
                        {tr("1. Cột Tên file / Thư mục (Dò tìm dòng)", "1. File / Folder Name Column (Row Lookup)")}
                      </div>
                      <div className="text-[10px] text-muted-foreground">
                        {tr("Cột chứa tên thư mục ảnh khách hàng để đối chiếu tìm dòng (mặc định: Cột H)", "Column containing customer photo folder name for row lookup (default: Col H)")}
                      </div>
                    </div>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-muted/60 text-muted-foreground border border-border/50">
                      {tr("Chỉ đọc (READ_ONLY)", "Read-only (READ_ONLY)")}
                    </span>
                  </div>

                  <select
                    value={configJobFolderCol}
                    onChange={(e) => setConfigJobFolderCol(e.target.value)}
                    className="w-full bg-muted/20 border border-border/60 rounded px-2.5 py-1.5 text-xs text-foreground font-medium"
                  >
                    {displayColumnsList.map((c) => (
                      <option key={c.letter} value={c.letter}>
                        {tr("Cột", "Col")} {c.letter} — {c.header}
                      </option>
                    ))}
                  </select>
                </div>

                {/* 2. Code Column 1 */}
                <div className="p-3 bg-background border border-border/60 rounded-lg space-y-1.5">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="font-semibold text-xs text-foreground">
                        {tr("2. Cột Mã ảnh chọn (1) — Chính", "2. Selected Photo Codes (1) — Primary")}
                      </div>
                      <div className="text-[10px] text-muted-foreground">
                        {tr("Cột chứa danh sách mã ảnh khách chọn chính (mặc định: Cột I)", "Column containing primary selected photo codes (default: Col I)")}
                      </div>
                    </div>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30">
                      {tr("Đọc / Sao chép", "Read / Copy")}
                    </span>
                  </div>

                  <select
                    value={configCodeCol1}
                    onChange={(e) => setConfigCodeCol1(e.target.value)}
                    className="w-full bg-muted/20 border border-border/60 rounded px-2.5 py-1.5 text-xs text-foreground font-medium"
                  >
                    {displayColumnsList.map((c) => (
                      <option key={c.letter} value={c.letter}>
                        {tr("Cột", "Col")} {c.letter} — {c.header}
                      </option>
                    ))}
                  </select>
                </div>

                {/* 3. Code Column 2 */}
                <div className="p-3 bg-background border border-border/60 rounded-lg space-y-2">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="font-semibold text-xs text-foreground">
                        {tr("3. Cột Mã ảnh chọn (2) — Phụ", "3. Selected Photo Codes (2) — Secondary")}
                      </div>
                      <div className="text-[10px] text-muted-foreground">
                        {tr("Cột chứa danh sách mã ảnh khách chọn phụ (ảnh phóng, ảnh cổng... mặc định: Cột J)", "Column containing secondary photo codes (prints, large formats... default: Col J)")}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <select
                        value={configCodeCol2Permission}
                        onChange={(e) => {
                          const val = e.target.value as FieldPermission;
                          setConfigCodeCol2Permission(val);
                          if (val === "READ_ONLY" && configCodeCol2 === "NONE") {
                            setConfigCodeCol2("J");
                          }
                        }}
                        className="bg-muted/40 border border-border/60 rounded px-2 py-0.5 text-[11px] font-medium text-foreground cursor-pointer focus:outline-none focus:border-primary"
                      >
                        <option value="READ_ONLY">{tr("Đọc / Sao chép (READ_ONLY)", "Read / Copy (READ_ONLY)")}</option>
                        <option value="IGNORE">{tr("Không dùng / Bỏ qua (IGNORE)", "Disabled / Ignore (IGNORE)")}</option>
                      </select>

                      <span
                        className={`text-[10px] px-1.5 py-0.5 rounded border font-medium ${
                          configCodeCol2Permission === "READ_ONLY" && configCodeCol2 !== "NONE"
                            ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30"
                            : "bg-muted/60 text-muted-foreground border-border/50"
                        }`}
                      >
                        {configCodeCol2Permission === "READ_ONLY" && configCodeCol2 !== "NONE"
                          ? tr("Đọc / Sao chép", "Read / Copy")
                          : tr("Bỏ qua", "Ignore")}
                      </span>
                    </div>
                  </div>

                  <select
                    value={configCodeCol2}
                    onChange={(e) => {
                      const val = e.target.value;
                      setConfigCodeCol2(val);
                      if (val === "NONE") {
                        setConfigCodeCol2Permission("IGNORE");
                      } else {
                        setConfigCodeCol2Permission("READ_ONLY");
                      }
                    }}
                    className="w-full bg-muted/20 border border-border/60 rounded px-2.5 py-1.5 text-xs text-foreground font-medium"
                  >
                    <option value="NONE">{tr("[ Không sử dụng / Bỏ qua ]", "[ Unused / Ignore ]")}</option>
                    {displayColumnsList.map((c) => (
                      <option key={c.letter} value={c.letter}>
                        {tr("Cột", "Col")} {c.letter} — {c.header}
                      </option>
                    ))}
                  </select>
                </div>

                {/* 4. Status Column */}
                <div className="p-3 bg-background border border-border/60 rounded-lg space-y-2.5">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="font-semibold text-xs text-foreground">
                        {tr("4. Cột Trạng thái lọc ảnh", "4. Pick Status Column")}
                      </div>
                      <div className="text-[10px] text-muted-foreground">
                        {tr("Cột ghi nhận trạng thái sau khi lấy mã (mặc định: Cột G Trạng Thái 1)", "Column updated after completion (default: Col G Status 1)")}
                      </div>
                    </div>

                    <select
                      value={configStatusPermission}
                      onChange={(e) => setConfigStatusPermission(e.target.value as FieldPermission)}
                      className="bg-muted/40 border border-border/60 rounded px-2 py-0.5 text-[11px] font-medium"
                    >
                      <option value="READ_WRITE">{tr("Đọc & Ghi (READ_WRITE)", "Read & Write (READ_WRITE)")}</option>
                      <option value="READ_ONLY">{tr("Chỉ đọc (READ_ONLY)", "Read-only (READ_ONLY)")}</option>
                    </select>
                  </div>

                  <select
                    value={configStatusCol}
                    onChange={(e) => setConfigStatusCol(e.target.value)}
                    className="w-full bg-muted/20 border border-border/60 rounded px-2.5 py-1.5 text-xs text-foreground font-medium"
                  >
                    <option value="NONE">{tr("[ Không sử dụng ]", "[ Unused ]")}</option>
                    {displayColumnsList.map((c) => (
                      <option key={c.letter} value={c.letter}>
                        {tr("Cột", "Col")} {c.letter} — {c.header}
                      </option>
                    ))}
                  </select>

                  {configStatusPermission === "READ_WRITE" && configStatusCol !== "NONE" && (
                    <div className="grid grid-cols-2 gap-2 pt-1 border-t border-border/40">
                      <div>
                        <label className="text-[10px] text-muted-foreground block mb-1">
                          {tr("Nội dung ghi trạng thái:", "Status value to write:")}
                        </label>
                        <input
                          type="text"
                          value={configStatusValue}
                          onChange={(e) => setConfigStatusValue(e.target.value)}
                          placeholder={tr("Ví dụ: ", "e.g., ") + "Đã lọc"}
                          className="w-full bg-background border border-border/60 rounded px-2 py-1 text-xs text-foreground"
                        />
                      </div>

                      <div>
                        <label className="text-[10px] text-muted-foreground block mb-1">
                          {tr("Chính sách ghi ô:", "Cell write policy:")}
                        </label>
                        <select
                          value={configStatusWritePolicy}
                          onChange={(e) => setConfigStatusWritePolicy(e.target.value as WritePolicy)}
                          className="w-full bg-background border border-border/60 rounded px-2 py-1 text-xs text-foreground"
                        >
                          <option value="SET_IF_EMPTY">{tr("Chỉ ghi nếu ô trống", "Write only if empty")}</option>
                          <option value="ALWAYS_REPLACE">{tr("Ghi đè luôn", "Always overwrite")}</option>
                          <option value="ASK_BEFORE_OVERWRITE">{tr("Hỏi trước khi ghi", "Ask before overwrite")}</option>
                        </select>
                      </div>
                    </div>
                  )}
                </div>

                {/* 5. Row Scope */}
                <div className="grid grid-cols-2 gap-3 p-3 bg-muted/20 border border-border/50 rounded-lg">
                  <div>
                    <label className="text-[10px] text-muted-foreground block mb-1">
                      {tr("Dòng tiêu đề (Header row):", "Header row:")}
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      value={configHeaderRow}
                      onChange={(e) => setConfigHeaderRow(parseInt(e.target.value) || 4)}
                      className="w-full bg-background border border-border/60 rounded px-2.5 py-1 text-xs text-foreground"
                    />
                  </div>

                  <div>
                    <label className="text-[10px] text-muted-foreground block mb-1">
                      {tr("Bắt đầu từ dòng dữ liệu:", "Data starts at row:")}
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={configStartRow}
                      onChange={(e) => setConfigStartRow(parseInt(e.target.value) || 5)}
                      className="w-full bg-background border border-border/60 rounded px-2.5 py-1 text-xs text-foreground"
                    />
                  </div>
                </div>
              </div>

              {/* Save Success Banner */}
              {configSavedSuccess && (
                <div className="p-3 bg-emerald-500/15 border border-emerald-500/40 text-emerald-600 dark:text-emerald-400 rounded-lg flex items-center gap-2 text-xs font-semibold animate-fade-in">
                  <CheckCircle2 size={16} className="text-emerald-500 shrink-0" />
                  <span>{tr(`Đã lưu cấu hình cột cho Tab "${configTabTitle}" thành công! Áp dụng ngay lập tức cho các lần truy xuất.`, `Saved column configuration for Tab "${configTabTitle}"! Applied immediately to lookups.`)}</span>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="shrink-0 px-5 py-3 border-t border-border/60 bg-muted/20 flex items-center justify-between">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-lg border border-border/60 text-muted-foreground hover:text-foreground hover:bg-muted/40 transition-colors cursor-pointer text-xs"
          >
            {tr("Đóng", "Close")}
          </button>

          {modalTab === "extract" ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setModalTab("config")}
                className="px-3 py-1.5 rounded-lg border border-border/60 hover:bg-muted/40 text-xs text-muted-foreground hover:text-foreground transition-colors cursor-pointer flex items-center gap-1.5"
              >
                <Settings2 size={13} />
                <span>{tr("Cấu hình cột Tab", "Tab Column Config")}</span>
              </button>

              <button
                type="button"
                onClick={handleApplyCodes}
                disabled={!formattedCodePreview || totalCodesCount === 0 || isUpdatingStatus}
                className={`px-4 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-2 transition-all cursor-pointer shadow-sm ${
                  formattedCodePreview && totalCodesCount > 0 && !isUpdatingStatus
                    ? "bg-emerald-600 hover:bg-emerald-500 text-white shadow-emerald-600/20 active:scale-98"
                    : "bg-muted text-muted-foreground opacity-50 cursor-not-allowed"
                }`}
              >
                {isUpdatingStatus ? (
                  <RefreshCw size={13} className="animate-spin" />
                ) : (
                  <Check size={14} />
                )}
                <span>{tr(`Sao chép & Đẩy vào ô mã lọc (${totalCodesCount} mã)`, `Copy & Apply to Code Box (${totalCodesCount} codes)`)}</span>
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setModalTab("extract")}
                className="px-3 py-1.5 rounded-lg border border-border/60 hover:bg-muted/40 text-xs text-muted-foreground hover:text-foreground transition-colors cursor-pointer flex items-center gap-1.5"
              >
                <span>{tr("Quay lại truy xuất", "Back to Extraction")}</span>
                <ArrowRight size={13} />
              </button>

              <button
                type="button"
                onClick={handleSaveTabConfig}
                className="px-4 py-1.5 rounded-lg text-xs font-semibold bg-primary text-primary-foreground hover:bg-primary/90 flex items-center gap-2 transition-all cursor-pointer shadow-sm active:scale-98"
              >
                <Save size={14} />
                <span>{tr(`Lưu cấu hình Tab "${configTabTitle}"`, `Save Config for "${configTabTitle}"`)}</span>
              </button>
            </div>
          )}
        </div>
      </div>

    </div>
  );
}
