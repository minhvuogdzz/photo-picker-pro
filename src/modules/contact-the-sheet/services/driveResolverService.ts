import { invoke } from "@tauri-apps/api/core";
import { googleCredentialManager } from "./googleCredentialBridge.ts";
import { useContactSheetStore } from "../stores/useContactSheetStore.ts";
import { trText } from "../../../core/lib/i18n.ts";

export interface DriveFolderItem {
  id: string;
  name: string;
  mimeType?: string;
  trashed?: boolean;
  webViewLink?: string;
  parents?: string[];
  modifiedTime?: string;
  owners?: Array<{
    displayName?: string;
    emailAddress?: string;
    me?: boolean;
  }>;
  ownedByMe?: boolean;
}

export interface DriveResolutionResult {
  driveItemId: string;
  driveWebLink: string;
  relativePath: string;
  isAccessible: boolean;
  warnings?: string[];
  resolvedPath?: string;
  isOwnerMatched?: boolean;
}

export interface DriveResolutionOptions {
  finalFolderName?: string;
  jobFolderName?: string;
  customerName?: string;
  requireOwnerMatch?: boolean;
  currentUserEmail?: string;
  driveItemIdHint?: string;
}

export interface ParsedLocalDrivePath {
  type: "SHORTCUT_TARGET" | "MY_DRIVE" | "SHARED_DRIVE" | "OTHER";
  baseFolderId?: string;
  sharedDriveName?: string;
  relativeSubPath: string[];
}

/**
 * Normalizes and compares folder names.
 * Supports Unicode NFC/NFD decomposition, trims leading/trailing spaces,
 * collapses redundant whitespace, and performs case-insensitive comparison.
 */
export function areFolderNamesEqual(a: string, b: string): boolean {
  if (!a || !b) return false;
  const normA = a.normalize("NFC").trim().toLowerCase();
  const normB = b.normalize("NFC").trim().toLowerCase();
  if (normA === normB) return true;

  const collapseA = normA.replace(/\s+/g, " ");
  const collapseB = normB.replace(/\s+/g, " ");
  if (collapseA === collapseB) return true;

  const nfdA = a.normalize("NFD").trim().toLowerCase();
  const nfdB = b.normalize("NFD").trim().toLowerCase();
  if (nfdA === nfdB) return true;

  return false;
}

/**
 * Checks whether a folder name represents an original / raw photo folder.
 * Raw photo folders must NEVER be resolved as finished delivery folders.
 */
export function isRawFolder(name: string): boolean {
  if (!name) return false;
  const n = name.normalize("NFC").toLowerCase();
  return (
    n.includes("ảnh gốc") ||
    n.includes("anh goc") ||
    n.includes("file gốc") ||
    n.includes("file goc") ||
    n.includes("chưa sửa") ||
    n.includes("chua sua") ||
    n.includes("chưa làm") ||
    n.includes("chua lam") ||
    /\b(raw|cr2|cr3|nef|arw|dng)\b/i.test(n)
  );
}

/**
 * Checks whether a folder name represents finished delivery photos.
 */
export function isDeliveryFolder(name: string): boolean {
  if (!name) return false;
  const n = name.normalize("NFC").toLowerCase();
  return (
    n.includes("hoàn thiện") ||
    n.includes("hoan thien") ||
    n.includes("thành phẩm") ||
    n.includes("thanh pham") ||
    n.includes("trả ảnh") ||
    n.includes("tra anh") ||
    n.includes("đã sửa") ||
    n.includes("da sua") ||
    n.includes("final") ||
    n.includes("xong") ||
    n.includes("export") ||
    /\b(jpg|jpeg)\b/i.test(n)
  );
}

/**
 * Parses local Google Drive desktop path into cloud mount metadata.
 */
export function parseLocalDrivePath(localPath: string): ParsedLocalDrivePath {
  if (!localPath) {
    return { type: "OTHER", relativeSubPath: [] };
  }

  const normalized = localPath.replace(/\\/g, "/");

  // 1. Detect macOS Google Drive Shortcut mount: .shortcut-targets-by-id/<folderId>/<subpath>
  const shortcutMatch = normalized.match(/\.shortcut-targets-by-id\/([a-zA-Z0-9_-]+)(?:\/(.*))?/i);
  if (shortcutMatch) {
    const baseFolderId = shortcutMatch[1];
    const subPathStr = shortcutMatch[2] || "";
    const segments = subPathStr.split("/").map((s) => s.trim()).filter(Boolean);
    return {
      type: "SHORTCUT_TARGET",
      baseFolderId,
      relativeSubPath: segments,
    };
  }

  // 2. Detect My Drive mount: .../My Drive/<subpath>
  const myDriveMatch = normalized.match(/(?:^|\/)My Drive(?:\/(.*))?/i);
  if (myDriveMatch) {
    const subPathStr = myDriveMatch[1] || "";
    const segments = subPathStr.split("/").map((s) => s.trim()).filter(Boolean);
    return {
      type: "MY_DRIVE",
      baseFolderId: "root",
      relativeSubPath: segments,
    };
  }

  // 3. Detect Shared drives mount: .../Shared drives/<driveName>/<subpath>
  const sharedDriveMatch = normalized.match(/(?:^|\/)Shared drives\/([^/]+)(?:\/(.*))?/i);
  if (sharedDriveMatch) {
    const sharedDriveName = sharedDriveMatch[1].trim();
    const subPathStr = sharedDriveMatch[2] || "";
    const segments = subPathStr.split("/").map((s) => s.trim()).filter(Boolean);
    return {
      type: "SHARED_DRIVE",
      sharedDriveName,
      relativeSubPath: segments,
    };
  }

  return {
    type: "OTHER",
    relativeSubPath: normalized.split("/").map((s) => s.trim()).filter(Boolean),
  };
}

export class DriveResolverService {
  private parentNameCache = new Map<string, string>();
  private folderMetadataCache = new Map<string, DriveFolderItem>();
  private childFoldersCache = new Map<string, DriveFolderItem[]>();
  private localRootToDriveIdCache = new Map<string, string>();
  private leafFolderCache = new Map<string, boolean>();
  // Tracks empty arrays returned due to transient API/network errors so caches are never poisoned
  private failedQueryResults = new WeakSet<DriveFolderItem[]>();
  // In-flight requests, so concurrent jobs share one Drive call instead of repeating it
  private inflight = new Map<string, Promise<any>>();

  private dedupe<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const existing = this.inflight.get(key);
    if (existing) return existing as Promise<T>;
    const p = fn().finally(() => this.inflight.delete(key));
    this.inflight.set(key, p);
    return p;
  }

  private isRetryableDriveStatus(status: number, bodyText: string): boolean {
    if (status === 429 || status === 500 || status === 502 || status === 503 || status === 504) {
      return true;
    }
    if (status === 403) {
      const lower = bodyText.toLowerCase();
      return (
        lower.includes("ratelimitexceeded") ||
        lower.includes("userratelimitexceeded") ||
        lower.includes("sharingratelimitexceeded") ||
        lower.includes("backenderror") ||
        lower.includes("quotaexceeded")
      );
    }
    return false;
  }

  private async fetchDriveWithRetry(
    url: string,
    initialToken: string,
    maxRetries: number = 3
  ): Promise<Response | null> {
    let activeToken = initialToken;
    let didRefresh401 = false;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      let res: Response;
      try {
        res = await fetch(url, {
          headers: { Authorization: `Bearer ${activeToken}` },
        });
      } catch (networkErr) {
        if (attempt < maxRetries) {
          const delayMs = 350 * Math.pow(2, attempt) + Math.floor(Math.random() * 120);
          await new Promise((r) => setTimeout(r, delayMs));
          continue;
        }
        console.warn("Network error querying Google Drive API:", networkErr);
        return null;
      }

      if (res.status === 401 && !didRefresh401) {
        didRefresh401 = true;
        try {
          activeToken = await googleCredentialManager.getValidAccessToken(true);
          continue;
        } catch (refreshErr) {
          console.warn("Failed to refresh token on 401 in Google Drive API:", refreshErr);
          return res;
        }
      }

      if (res.ok) {
        return res;
      }

      const errText = await res.clone().text().catch(() => "");
      if (attempt < maxRetries && this.isRetryableDriveStatus(res.status, errText)) {
        const retryAfterHeader = res.headers?.get?.("retry-after");
        const retryAfterSec = retryAfterHeader ? Number(retryAfterHeader) : NaN;
        const delayMs =
          Number.isFinite(retryAfterSec) && retryAfterSec > 0
            ? Math.min(retryAfterSec * 1000, 5000)
            : 350 * Math.pow(2, attempt) + Math.floor(Math.random() * 150);
        console.warn(
          `[DriveResolver] Retryable HTTP ${res.status} (attempt ${attempt + 1}/${maxRetries}), retrying in ${delayMs}ms`
        );
        await new Promise((r) => setTimeout(r, delayMs));
        continue;
      }

      console.warn(`[DriveResolver] Google Drive API HTTP ${res.status}: ${errText.slice(0, 200)}`);
      return res;
    }

    return null;
  }

  private async tryReadLocalDriveItemIdHint(localPath: string): Promise<string | null> {
    if (!localPath) return null;
    if (typeof window === "undefined" || !(window as any).__TAURI_INTERNALS__) {
      return null;
    }
    try {
      const id = await invoke<string | null>("read_drive_item_id_hint", { path: localPath });
      return typeof id === "string" && id.trim().length > 0 ? id.trim() : null;
    } catch {
      return null;
    }
  }

  public clearCache(): void {
    this.leafFolderCache.clear();
    this.inflight.clear();
    this.parentNameCache.clear();
    this.folderMetadataCache.clear();
    this.childFoldersCache.clear();
    this.localRootToDriveIdCache.clear();
  }

  /**
   * Resolves a local or cloud folder to a shareable Google Drive folder link.
   * 
   * Strict Resolution Pipeline:
   * 0. Verifies native Google Drive Desktop item-ID hint (macOS xattr) live against Drive API.
   * 1. Resolves the configured Local Drive Root to its remote Google Drive Folder ID.
   * 2. Walks down the exact relative path hierarchy from root -> job folder -> final delivery folder.
   * 3. Confines all searches strictly within the configured root directory (descendant verification).
   * 4. Disqualifies raw photo folders ("Ảnh gốc", "File gốc", "RAW").
   * 5. Checks folder ownership to prioritize or require folders owned by the logged-in Google account.
   * 6. Formats direct shareable link (https://drive.google.com/drive/folders/{folderId}?usp=sharing).
   * 7. NEVER falls back to search query URLs (https://drive.google.com/drive/search?q=...).
   */
  public async resolveLocalFolderToDriveLink(
    localFolderPath: string,
    localDriveRoot: string = "",
    remoteRootId: string = "root",
    isMock: boolean = false,
    options?: DriveResolutionOptions
  ): Promise<DriveResolutionResult> {
    const rawFolderName = localFolderPath.split(/[/\\]+/).filter(Boolean).pop() || "folder";
    const rawTargetFolderName = options?.finalFolderName || rawFolderName;
    const rawJobFolderName = options?.jobFolderName || "";
    const targetFolderName = rawTargetFolderName.normalize("NFC").trim();
    const jobFolderName = rawJobFolderName.normalize("NFC").trim();
    const customerName = (options?.customerName || "").normalize("NFC").trim();

    // 1. Mock Mode: Deterministic shareable folder link
    if (isMock) {
      const mockId = `mock_folder_${Math.abs(this.simpleHash(localFolderPath)).toString(16)}`;
      return {
        driveItemId: mockId,
        driveWebLink: `https://drive.google.com/drive/folders/${mockId}?usp=sharing`,
        relativePath: targetFolderName,
        isAccessible: true,
      };
    }

    // 2. Obtain Google Access Token
    let token: string | null = null;
    try {
      token = await googleCredentialManager.getValidAccessToken();
    } catch (authErr) {
      console.warn("Could not obtain access token for Drive resolution:", authErr);
      return {
        driveItemId: "",
        driveWebLink: "",
        relativePath: targetFolderName,
        isAccessible: false,
        warnings: [
          trText(
            "Chưa kết nối tài khoản Google Drive hoặc phiên đăng nhập đã hết hạn. Vui lòng bấm 'Kết nối Google' để tự động quét link Drive.",
            "Google Drive account not connected or session expired. Click 'Connect Google' to resolve Drive links."
          ),
        ],
      };
    }

    // 3. Resolve Current Logged-in Google Account Email
    const currentUserEmail =
      options?.currentUserEmail ||
      googleCredentialManager.getAccountEmail() ||
      useContactSheetStore.getState().googleConnection.accountEmail ||
      null;

    const requireOwnerMatch = options?.requireOwnerMatch ?? true;

    // 4. Resolve effective Local Drive Root & Remote Root Folder ID
    const effectiveLocalRoot = (
      localDriveRoot ||
      useContactSheetStore.getState().lastDriveConfig?.localRootPath ||
      ""
    ).trim();

    const effectiveRemoteRootId = (
      remoteRootId ||
      useContactSheetStore.getState().lastDriveConfig?.remoteRootDriveId ||
      "root"
    ).trim();

    let targetRootFolderId = effectiveRemoteRootId;
    if (effectiveLocalRoot) {
      try {
        const resolvedId = await this.resolveDriveFolderIdForLocalRoot(
          token,
          effectiveLocalRoot,
          effectiveRemoteRootId
        );
        if (resolvedId) {
          targetRootFolderId = resolvedId;
        }
      } catch (rootErr) {
        console.warn("Failed resolving root folder ID for local root:", rootErr);
      }
    }

    // 4b. Tier 0: Direct verified lookup via native Google Drive Desktop item-id xattr (macOS)
    // Enforces every invariant live via Drive API: exists, not trashed, folder mimeType,
    // non-raw (and parent non-raw), inside targetRootFolderId, leaf with files, and owner-matched.
    const hintId =
      options?.driveItemIdHint?.trim() ||
      (await this.tryReadLocalDriveItemIdHint(localFolderPath)) ||
      "";
    if (hintId) {
      try {
        const hintFolder = await this.getFolderById(token, hintId, true);
        const isFolderMime =
          !hintFolder?.mimeType ||
          hintFolder.mimeType === "application/vnd.google-apps.folder";
        if (
          hintFolder?.id &&
          hintFolder.trashed !== true &&
          isFolderMime &&
          !isRawFolder(hintFolder.name)
        ) {
          let parentIsRaw = false;
          if (hintFolder.parents && hintFolder.parents.length > 0) {
            const parentName = await this.getFolderNameById(token, hintFolder.parents[0]);
            if (parentName && isRawFolder(parentName)) {
              parentIsRaw = true;
            }
          }

          const insideRoot =
            !targetRootFolderId ||
            targetRootFolderId === "root" ||
            (await this.isDescendantOf(token, hintFolder.id, targetRootFolderId));

          if (
            !parentIsRaw &&
            insideRoot &&
            (await this.isEligibleDeliveryFolder(
              token,
              hintFolder,
              currentUserEmail,
              requireOwnerMatch
            ))
          ) {
            const shareLink = `https://drive.google.com/drive/folders/${hintFolder.id}?usp=sharing`;
            this.tryMakeFolderShareable(token, hintFolder.id).catch(() => {});

            return {
              driveItemId: hintFolder.id,
              driveWebLink: shareLink,
              relativePath: targetFolderName,
              isAccessible: true,
              resolvedPath: localFolderPath,
              isOwnerMatched: this.isFolderOwnedByCurrentUser(hintFolder, currentUserEmail),
            };
          }
        }
      } catch (hintErr) {
        console.warn("[DriveResolver] Direct Drive item-id hint check failed, falling back:", hintErr);
      }
    }

    // 5. Tier 1: Exact Hierarchical Path Walk Down
    // 5a. If localFolderPath is inside effectiveLocalRoot, walk down step-by-step from targetRootFolderId
    // 5b. If no localDriveRoot is configured, parse localFolderPath directly when it is a macOS/Windows Google Drive mount
    const relativeCheck = this.computeRelativeSegments(effectiveLocalRoot, localFolderPath);
    let tier1StartId = "";
    let tier1Segments: string[] = [];

    if (relativeCheck.isInside && relativeCheck.segments.length > 0 && targetRootFolderId) {
      tier1StartId = targetRootFolderId;
      tier1Segments = relativeCheck.segments;
    } else if (!effectiveLocalRoot) {
      const parsedTarget = parseLocalDrivePath(localFolderPath);
      if (parsedTarget.type === "SHORTCUT_TARGET" && parsedTarget.baseFolderId && parsedTarget.relativeSubPath.length > 0) {
        tier1StartId = parsedTarget.baseFolderId;
        tier1Segments = await this.resolveShortcutWalkSegments(
          token,
          parsedTarget.baseFolderId,
          parsedTarget.relativeSubPath
        );
      } else if (parsedTarget.type === "MY_DRIVE" && parsedTarget.relativeSubPath.length > 0) {
        tier1StartId = parsedTarget.baseFolderId || "root";
        tier1Segments = parsedTarget.relativeSubPath;
      }
    }

    if (tier1StartId && tier1Segments.length > 0) {
      try {
        const walkedMatch = await this.walkDownRelativeHierarchy(
          token,
          tier1StartId,
          tier1Segments,
          targetFolderName,
          customerName,
          jobFolderName,
          currentUserEmail,
          requireOwnerMatch
        );

        if (walkedMatch && (await this.confirmOwnership(token, walkedMatch.id, currentUserEmail, requireOwnerMatch))) {
          const shareLink = `https://drive.google.com/drive/folders/${walkedMatch.id}?usp=sharing`;
          this.tryMakeFolderShareable(token, walkedMatch.id).catch(() => {});

          return {
            driveItemId: walkedMatch.id,
            driveWebLink: shareLink,
            relativePath: targetFolderName,
            isAccessible: true,
            resolvedPath: localFolderPath,
            isOwnerMatched: true,
          };
        }
      } catch (walkErr) {
        console.warn("Hierarchy walk error:", walkErr);
      }
    }

    // 6. Tier 2: Scoped Search Under targetRootFolderId
    // Pass raw untrimmed folder names so buildNameQuery includes exact Drive names with trailing/leading whitespace.
    try {
      const driveMatch = await this.searchDriveForDeliveryFolder(
        token,
        rawTargetFolderName,
        rawJobFolderName,
        customerName,
        targetRootFolderId,
        currentUserEmail,
        requireOwnerMatch
      );

      if (driveMatch && (await this.confirmOwnership(token, driveMatch.id, currentUserEmail, requireOwnerMatch))) {
        const shareLink = `https://drive.google.com/drive/folders/${driveMatch.id}?usp=sharing`;
        this.tryMakeFolderShareable(token, driveMatch.id).catch(() => {});

        return {
          driveItemId: driveMatch.id,
          driveWebLink: shareLink,
          relativePath: targetFolderName,
          isAccessible: true,
          resolvedPath: localFolderPath,
          isOwnerMatched: true,
        };
      }
    } catch (searchErr) {
      console.warn("Error searching Drive for delivery folder:", searchErr);
    }

    // 7. Not Found
    const rootName = effectiveLocalRoot ? effectiveLocalRoot.split(/[/\\]+/).filter(Boolean).pop() : "";
    const scopeNotice = rootName ? trText(` trong thư mục cấu hình "${rootName}"`, ` inside configured folder "${rootName}"`) : "";

    return {
      driveItemId: "",
      driveWebLink: "",
      relativePath: targetFolderName,
      isAccessible: false,
      warnings: [
        trText(
          `Không tìm thấy thư mục thành phẩm "${targetFolderName}"${scopeNotice} trên Google Drive. Vui lòng kiểm tra lại đồng bộ Google Drive Desktop hoặc quyền sở hữu tài khoản.`,
          `Finished folder "${targetFolderName}"${scopeNotice} was not found on Google Drive. Verify Google Drive Desktop sync or folder ownership.`
        ),
      ],
    };
  }

  /**
   * Computes the relative path segments if targetFolderPath is located inside localRootPath.
   */
  public computeRelativeSegments(
    localRootPath: string,
    targetFolderPath: string
  ): { isInside: boolean; segments: string[] } {
    if (!localRootPath || !targetFolderPath) {
      return { isInside: false, segments: [] };
    }

    const normRoot = localRootPath.replace(/\\/g, "/").replace(/\/+$/, "");
    const normTarget = targetFolderPath.replace(/\\/g, "/").replace(/\/+$/, "");

    const rootParts = normRoot.split("/").map((p) => p.trim()).filter(Boolean);
    const targetParts = normTarget.split("/").map((p) => p.trim()).filter(Boolean);

    if (rootParts.length === 0 || targetParts.length < rootParts.length) {
      return { isInside: false, segments: [] };
    }

    for (let i = 0; i < rootParts.length; i++) {
      if (!areFolderNamesEqual(rootParts[i], targetParts[i])) {
        return { isInside: false, segments: [] };
      }
    }

    return {
      isInside: true,
      segments: targetParts.slice(rootParts.length),
    };
  }

  /**
   * Resolves the remote Google Drive Folder ID corresponding to a local root folder path.
   */
  public async resolveDriveFolderIdForLocalRoot(
    token: string,
    localRoot: string,
    fallbackRemoteId: string = "root"
  ): Promise<string> {
    const cacheKey = `${localRoot}__${fallbackRemoteId}`;
    if (this.localRootToDriveIdCache.has(cacheKey)) {
      return this.localRootToDriveIdCache.get(cacheKey)!;
    }
    return this.dedupe(`root:${cacheKey}`, () =>
      this.resolveDriveFolderIdForLocalRootUncached(token, localRoot, fallbackRemoteId, cacheKey)
    );
  }

  private async resolveDriveFolderIdForLocalRootUncached(
    token: string,
    localRoot: string,
    fallbackRemoteId: string,
    cacheKey: string
  ): Promise<string> {
    // Fast-path on macOS Google Drive Desktop: read exact Drive folder ID from xattr
    const nativeRootHint = await this.tryReadLocalDriveItemIdHint(localRoot);
    if (nativeRootHint) {
      const folder = await this.getFolderById(token, nativeRootHint);
      if (folder?.id && folder.trashed !== true) {
        this.localRootToDriveIdCache.set(cacheKey, folder.id);
        return folder.id;
      }
    }

    const parsed = parseLocalDrivePath(localRoot);

    let startId = fallbackRemoteId || "root";
    let segments = parsed.relativeSubPath;
    if (parsed.type === "SHORTCUT_TARGET" && parsed.baseFolderId) {
      startId = parsed.baseFolderId;
      segments = await this.resolveShortcutWalkSegments(token, startId, parsed.relativeSubPath);
    }

    if (segments.length === 0) {
      this.localRootToDriveIdCache.set(cacheKey, startId);
      return startId;
    }

    const { folderId: resolvedId, hadFailure } = await this.walkDownPathSegmentsDetailed(
      token,
      startId,
      segments
    );
    if (!hadFailure) {
      this.localRootToDriveIdCache.set(cacheKey, resolvedId);
    }
    return resolvedId;
  }

  /**
   * On macOS Google Drive Desktop, `.shortcut-targets-by-id/<baseFolderId>/<TargetName>/...`
   * repeats the shortcut target folder's own name as `segments[0]`.
   * Detects when `segments[0]` is the base folder itself rather than a child subfolder and skips it,
   * while remaining compatible with structures where `segments[0]` is a real child folder.
   */
  public async resolveShortcutWalkSegments(
    token: string,
    baseFolderId: string,
    segments: string[]
  ): Promise<string[]> {
    if (!baseFolderId || segments.length === 0) {
      return segments;
    }

    const children = await this.getChildFolders(token, baseFolderId);
    if (this.failedQueryResults.has(children)) {
      return segments;
    }

    const firstMatch = children.find((c) => areFolderNamesEqual(c.name, segments[0]));
    const secondDirectMatch =
      segments.length >= 2
        ? children.find((c) => areFolderNamesEqual(c.name, segments[1]))
        : undefined;

    if (!firstMatch) {
      if (secondDirectMatch) {
        return segments.slice(1);
      }
      if (segments.length === 1) {
        const baseFolder = await this.getFolderById(token, baseFolderId);
        if (baseFolder?.name && areFolderNamesEqual(baseFolder.name, segments[0])) {
          return [];
        }
      }
      return segments;
    }

    if (secondDirectMatch) {
      const nestedChildren = await this.getChildFolders(token, firstMatch.id);
      if (
        !this.failedQueryResults.has(nestedChildren) &&
        !nestedChildren.some((c) => areFolderNamesEqual(c.name, segments[1]))
      ) {
        return segments.slice(1);
      }
    }

    return segments;
  }

  /**
   * Walks down path segments one-by-one from startFolderId.
   */
  public async walkDownPathSegments(
    token: string,
    startFolderId: string,
    segments: string[]
  ): Promise<string> {
    const { folderId } = await this.walkDownPathSegmentsDetailed(token, startFolderId, segments);
    return folderId;
  }

  private async walkDownPathSegmentsDetailed(
    token: string,
    startFolderId: string,
    segments: string[]
  ): Promise<{ folderId: string; hadFailure: boolean }> {
    let currId = startFolderId;
    let hadFailure = false;

    for (const seg of segments) {
      if (!seg) continue;
      const children = await this.getChildFolders(token, currId);
      if (this.failedQueryResults.has(children)) {
        hadFailure = true;
        return { folderId: currId, hadFailure };
      }
      const match = children.find((c) => areFolderNamesEqual(c.name, seg));

      if (match) {
        currId = match.id;
      } else {
        // Tolerant match (trimmed or partial)
        const looseMatch = children.find(
          (c) =>
            c.name.trim().toLowerCase().includes(seg.trim().toLowerCase()) ||
            seg.trim().toLowerCase().includes(c.name.trim().toLowerCase())
        );
        if (looseMatch) {
          currId = looseMatch.id;
        } else {
          // If intermediate segment not found, return deepest reached
          return { folderId: currId, hadFailure };
        }
      }
    }

    return { folderId: currId, hadFailure };
  }

  /**
   * Walks down the relative path hierarchy from the resolved root folder ID.
   */
  public async walkDownRelativeHierarchy(
    token: string,
    rootFolderId: string,
    relativeSegments: string[],
    targetFolderName: string,
    customerName?: string,
    jobFolderName?: string,
    currentUserEmail?: string | null,
    requireOwnerMatch?: boolean
  ): Promise<{ id: string; name: string; ownedByMe?: boolean } | null> {
    let currentId = rootFolderId;
    let lastMatchedFolder: DriveFolderItem | null = null;
    let matchedSegmentCount = 0;

    for (let i = 0; i < relativeSegments.length; i++) {
      const seg = relativeSegments[i];
      const children = await this.getChildFolders(token, currentId);

      // Filter out raw folders
      const nonRawChildren = children.filter((c) => !isRawFolder(c.name));

      // Find child matching seg
      const sameNameChildren = nonRawChildren.filter((c) => areFolderNamesEqual(c.name, seg));
      let nextChild: DriveFolderItem | undefined =
        (requireOwnerMatch ?? true)
          ? sameNameChildren.find((c) => this.isFolderOwnedByCurrentUser(c, currentUserEmail)) || sameNameChildren[0]
          : sameNameChildren[0];

      // If first segment represents job folder or customer folder
      if (!nextChild && i === 0) {
        if (customerName) {
          nextChild = nonRawChildren.find(
            (c) =>
              areFolderNamesEqual(c.name, customerName) ||
              c.name.normalize("NFC").toLowerCase().includes(customerName.toLowerCase())
          );
        }
        if (!nextChild && jobFolderName) {
          nextChild = nonRawChildren.find((c) => areFolderNamesEqual(c.name, jobFolderName));
        }
      }

      // If at deepest delivery folder level (e.g. "File hoàn thiện")
      if (!nextChild && i === relativeSegments.length - 1) {
        nextChild = nonRawChildren.find((c) => isDeliveryFolder(c.name));
      }

      if (nextChild) {
        currentId = nextChild.id;
        lastMatchedFolder = nextChild;
        matchedSegmentCount = i + 1;
      } else {
        break;
      }
    }

    if (!lastMatchedFolder || currentId === rootFolderId) {
      return null;
    }

    // Do not pick a sibling customer's folder from an ancestor directory (e.g. month/day folder)
    // if the walk stopped before reaching the customer/job folder or final delivery folder.
    const reachedTargetOrJob =
      matchedSegmentCount >= relativeSegments.length ||
      areFolderNamesEqual(lastMatchedFolder.name, targetFolderName) ||
      (Boolean(jobFolderName) && areFolderNamesEqual(lastMatchedFolder.name, jobFolderName!)) ||
      (matchedSegmentCount === relativeSegments.length - 1 &&
        relativeSegments.length >= 2 &&
        areFolderNamesEqual(lastMatchedFolder.name, relativeSegments[relativeSegments.length - 2]));

    if (!reachedTargetOrJob) {
      return null;
    }

    // Resolve to a leaf folder (no sub-folders, contains files): the matched folder itself
    // or one of its immediate children (exact name / delivery keywords first)
    const candidate = await this.pickLeafDeliveryFolder(
      token,
      lastMatchedFolder,
      targetFolderName,
      currentUserEmail,
      requireOwnerMatch ?? true
    );
    if (!candidate) {
      return null;
    }

    return {
      id: candidate.id,
      name: candidate.name,
      ownedByMe: this.isFolderOwnedByCurrentUser(candidate, currentUserEmail),
    };
  }

  /**
   * Scoped search for delivery folder on Google Drive:
   * 1. Excludes raw folders ("Ảnh gốc", "File gốc", "RAW").
   * 2. Confines candidates to descendants of targetRootFolderId.
   * 3. Prioritizes or enforces folders owned by currentUserEmail.
   */
  public async searchDriveForDeliveryFolder(
    token: string,
    targetFolderName: string,
    jobFolderName?: string,
    customerName?: string,
    targetRootFolderId: string = "root",
    currentUserEmail?: string | null,
    requireOwnerMatch?: boolean
  ): Promise<{ id: string; name: string; webViewLink?: string; ownedByMe?: boolean } | null> {
    const cleanTargetName = targetFolderName.normalize("NFC").trim();
    const cleanJobName = (jobFolderName || "").normalize("NFC").trim();
    const cleanCustomerName = (customerName || "").normalize("NFC").trim();

    // Strategy A: If jobFolderName is provided, locate the job folder on Drive first,
    // then pick its leaf delivery subfolder (or itself if it's already a leaf delivery folder).
    // This handles both renamed subfolders (where jobFolderName === targetFolderName) and legacy subfolders.
    if (cleanJobName) {
      const jobNameCond = this.buildNameQuery(jobFolderName || cleanJobName);
      const jobQuery = `mimeType = 'application/vnd.google-apps.folder' and trashed = false and ${jobNameCond}`;
      let jobCandidates = await this.queryDriveFiles(token, jobQuery, "modifiedTime desc", 20);

      // Fallback for Drive folder names with trailing/extra whitespace, emojis, or punctuation
      if (jobCandidates.length === 0) {
        const fuzzyCond = this.buildContainsQuery(cleanJobName);
        if (fuzzyCond) {
          const fuzzyQuery = `mimeType = 'application/vnd.google-apps.folder' and trashed = false and ${fuzzyCond}`;
          const fuzzyCandidates = await this.queryDriveFiles(token, fuzzyQuery, "modifiedTime desc", 20);
          jobCandidates = fuzzyCandidates.filter((c) => areFolderNamesEqual(c.name, cleanJobName));
        }
      }

      if (jobCandidates.length === 0) {
        const tokenCond = this.buildTokenContainsQuery(cleanJobName);
        if (tokenCond) {
          const tokenQuery = `mimeType = 'application/vnd.google-apps.folder' and trashed = false and ${tokenCond}`;
          const tokenCandidates = await this.queryDriveFiles(token, tokenQuery, "modifiedTime desc", 40);
          jobCandidates = tokenCandidates.filter((c) => areFolderNamesEqual(c.name, cleanJobName));
        }
      }

      // Filter job candidates
      for (const jobFolder of jobCandidates) {
        if (isRawFolder(jobFolder.name)) continue;

        // Verify descendant of targetRootFolderId
        if (targetRootFolderId && targetRootFolderId !== "root") {
          const isDesc = await this.isDescendantOf(token, jobFolder.id, targetRootFolderId);
          if (!isDesc) continue;
        }

        // Pick a leaf folder inside (or equal to) this job folder; otherwise try the next older job folder
        const leaf = await this.pickLeafDeliveryFolder(token, jobFolder, cleanTargetName, currentUserEmail, requireOwnerMatch ?? true);
        if (leaf) {
          return {
            id: leaf.id,
            name: leaf.name,
            webViewLink: leaf.webViewLink,
            ownedByMe: leaf.ownedByMe ?? this.isFolderOwnedByCurrentUser(leaf, currentUserEmail),
          };
        }
      }
    }

    // Strategy B: Search Drive directly by targetFolderName, ordered by modifiedTime desc
    const targetNameCond = this.buildNameQuery(targetFolderName);
    const targetQuery = `mimeType = 'application/vnd.google-apps.folder' and trashed = false and ${targetNameCond}`;
    let rawCandidates = await this.queryDriveFiles(token, targetQuery, "modifiedTime desc", 40);

    if (rawCandidates.length === 0) {
      const fuzzyCond = this.buildContainsQuery(cleanTargetName);
      if (fuzzyCond) {
        const fuzzyQuery = `mimeType = 'application/vnd.google-apps.folder' and trashed = false and ${fuzzyCond}`;
        const fuzzyCandidates = await this.queryDriveFiles(token, fuzzyQuery, "modifiedTime desc", 40);
        rawCandidates = fuzzyCandidates.filter((c) => areFolderNamesEqual(c.name, cleanTargetName));
      }
    }

    if (rawCandidates.length === 0) {
      const tokenCond = this.buildTokenContainsQuery(cleanTargetName);
      if (tokenCond) {
        const tokenQuery = `mimeType = 'application/vnd.google-apps.folder' and trashed = false and ${tokenCond}`;
        const tokenCandidates = await this.queryDriveFiles(token, tokenQuery, "modifiedTime desc", 60);
        rawCandidates = tokenCandidates.filter((c) => areFolderNamesEqual(c.name, cleanTargetName));
      }
    }

    // Filter candidates
    const eligibleCandidates: DriveFolderItem[] = [];

    for (const c of rawCandidates) {
      if (isRawFolder(c.name)) continue;

      // Check candidate's parent name for raw keywords
      if (c.parents && c.parents.length > 0) {
        const parentName = await this.getFolderNameById(token, c.parents[0]);
        if (parentName && isRawFolder(parentName)) continue;
      }

      // Verify descendant of targetRootFolderId if specified
      if (targetRootFolderId && targetRootFolderId !== "root") {
        const isDesc = await this.isDescendantOf(token, c.id, targetRootFolderId);
        if (!isDesc) continue;
      }

      // Only leaf folders (no sub-folders, contains files) owned by the connected account are delivery folders
      if (!(await this.isEligibleDeliveryFolder(token, c, currentUserEmail, requireOwnerMatch ?? true))) continue;

      eligibleCandidates.push(c);
    }

    if (eligibleCandidates.length > 0) {
      // Prioritize by owner if currentUserEmail is provided
      if (currentUserEmail) {
        const ownedByCurrUser = eligibleCandidates.filter((c) =>
          this.isFolderOwnedByCurrentUser(c, currentUserEmail)
        );

        if (ownedByCurrUser.length > 0) {
          // If multiple candidates owned by user exist, check parent matching jobFolderName or customerName
          const parentMatch = await this.findMatchingParentCandidate(
            token,
            ownedByCurrUser,
            cleanJobName,
            cleanCustomerName
          );
          if (parentMatch) return parentMatch;

          return {
            id: ownedByCurrUser[0].id,
            name: ownedByCurrUser[0].name,
            webViewLink: ownedByCurrUser[0].webViewLink,
            ownedByMe: true,
          };
        }

        // If requireOwnerMatch is strictly true and none owned by user, reject
        if (requireOwnerMatch && targetRootFolderId === "root") {
          return null;
        }
      }

      // Check parent folders matching jobFolderName or customerName
      const parentMatch = await this.findMatchingParentCandidate(
        token,
        eligibleCandidates,
        cleanJobName,
        cleanCustomerName
      );
      if (parentMatch) return parentMatch;

      return {
        id: eligibleCandidates[0].id,
        name: eligibleCandidates[0].name,
        webViewLink: eligibleCandidates[0].webViewLink,
        ownedByMe: eligibleCandidates[0].ownedByMe ?? false,
      };
    }

    // Strategy C: Search by customerName if available
    if (cleanCustomerName) {
      const custNameCond = this.buildNameQuery(cleanCustomerName);
      const custQuery = `mimeType = 'application/vnd.google-apps.folder' and trashed = false and ${custNameCond}`;
      const custFolders = await this.queryDriveFiles(token, custQuery, "modifiedTime desc", 10);

      for (const custFolder of custFolders) {
        if (isRawFolder(custFolder.name)) continue;

        if (targetRootFolderId && targetRootFolderId !== "root") {
          const isDesc = await this.isDescendantOf(token, custFolder.id, targetRootFolderId);
          if (!isDesc) continue;
        }

        const leaf = await this.pickLeafDeliveryFolder(token, custFolder, cleanTargetName, currentUserEmail, requireOwnerMatch ?? true);
        if (leaf) {
          return {
            id: leaf.id,
            name: leaf.name,
            webViewLink: leaf.webViewLink,
            ownedByMe: leaf.ownedByMe ?? this.isFolderOwnedByCurrentUser(leaf, currentUserEmail),
          };
        }
      }
    }

    return null;
  }

  /**
   * Picks the delivery folder for a container (job / customer / matched folder).
   * Only a leaf folder qualifies: it has no sub-folders and contains at least one file.
   * Order: the container itself, then immediate children by exact target name,
   * delivery keywords, then the rest (latest modified first). Raw folders are skipped.
   * Every returned folder is a leaf with files AND owned by the connected account.
   */
  public async pickLeafDeliveryFolder(
    token: string,
    container: DriveFolderItem,
    targetFolderName?: string,
    currentUserEmail?: string | null,
    requireOwnerMatch: boolean = true
  ): Promise<DriveFolderItem | null> {
    if (await this.isEligibleDeliveryFolder(token, container, currentUserEmail, requireOwnerMatch)) {
      return container;
    }

    const children = await this.getChildFolders(token, container.id);
    const validChildren = children.filter((c) => !isRawFolder(c.name));
    const ordered = [
      ...validChildren.filter((c) => targetFolderName && areFolderNamesEqual(c.name, targetFolderName)),
      ...validChildren.filter((c) => isDeliveryFolder(c.name)),
      ...validChildren,
    ].filter((c, idx, arr) => arr.findIndex((x) => x.id === c.id) === idx);

    for (const child of ordered) {
      if (await this.isEligibleDeliveryFolder(token, child, currentUserEmail, requireOwnerMatch)) {
        return child;
      }
    }

    // Depth-2 support for studio layout `<Customer>/<wrapper e.g. màu chuẩn>/<Customer>`:
    // Only descend through intermediate non-target wrapper folders into a grandchild matching `targetFolderName`.
    if (targetFolderName) {
      for (const child of ordered) {
        if (areFolderNamesEqual(child.name, targetFolderName)) {
          continue;
        }
        const grandChildren = await this.getChildFolders(token, child.id);
        const matchedGrandChildren = grandChildren.filter(
          (gc) => !isRawFolder(gc.name) && areFolderNamesEqual(gc.name, targetFolderName)
        );
        for (const gc of matchedGrandChildren) {
          if (await this.isEligibleDeliveryFolder(token, gc, currentUserEmail, requireOwnerMatch)) {
            return gc;
          }
        }
      }
    }

    return null;
  }

  /**
   * Last line of defence before a link is returned: re-reads the folder straight from Drive
   * (bypassing every cache, which could hold data from another account or an earlier scan)
   * and checks it is still owned by the connected account. Skipped only when the owner check is off.
   */
  private async confirmOwnership(
    token: string,
    folderId: string,
    currentUserEmail: string | null | undefined,
    requireOwnerMatch: boolean
  ): Promise<boolean> {
    if (!requireOwnerMatch) return true;
    const fresh = await this.getFolderById(token, folderId, true);
    if (!fresh || !this.isFolderOwnedByCurrentUser(fresh, currentUserEmail)) {
      console.warn(`[DriveResolver] Rejected folder ${folderId}: not owned by the connected Google account.`);
      return false;
    }
    return true;
  }

  /**
   * A folder may receive the link only if ALL hold: it has no sub-folders, it contains at least
   * one file, and it is owned by the Google account connected to the sheet.
   * (The "latest modified" condition comes from the Drive query order, newest first.)
   */
  public async isEligibleDeliveryFolder(
    token: string,
    folder: DriveFolderItem,
    currentUserEmail?: string | null,
    requireOwnerMatch: boolean = true
  ): Promise<boolean> {
    if (requireOwnerMatch && !this.isFolderOwnedByCurrentUser(folder, currentUserEmail)) return false;
    return this.isLeafFolderWithFiles(token, folder.id);
  }

  /**
   * Returns true when the folder has no sub-folders and contains at least one file.
   */
  public async isLeafFolderWithFiles(token: string, folderId: string): Promise<boolean> {
    if (this.leafFolderCache.has(folderId)) {
      return this.leafFolderCache.get(folderId)!;
    }

    return this.dedupe(`leaf:${folderId}`, async () => {
      const subFolders = await this.getChildFolders(token, folderId);
      if (this.failedQueryResults.has(subFolders)) {
        return false;
      }

      let isLeaf = false;
      let filesFailed = false;
      if (subFolders.length === 0) {
        const fileQuery = `'${folderId}' in parents and mimeType != 'application/vnd.google-apps.folder' and trashed = false`;
        const files = await this.queryDriveFiles(token, fileQuery, "modifiedTime desc", 1);
        filesFailed = this.failedQueryResults.has(files);
        isLeaf = !filesFailed && files.length > 0;
      }

      if (!filesFailed) {
        this.leafFolderCache.set(folderId, isLeaf);
      }
      return isLeaf;
    });
  }

  private async findMatchingParentCandidate(
    token: string,
    candidates: DriveFolderItem[],
    jobFolderName: string,
    customerName: string
  ): Promise<{ id: string; name: string; webViewLink?: string; ownedByMe?: boolean } | null> {
    if (!jobFolderName && !customerName) return null;

    const parentChecks = await Promise.all(
      candidates.slice(0, 10).map(async (c) => {
        if (!c.parents || c.parents.length === 0) return { candidate: c, parentName: "" };
        const parentName = await this.getFolderNameById(token, c.parents[0]);
        return { candidate: c, parentName: parentName || "" };
      })
    );

    const matchParent = parentChecks.find(({ parentName }) => {
      if (!parentName) return false;
      const normParent = parentName.normalize("NFC").trim().toLowerCase();
      if (jobFolderName && normParent.includes(jobFolderName.toLowerCase())) return true;
      if (customerName && normParent.includes(customerName.toLowerCase())) return true;
      return false;
    });

    if (matchParent) {
      return {
        id: matchParent.candidate.id,
        name: matchParent.candidate.name,
        webViewLink: matchParent.candidate.webViewLink,
        ownedByMe: matchParent.candidate.ownedByMe ?? false,
      };
    }

    return null;
  }

  /**
   * Verifies if a folder is a descendant of a specific ancestor folder.
   */
  public async isDescendantOf(
    token: string,
    folderId: string,
    ancestorId: string,
    maxDepth: number = 12
  ): Promise<boolean> {
    if (!folderId || !ancestorId) return false;
    if (folderId === ancestorId) return true;
    if (ancestorId === "root") return true;

    let currId = folderId;

    for (let depth = 0; depth < maxDepth; depth++) {
      let parents: string[] | undefined;

      if (this.folderMetadataCache.has(currId)) {
        parents = this.folderMetadataCache.get(currId)!.parents;
      } else {
        const folder = await this.getFolderById(token, currId);
        parents = folder?.parents;
      }

      if (!parents || parents.length === 0) return false;
      if (parents.includes(ancestorId)) return true;
      if (parents.includes("root")) return false;

      currId = parents[0];
    }

    return false;
  }

  /**
   * Checks if a folder item is owned by the current logged-in Google user.
   */
  public isFolderOwnedByCurrentUser(
    folder: DriveFolderItem,
    currentUserEmail?: string | null
  ): boolean {
    if (folder.ownedByMe === true) return true;

    if (folder.owners && folder.owners.length > 0) {
      if (folder.owners.some((o) => o.me === true)) return true;
      if (currentUserEmail) {
        const normUser = currentUserEmail.trim().toLowerCase();
        if (folder.owners.some((o) => o.emailAddress?.trim().toLowerCase() === normUser)) {
          return true;
        }
      }
    }

    return false;
  }

  private escapeDriveQueryLiteral(value: string): string {
    return value.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
  }

  public buildNameQuery(name: string): string {
    const rawNfc = name.normalize("NFC");
    const rawNfd = name.normalize("NFD");
    const trimNfc = rawNfc.trim();
    const trimNfd = rawNfd.trim();
    const variants = Array.from(new Set([trimNfc, trimNfd, rawNfc, rawNfd].filter((v) => v.length > 0)));
    const clauses = variants.map((v) => `name = '${this.escapeDriveQueryLiteral(v)}'`);
    if (clauses.length === 1) {
      return clauses[0];
    }
    return `(${clauses.join(" or ")})`;
  }

  private buildContainsQuery(name: string): string | null {
    const collapsed = name.normalize("NFC").trim().replace(/\s+/g, " ");
    if (!collapsed) return null;
    const esc = this.escapeDriveQueryLiteral(collapsed);
    return `name contains '${esc}'`;
  }

  /**
   * Builds a token-based Drive `contains` query using clean Unicode letter/digit tokens.
   * Google Drive's full-text `name contains` index breaks on emojis, trailing spaces,
   * leading underscores, and mixed punctuation (e.g., `3-12 10h _hihihi_55 - 😊😊 `);
   * querying its most selective alphanumeric tokens and post-filtering with `areFolderNamesEqual`
   * reliably matches without false positives.
   */
  public buildTokenContainsQuery(name: string): string | null {
    const rawTokens = name.normalize("NFC").match(/[\p{L}\p{N}]+/gu) || [];
    if (rawTokens.length === 0) return null;

    const seen = new Set<string>();
    const unique: string[] = [];
    for (const t of rawTokens) {
      const key = t.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        unique.push(t);
      }
    }

    const strong = unique.filter((t) => t.length >= 2);
    const pool = strong.length > 0 ? strong : unique;
    const selected = [...pool].sort((a, b) => b.length - a.length).slice(0, 3);
    if (selected.length === 0) return null;

    const clauses = selected.map((tok) => `name contains '${this.escapeDriveQueryLiteral(tok)}'`);
    return clauses.length === 1 ? clauses[0] : `(${clauses.join(" and ")})`;
  }

  /**
   * Queries all child folders inside parentId with pagination (up to 5,000 folders) and caching.
   * Never caches failed/rate-limited responses.
   */
  public async getChildFolders(
    token: string,
    parentId: string
  ): Promise<DriveFolderItem[]> {
    if (this.childFoldersCache.has(parentId)) {
      return this.childFoldersCache.get(parentId)!;
    }

    return this.dedupe(`children:${parentId}`, async () => {
      const query = `'${parentId}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`;
      const folders = await this.queryDriveFiles(token, query, "modifiedTime desc", 1000, true);
      if (!this.failedQueryResults.has(folders)) {
        this.childFoldersCache.set(parentId, folders);
      }
      return folders;
    });
  }

  public async queryDriveFiles(
    token: string,
    query: string,
    orderBy: string = "modifiedTime desc",
    pageSize: number = 50,
    paginateAll: boolean = false
  ): Promise<DriveFolderItem[]> {
    const allFiles: DriveFolderItem[] = [];
    let pageToken: string | undefined = undefined;
    const maxPages = paginateAll ? 5 : 1;

    for (let page = 0; page < maxPages; page++) {
      const pageParam = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : "";
      const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(query)}&orderBy=${encodeURIComponent(orderBy)}&fields=nextPageToken,files(id,name,webViewLink,parents,modifiedTime,owners,ownedByMe)&pageSize=${pageSize}&supportsAllDrives=true&includeItemsFromAllDrives=true${pageParam}`;

      const res = await this.fetchDriveWithRetry(url, token);
      if (!res || !res.ok) {
        if (allFiles.length > 0) {
          break;
        }
        const failedEmpty: DriveFolderItem[] = [];
        this.failedQueryResults.add(failedEmpty);
        return failedEmpty;
      }

      const data = await res.json().catch(() => ({}));
      const files: DriveFolderItem[] = data.files || [];

      for (const file of files) {
        if (file.id) {
          this.folderMetadataCache.set(file.id, file);
          if (file.name) {
            this.parentNameCache.set(file.id, file.name);
          }
        }
      }

      allFiles.push(...files);

      if (!paginateAll || !data.nextPageToken) {
        break;
      }
      pageToken = data.nextPageToken;
    }

    return allFiles;
  }

  public async getFolderById(
    token: string,
    folderId: string,
    forceFresh: boolean = false
  ): Promise<DriveFolderItem | null> {
    if (!forceFresh && this.folderMetadataCache.has(folderId)) {
      return this.folderMetadataCache.get(folderId)!;
    }

    const fetchOne = async (): Promise<DriveFolderItem | null> => {
      const url = `https://www.googleapis.com/drive/v3/files/${folderId}?fields=id,name,mimeType,trashed,webViewLink,parents,modifiedTime,owners,ownedByMe&supportsAllDrives=true`;
      const res = await this.fetchDriveWithRetry(url, token);
      if (res && res.ok) {
        const data: DriveFolderItem | null = await res.json().catch(() => null);
        if (data?.id) {
          this.folderMetadataCache.set(data.id, data);
          if (data.name) {
            this.parentNameCache.set(data.id, data.name);
          }
          return data;
        }
      }
      return null;
    };

    if (forceFresh) {
      return fetchOne();
    }
    return this.dedupe(`meta:${folderId}`, fetchOne);
  }

  public async getFolderNameById(token: string, folderId: string): Promise<string | null> {
    if (this.parentNameCache.has(folderId)) {
      return this.parentNameCache.get(folderId)!;
    }
    const folder = await this.getFolderById(token, folderId);
    return folder?.name || null;
  }

  public async tryMakeFolderShareable(token: string, folderId: string): Promise<void> {
    const conn = useContactSheetStore.getState().googleConnection;
    const hasFullDriveWrite =
      Boolean(conn?.sharingAutomationEnabled) ||
      Boolean(conn?.grantedScopes?.includes("https://www.googleapis.com/auth/drive"));
    if (!hasFullDriveWrite) {
      return;
    }

    try {
      const url = `https://www.googleapis.com/drive/v3/files/${folderId}/permissions?supportsAllDrives=true`;
      await fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          role: "reader",
          type: "anyone",
        }),
      });
    } catch {
      // Non-fatal
    }
  }

  /**
   * Diagnostic test method for UI modal: verifies connection to configured root folder.
   */
  public async testResolveRootFolder(
    localRoot: string,
    remoteRootId: string = "root"
  ): Promise<{
    success: boolean;
    folderName?: string;
    folderId?: string;
    isOwnerMatched?: boolean;
    childCount?: number;
    message?: string;
  }> {
    try {
      const token = await googleCredentialManager.getValidAccessToken();
      if (!token) {
        return {
          success: false,
          message: trText(
            "Chưa kết nối tài khoản Google. Vui lòng bấm 'Kết nối Google' trên thanh công cụ.",
            "Google account not connected. Click 'Connect Google' on the toolbar."
          ),
        };
      }

      const currentUserEmail =
        googleCredentialManager.getAccountEmail() ||
        useContactSheetStore.getState().googleConnection.accountEmail ||
        null;

      const folderId = await this.resolveDriveFolderIdForLocalRoot(token, localRoot, remoteRootId);
      if (!folderId) {
        return {
          success: false,
          message: trText(
            "Không tìm thấy thư mục tương ứng trên Google Drive.",
            "No matching folder found on Google Drive."
          ),
        };
      }

      const folder = await this.getFolderById(token, folderId);
      const children = await this.getChildFolders(token, folderId);
      const isOwner = folder ? this.isFolderOwnedByCurrentUser(folder, currentUserEmail) : false;

      return {
        success: true,
        folderName: folder?.name || (folderId === "root" ? "My Drive" : folderId),
        folderId,
        isOwnerMatched: isOwner,
        childCount: children.length,
      };
    } catch (err: any) {
      return {
        success: false,
        message: `${trText("Lỗi kết nối Drive:", "Drive connection error:")} ${err?.message || String(err)}`,
      };
    }
  }

  private simpleHash(str: string): number {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
      hash = (hash << 5) - hash + str.charCodeAt(i);
      hash |= 0;
    }
    return hash;
  }
}

export const driveResolverService = new DriveResolverService();
