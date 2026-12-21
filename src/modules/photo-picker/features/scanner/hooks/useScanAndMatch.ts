import { useCallback } from "react";
import { useAppStore } from "@/core/stores/useAppStore";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type {
  CustomerCode,
  ScanResult,
  MatchResult,
  ProgressEvent,
  PhotoFile,
  ScanOptions,
  OutputMode,
} from "@/core/types";
import { trText } from "../../../../../core/lib/i18n.ts";

export function buildScanSignature(paths: string[], options: unknown): string {
  return JSON.stringify({ paths, options });
}

export interface ScanRequestState {
  readonly selectedInputFolders: string[];
  readonly inputFolders: string[];
  readonly scanOptions: ScanOptions;
  readonly outputMode: OutputMode;
  readonly outputFolder: string;
}

/**
 * Builds the folders + options sent to `scan_folders` and the matching cache signature.
 * The output folder is excluded from the scan so photos already copied out (when the output
 * folder sits inside a customer folder and "scan subfolders" is on) are not walked and matched again.
 */
export function buildScanRequest(state: ScanRequestState) {
  const folders =
    state.selectedInputFolders.length > 0 ? state.selectedInputFolders : state.inputFolders;
  const outputFolder = state.outputMode === "Folder" ? state.outputFolder.trim() : "";
  const options = {
    ...state.scanOptions,
    exclude_paths: outputFolder ? [outputFolder] : [],
  };
  return { folders, options, signature: buildScanSignature(folders, options) };
}

/**
 * Recent scans by signature (folders + options). Going back to a customer scanned a moment ago (common in
 * the queue modes: fix a code, re-check a queued customer) re-matches instantly instead of walking the
 * folder again. Stale entries are harmless: a scan with missing codes refreshes from disk below.
 */
const SCAN_CACHE_LIMIT = 40;
const scanCache = new Map<string, PhotoFile[]>();

export function rememberScan(signature: string, files: PhotoFile[]): void {
  scanCache.delete(signature);
  scanCache.set(signature, files);
  while (scanCache.size > SCAN_CACHE_LIMIT) {
    const oldest = scanCache.keys().next().value;
    if (oldest === undefined) break;
    scanCache.delete(oldest);
  }
}

export function recallScan(signature: string): PhotoFile[] | null {
  const files = scanCache.get(signature);
  if (!files) return null;
  scanCache.delete(signature);
  scanCache.set(signature, files);
  return files;
}

export function useScanAndMatch() {
  const setScannedFiles = useAppStore((s) => s.setScannedFiles);
  const setLastScanSignature = useAppStore((s) => s.setLastScanSignature);
  const setMatchResult = useAppStore((s) => s.setMatchResult);
  const setCopyResult = useAppStore((s) => s.setCopyResult);
  const setParsedCodes = useAppStore((s) => s.setParsedCodes);
  const setPhase = useAppStore((s) => s.setPhase);
  const setProgress = useAppStore((s) => s.setProgress);

  const handleScanAndMatch = useCallback(async () => {
    const { folders: effectiveFolders } = buildScanRequest(useAppStore.getState());

    if (effectiveFolders.length === 0) {
      alert(trText("Vui lòng chọn ít nhất 1 thư mục đầu vào!", "Please select at least 1 input folder!"));
      return;
    }

    let unlistenScan: (() => void) | null = null;
    let unlistenMatch: (() => void) | null = null;

    try {
      setCopyResult(null);

      // Lọc hàng loạt: re-scanning a queued customer means its codes are being changed, so it leaves the
      // ready list (green dot off) until "Đưa vào hàng đợi" is pressed again.
      {
        const st = useAppStore.getState();
        if (st.pickerMode === "bulk" && effectiveFolders.length === 1 && st.bulkReadyItems[effectiveFolders[0]]) {
          st.removeBulkItem(effectiveFolders[0]);
        }
      }

      // 1. Always parse the live rawCodeInput immediately so editing a code and clicking "Quét file"
      // never suffers from debounce lag or stale closure state.
      const initState = useAppStore.getState();
      const currentRawInput = initState.rawCodeInput;
      const allowedExtensions = initState.inheritExtensionEnabled
        ? initState.inheritedExtensions
        : null;
      let activeCodes: CustomerCode[] = [];
      if (currentRawInput.trim()) {
        activeCodes = await invoke<CustomerCode[]>("parse_customer_codes", {
          input: currentRawInput,
          allowedExtensions,
        });
        setParsedCodes(activeCodes);
      } else {
        setParsedCodes([]);
      }

      const currentState = useAppStore.getState();
      const { options: scanOptions, signature: currentSignature } = buildScanRequest(currentState);
      const matchMode = currentState.matchMode;
      const regexPattern = currentState.regexPattern;

      let filesToMatch: PhotoFile[] = currentState.scannedFiles;
      let canReuseCachedScan =
        currentState.lastScanSignature === currentSignature && filesToMatch.length > 0;
      if (!canReuseCachedScan) {
        const recalled = recallScan(currentSignature);
        if (recalled && recalled.length > 0) {
          filesToMatch = recalled;
          setScannedFiles(recalled);
          setLastScanSignature(currentSignature);
          canReuseCachedScan = true;
        }
      }

      // 2. If this folder + scanOptions was not scanned yet, scan it now.
      // If it was already scanned (e.g. user edited a code in the box and clicked "Quét file"),
      // reuse the in-memory scannedFiles for instant (<1ms) matching!
      if (!canReuseCachedScan) {
        setMatchResult(null);
        setScannedFiles([]);
        setPhase("scanning");
        setProgress(null);

        unlistenScan = await listen<ProgressEvent>("scan-progress", (event) => {
          setProgress(event.payload);
        });

        const scanResult = await invoke<ScanResult>("scan_folders", {
          paths: effectiveFolders,
          options: scanOptions,
        });

        unlistenScan();
        unlistenScan = null;

        filesToMatch = [...scanResult.files];
        setScannedFiles(filesToMatch);
        setLastScanSignature(currentSignature);
        rememberScan(currentSignature, filesToMatch);
      }

      // Re-check live rawCodeInput in case the user edited codes while the folder was scanning
      const latestState = useAppStore.getState();
      const latestRawInput = latestState.rawCodeInput;
      if (latestRawInput !== currentRawInput) {
        if (latestRawInput.trim()) {
          activeCodes = await invoke<CustomerCode[]>("parse_customer_codes", {
            input: latestRawInput,
            allowedExtensions: latestState.inheritExtensionEnabled
              ? latestState.inheritedExtensions
              : null,
          });
          setParsedCodes(activeCodes);
        } else {
          activeCodes = [];
          setParsedCodes([]);
        }
      }

      if (activeCodes.length > 0) {
        setPhase("matching");

        unlistenMatch = await listen<ProgressEvent>("match-progress", (event) => {
          setProgress(event.payload);
        });

        const matchState = useAppStore.getState();
        const activeAllowedExtensions = matchState.inheritExtensionEnabled
          ? matchState.inheritedExtensions
          : null;

        let result = await invoke<MatchResult>("match_photos", {
          codes: activeCodes,
          files: filesToMatch,
          mode: matchMode,
          regexPattern: matchMode === "Regex" ? regexPattern : null,
          folderCount: effectiveFolders.length,
          allowedExtensions: activeAllowedExtensions,
        });

        unlistenMatch();
        unlistenMatch = null;

        // If we reused a cached scan and some codes are still missing, do a fast directory refresh
        // in case new files were added to the folder on disk since the first scan.
        if (canReuseCachedScan && result.missing_count > 0) {
          setPhase("scanning");
          setProgress(null);
          unlistenScan = await listen<ProgressEvent>("scan-progress", (event) => {
            setProgress(event.payload);
          });
          const refreshedScan = await invoke<ScanResult>("scan_folders", {
            paths: effectiveFolders,
            options: scanOptions,
          });
          unlistenScan();
          unlistenScan = null;
          setPhase("matching");
          if (refreshedScan.files.length !== filesToMatch.length) {
            filesToMatch = [...refreshedScan.files];
            setScannedFiles(filesToMatch);
            setLastScanSignature(currentSignature);
            rememberScan(currentSignature, filesToMatch);
            result = await invoke<MatchResult>("match_photos", {
              codes: activeCodes,
              files: filesToMatch,
              mode: matchMode,
              regexPattern: matchMode === "Regex" ? regexPattern : null,
              folderCount: effectiveFolders.length,
              allowedExtensions: activeAllowedExtensions,
            });
          }
        }

        setMatchResult(result);
        setPhase("matched");
      } else {
        setMatchResult(null);
        setPhase("scanned");
      }
      setProgress(null);
    } catch (error) {
      console.error("Scan/Match error:", error);
      alert(trText("Lỗi trong quá trình quét/lọc: ", "Error during scan/match: ") + (typeof error === "string" ? error : JSON.stringify(error)));
      setPhase("idle");
      setProgress(null);
    } finally {
      if (unlistenScan) unlistenScan();
      if (unlistenMatch) unlistenMatch();
    }
  }, [
    setScannedFiles,
    setLastScanSignature,
    setMatchResult,
    setCopyResult,
    setParsedCodes,
    setPhase,
    setProgress,
  ]);

  const handleCancelScan = useCallback(async () => {
    try {
      await invoke("cancel_scan");
      setPhase("idle");
      setProgress(null);
    } catch (error) {
      console.error("Cancel scan error:", error);
    }
  }, [setPhase, setProgress]);

  return { handleScanAndMatch, handleCancelScan };
}
