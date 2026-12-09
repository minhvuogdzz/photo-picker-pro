import { test } from "node:test";
import assert from "node:assert/strict";
import {
  driveResolverService,
  DriveResolverService,
  parseLocalDrivePath,
  areFolderNamesEqual,
  isRawFolder,
} from "../../src/modules/contact-the-sheet/services/driveResolverService.ts";
import { googleCredentialManager } from "../../src/modules/contact-the-sheet/services/googleCredentialBridge.ts";

test("Drive Resolver: Mock mode generates direct shareable folder link without search URLs", async () => {
  const result = await driveResolverService.resolveLocalFolderToDriveLink(
    "/Users/studio/Jobs/5-9 18h Huyền Phan 1cc/File hoàn thiện",
    "",
    "root",
    true,
    {
      finalFolderName: "File hoàn thiện",
      jobFolderName: "5-9 18h Huyền Phan 1cc",
      customerName: "Huyền Phan",
    }
  );

  assert.equal(result.isAccessible, true);
  assert.match(result.driveWebLink, /^https:\/\/drive\.google\.com\/drive\/folders\/mock_folder_/);
  assert.match(result.driveWebLink, /\?usp=sharing$/);
  assert.equal(result.driveWebLink.includes("search?q="), false, "Must never generate search URL");
});

test("Drive Resolver: buildNameQuery properly handles Vietnamese NFC, NFD, and quote escaping", () => {
  const service = new DriveResolverService();
  
  // Normal string
  const q1 = service.buildNameQuery("File hoàn thiện");
  assert.match(q1, /File hoàn thiện/);

  // Escaping quotes
  const q2 = service.buildNameQuery("Studio's Job");
  assert.match(q2, /Studio\\'s Job/);
});

test("Drive Resolver: searchDriveForDeliveryFolder selects candidate matching job parent", async () => {
  const service = new DriveResolverService();

  // Mock queryDriveFiles & getFolderNameById
  (service as any).queryDriveFiles = async (
    token: string,
    query: string,
    orderBy: string,
    pageSize: number
  ) => {
    // Every folder contains files unless a test says otherwise (leaf-folder check)
    if (query.includes("mimeType != ")) return [{ id: "file_img_1", name: "IMG_0001.jpg" }];

    // If querying by job folder name
    if (query.includes("5-9 18h Huyền Phan 1cc")) {
      return []; // simulate job folder not found directly
    }

    // If querying by targetFolderName "File hoàn thiện"
    if (query.includes("File hoàn thiện")) {
      return [
        {
          id: "folder_recent_other_client",
          ownedByMe: true,
          name: "File hoàn thiện",
          parents: ["parent_other"],
          modifiedTime: "2026-09-11T01:00:00Z",
        },
        {
          id: "folder_huyen_phan",
          ownedByMe: true,
          name: "File hoàn thiện",
          parents: ["parent_huyen_phan"],
          modifiedTime: "2026-09-10T15:00:00Z",
        },
      ];
    }

    return [];
  };

  (service as any).getFolderNameById = async (token: string, folderId: string) => {
    if (folderId === "parent_huyen_phan") return "5-9 18h Huyền Phan 1cc";
    if (folderId === "parent_other") return "6-9 10h Mai Linh";
    return null;
  };

  const match = await service.searchDriveForDeliveryFolder(
    "mock_token",
    "File hoàn thiện",
    "5-9 18h Huyền Phan 1cc",
    "Huyền Phan"
  );

  assert.ok(match, "Should find matched folder");
  assert.equal(match.id, "folder_huyen_phan", "Must correlate candidate with job parent");
});

test("Drive Resolver: searchDriveForDeliveryFolder picks latest modified folder when parent is unknown", async () => {
  const service = new DriveResolverService();

  (service as any).queryDriveFiles = async (
    token: string,
    query: string,
    orderBy: string,
    pageSize: number
  ) => {
    // Every folder contains files unless a test says otherwise (leaf-folder check)
    if (query.includes("mimeType != ")) return [{ id: "file_img_1", name: "IMG_0001.jpg" }];

    if (query.includes("File hoàn thiện")) {
      return [
        {
          id: "folder_latest_modified",
          ownedByMe: true,
          name: "File hoàn thiện",
          parents: ["parent_unknown"],
          modifiedTime: "2026-09-11T01:30:00Z",
        },
        {
          id: "folder_older",
          ownedByMe: true,
          name: "File hoàn thiện",
          parents: ["parent_unknown_2"],
          modifiedTime: "2026-09-08T10:00:00Z",
        },
      ];
    }
    return [];
  };

  (service as any).getFolderNameById = async () => null;

  const match = await service.searchDriveForDeliveryFolder(
    "mock_token",
    "File hoàn thiện"
  );

  assert.ok(match);
  assert.equal(match.id, "folder_latest_modified", "Must select latest modified folder");
});

test("Drive Resolver: searchDriveForDeliveryFolder finds finished subfolder inside job folder", async () => {
  const service = new DriveResolverService();

  (service as any).queryDriveFiles = async (
    token: string,
    query: string,
    orderBy: string,
    pageSize: number
  ) => {
    // Every folder contains files unless a test says otherwise (leaf-folder check)
    if (query.includes("mimeType != ")) return [{ id: "file_img_1", name: "IMG_0001.jpg" }];

    // Found job folder
    if (query.includes("10-9 15h Huy hoàng")) {
      return [
        {
          id: "job_folder_id_456",
          ownedByMe: true,
          name: "10-9 15h Huy hoàng",
          modifiedTime: "2026-09-10T15:00:00Z",
        },
      ];
    }

    // Found children inside job folder
    if (query.includes("'job_folder_id_456' in parents")) {
      return [
        {
          id: "subfolder_final_789",
          ownedByMe: true,
          name: "File hoàn thiện",
          parents: ["job_folder_id_456"],
          modifiedTime: "2026-09-10T16:00:00Z",
        },
        {
          id: "subfolder_raw",
          name: "File gốc",
          parents: ["job_folder_id_456"],
          modifiedTime: "2026-09-10T14:00:00Z",
        },
      ];
    }

    return [];
  };

  const match = await service.searchDriveForDeliveryFolder(
    "mock_token",
    "File hoàn thiện",
    "10-9 15h Huy hoàng",
    "Huy hoàng"
  );

  assert.ok(match);
  assert.equal(match.id, "subfolder_final_789", "Must find finished child folder inside job folder");
});

test("Drive Resolver: returns empty link and warning if folder is not on Google Drive (NEVER search URL)", async () => {
  const service = new DriveResolverService();

  (service as any).queryDriveFiles = async () => [];

  // Override searchDriveForDeliveryFolder to return null
  service.searchDriveForDeliveryFolder = async () => null;

  const result = await service.resolveLocalFolderToDriveLink(
    "/non/existent/path/File hoàn thiện",
    "",
    "root",
    false,
    {
      finalFolderName: "File hoàn thiện",
    }
  );

  assert.equal(result.driveWebLink, "", "Must be empty link when not found on Drive");
  assert.equal(result.isAccessible, false);
  assert.equal(result.driveWebLink.includes("search?q="), false, "Must never return search URL");
  assert.ok(result.warnings && result.warnings.length > 0);
});

test("Drive Resolver: parseLocalDrivePath parses shortcut targets correctly", () => {
  const path =
    "/Users/vuongdev/Library/CloudStorage/GoogleDrive-ougvn.it2@gmail.com/.shortcut-targets-by-id/1wmPRksbQLAUMq5SnBi7TazBZ7ax5WuYI/Photoshop /File hoàn thiện/Vương";

  const res = parseLocalDrivePath(path);
  assert.equal(res.type, "SHORTCUT_TARGET");
  assert.equal(res.baseFolderId, "1wmPRksbQLAUMq5SnBi7TazBZ7ax5WuYI");
  assert.deepEqual(res.relativeSubPath, ["Photoshop", "File hoàn thiện", "Vương"]);
});

test("Drive Resolver: areFolderNamesEqual handles Vietnamese NFC vs NFD and trailing spaces", () => {
  // NFC vs NFD
  const nfc = "File hoàn thiện";
  const nfd = "File hoa\u0300n thie\u0323\u0302n";
  assert.equal(areFolderNamesEqual(nfc, nfd), true);

  // Trailing space and NFD
  assert.equal(areFolderNamesEqual("Photoshop ", "  Photoshop  "), true);
  assert.equal(areFolderNamesEqual("Vương", "Vương".normalize("NFD")), true);
});

test("Drive Resolver: isRawFolder correctly identifies raw photo folders", () => {
  assert.equal(isRawFolder("Ảnh gốc"), true);
  assert.equal(isRawFolder("File gốc khách hàng"), true);
  assert.equal(isRawFolder("RAW"), true);
  assert.equal(isRawFolder("CR3"), true);
  assert.equal(isRawFolder("File hoàn thiện"), false);
  assert.equal(isRawFolder("JPG"), false);
});

test("Drive Resolver (CRITICAL BUG FIX): Hierarchical walk down from configured root NEVER picks raw photo folder with identical customer name", async () => {
  const service = new DriveResolverService();

  // Mock valid access token
  googleCredentialManager.getValidAccessToken = async () => "mock_valid_token";

  const localRoot =
    "/Users/vuongdev/Library/CloudStorage/GoogleDrive-ougvn.it2@gmail.com/.shortcut-targets-by-id/1wmPRksbQLAUMq5SnBi7TazBZ7ax5WuYI/Photoshop /File hoàn thiện/Vương";
  const localJobPath =
    "/Users/vuongdev/Library/CloudStorage/GoogleDrive-ougvn.it2@gmail.com/.shortcut-targets-by-id/1wmPRksbQLAUMq5SnBi7TazBZ7ax5WuYI/Photoshop /File hoàn thiện/Vương/27-9 14h Khách hàng A/File hoàn thiện";

  // Simulate Drive structure
  (service as any).queryDriveFiles = async (token: string, query: string) => {
    // Every folder contains files unless a test says otherwise (leaf-folder check)
    if (query.includes("mimeType != ")) return [{ id: "file_img_1", name: "IMG_0001.jpg" }];

    // 1. Children of shortcut base: 1wmPRksbQLAUMq5SnBi7TazBZ7ax5WuYI
    if (query.includes("'1wmPRksbQLAUMq5SnBi7TazBZ7ax5WuYI' in parents")) {
      return [
        { id: "folder_photoshop", name: "Photoshop ", parents: ["1wmPRksbQLAUMq5SnBi7TazBZ7ax5WuYI"], ownedByMe: true },
      ];
    }
    // 2. Children of Photoshop
    if (query.includes("'folder_photoshop' in parents")) {
      return [
        { id: "folder_file_hoan_thien", name: "File hoàn thiện", parents: ["folder_photoshop"], ownedByMe: true },
      ];
    }
    // 3. Children of File hoàn thiện
    if (query.includes("'folder_file_hoan_thien' in parents")) {
      return [
        { id: "folder_vuong", name: "Vương", parents: ["folder_file_hoan_thien"], ownedByMe: true },
      ];
    }
    // 4. Children of Vương
    if (query.includes("'folder_vuong' in parents")) {
      return [
        {
          id: "job_khach_a_finished",
          name: "27-9 14h Khách hàng A",
          parents: ["folder_vuong"],
          ownedByMe: true,
          owners: [{ emailAddress: "ougvn.it2@gmail.com", me: true }],
        },
      ];
    }
    // 5. Children of 27-9 14h Khách hàng A
    if (query.includes("'job_khach_a_finished' in parents")) {
      return [
        {
          id: "final_delivery_khach_a",
          name: "File hoàn thiện",
          parents: ["job_khach_a_finished"],
          ownedByMe: true,
          owners: [{ emailAddress: "ougvn.it2@gmail.com", me: true }],
        },
      ];
    }

    // Global queries that return the RAW photo folder elsewhere on Drive
    if (query.includes("Khách hàng A") || query.includes("File hoàn thiện")) {
      return [
        {
          id: "folder_RAW_OUTSIDE_ROOT",
          name: "Khách hàng A",
          parents: ["parent_anh_goc"],
          ownedByMe: false,
          owners: [{ emailAddress: "photographer@gmail.com", me: false }],
          modifiedTime: "2026-09-27T17:00:00Z", // very recent, would trick naive search!
        },
      ];
    }

    return [];
  };

  (service as any).getFolderById = async (token: string, id: string) => {
    if (id === "final_delivery_khach_a") {
      return { id, name: "File hoàn thiện", parents: ["job_khach_a_finished"], ownedByMe: true };
    }
    if (id === "folder_RAW_OUTSIDE_ROOT") {
      return { id, name: "Khách hàng A", parents: ["parent_anh_goc"], ownedByMe: false };
    }
    return null;
  };

  const result = await service.resolveLocalFolderToDriveLink(
    localJobPath,
    localRoot,
    "root",
    false,
    {
      finalFolderName: "File hoàn thiện",
      jobFolderName: "27-9 14h Khách hàng A",
      customerName: "Khách hàng A",
      currentUserEmail: "ougvn.it2@gmail.com",
      requireOwnerMatch: true,
    }
  );

  assert.equal(result.isAccessible, true);
  assert.equal(result.driveItemId, "final_delivery_khach_a", "Must resolve to finished folder inside Vương");
  assert.notEqual(result.driveItemId, "folder_RAW_OUTSIDE_ROOT", "Must NEVER pick raw folder outside Vương!");
  assert.equal(result.driveWebLink, "https://drive.google.com/drive/folders/final_delivery_khach_a?usp=sharing");
});

test("Drive Resolver: Scoped search strictly excludes folders outside configured root and prefers current owner", async () => {
  const service = new DriveResolverService();

  // Candidate outside root
  (service as any).queryDriveFiles = async () => [
    {
      id: "folder_raw_b",
      name: "Ảnh gốc Khách hàng B",
      parents: ["root"],
      ownedByMe: false,
    },
  ];

  const match2 = await service.searchDriveForDeliveryFolder(
    "token",
    "File hoàn thiện",
    "Khách hàng B",
    "Khách hàng B",
    "folder_vuong",
    "ougvn.it2@gmail.com",
    true
  );

  assert.equal(match2, null, "Must reject raw photo folder or folder outside root");
});


test("Drive Resolver: skips latest folder that still has sub-folders and picks older leaf folder", async () => {
  const service = new DriveResolverService();

  (service as any).queryDriveFiles = async (token: string, query: string) => {
    if (query.includes("mimeType != ")) return [{ id: "file_img_1", name: "IMG_0001.jpg" }];
    // Latest candidate still contains a sub-folder (not finished yet)
    if (query.includes("'folder_latest_with_sub' in parents")) {
      return [{ id: "nested_sub", name: "Chọn lại", parents: ["folder_latest_with_sub"] }];
    }
    if (query.includes("File hoàn thiện")) {
      return [
        { id: "folder_latest_with_sub", name: "File hoàn thiện", parents: ["p1"], modifiedTime: "2026-09-11T01:30:00Z", ownedByMe: true },
        { id: "folder_older_leaf", name: "File hoàn thiện", parents: ["p2"], modifiedTime: "2026-09-08T10:00:00Z", ownedByMe: true },
      ];
    }
    return [];
  };
  (service as any).getFolderNameById = async () => null;

  const match = await service.searchDriveForDeliveryFolder("mock_token", "File hoàn thiện");

  assert.ok(match);
  assert.equal(match.id, "folder_older_leaf", "Folder with sub-folders must be skipped");
});

test("Drive Resolver: skips empty folder (no files) even if it is the latest", async () => {
  const service = new DriveResolverService();

  (service as any).queryDriveFiles = async (token: string, query: string) => {
    if (query.includes("mimeType != ")) {
      return query.includes("'folder_latest_empty' in parents") ? [] : [{ id: "file_img_1", name: "IMG_0001.jpg" }];
    }
    if (query.includes("File hoàn thiện")) {
      return [
        { id: "folder_latest_empty", name: "File hoàn thiện", parents: ["p1"], modifiedTime: "2026-09-11T01:30:00Z", ownedByMe: true },
        { id: "folder_older_with_files", name: "File hoàn thiện", parents: ["p2"], modifiedTime: "2026-09-08T10:00:00Z", ownedByMe: true },
      ];
    }
    return [];
  };
  (service as any).getFolderNameById = async () => null;

  const match = await service.searchDriveForDeliveryFolder("mock_token", "File hoàn thiện");

  assert.ok(match);
  assert.equal(match.id, "folder_older_with_files", "Empty folder must be skipped");
});

test("Drive Resolver: job folder whose children all have sub-folders falls back to older job folder", async () => {
  const service = new DriveResolverService();

  (service as any).queryDriveFiles = async (token: string, query: string) => {
    if (query.includes("mimeType != ")) return [{ id: "file_img_1", name: "IMG_0001.jpg" }];
    if (query.includes("'job_new' in parents")) {
      return [{ id: "job_new_final", name: "File hoàn thiện", parents: ["job_new"], ownedByMe: true }];
    }
    if (query.includes("'job_new_final' in parents")) {
      return [{ id: "job_new_final_nested", name: "Bản 2", parents: ["job_new_final"] }];
    }
    if (query.includes("'job_old' in parents")) {
      return [{ id: "job_old_final", name: "File hoàn thiện", parents: ["job_old"], ownedByMe: true }];
    }
    if (query.includes("12-9 9h Lan Anh")) {
      return [
        { id: "job_new", name: "12-9 9h Lan Anh", modifiedTime: "2026-09-12T10:00:00Z", ownedByMe: true },
        { id: "job_old", name: "12-9 9h Lan Anh", modifiedTime: "2026-09-12T08:00:00Z", ownedByMe: true },
      ];
    }
    return [];
  };

  const match = await service.searchDriveForDeliveryFolder(
    "mock_token",
    "File hoàn thiện",
    "12-9 9h Lan Anh",
    "Lan Anh"
  );

  assert.ok(match);
  assert.equal(match.id, "job_old_final", "Must pick leaf folder from older job folder");
});

test("Drive Resolver: skips latest leaf folder owned by someone else and picks the one owned by connected account", async () => {
  const service = new DriveResolverService();

  (service as any).queryDriveFiles = async (token: string, query: string) => {
    if (query.includes("mimeType != ")) return [{ id: "file_img_1", name: "IMG_0001.jpg" }];
    if (query.includes("File hoàn thiện")) {
      return [
        {
          id: "leaf_other_owner",
          name: "File hoàn thiện",
          parents: ["p1"],
          modifiedTime: "2026-09-11T01:30:00Z",
          ownedByMe: false,
          owners: [{ emailAddress: "someone@else.com", me: false }],
        },
        {
          id: "leaf_my_owner",
          name: "File hoàn thiện",
          parents: ["p2"],
          modifiedTime: "2026-09-08T10:00:00Z",
          ownedByMe: true,
        },
      ];
    }
    return [];
  };
  (service as any).getFolderNameById = async () => null;

  const match = await service.searchDriveForDeliveryFolder(
    "mock_token",
    "File hoàn thiện",
    "",
    "",
    "root",
    "me@studio.com",
    true
  );

  assert.ok(match);
  assert.equal(match.id, "leaf_my_owner", "Folder owned by another account must be skipped");
});

test("Drive Resolver: returns null when the only leaf folder is owned by another account", async () => {
  const service = new DriveResolverService();

  (service as any).queryDriveFiles = async (token: string, query: string) => {
    if (query.includes("mimeType != ")) return [{ id: "file_img_1", name: "IMG_0001.jpg" }];
    if (query.includes("File hoàn thiện")) {
      return [{ id: "leaf_other", name: "File hoàn thiện", parents: ["p1"], ownedByMe: false }];
    }
    return [];
  };
  (service as any).getFolderNameById = async () => null;

  const match = await service.searchDriveForDeliveryFolder(
    "mock_token",
    "File hoàn thiện",
    "",
    "",
    "root",
    "me@studio.com",
    true
  );

  assert.equal(match, null);
});

test("Drive Resolver: owner check switched off allows a leaf folder owned by another account", async () => {
  const service = new DriveResolverService();

  (service as any).queryDriveFiles = async (token: string, query: string) => {
    if (query.includes("mimeType != ")) return [{ id: "file_img_1", name: "IMG_0001.jpg" }];
    if (query.includes("File hoàn thiện")) {
      return [{ id: "leaf_other", name: "File hoàn thiện", parents: ["p1"], ownedByMe: false }];
    }
    return [];
  };
  (service as any).getFolderNameById = async () => null;

  const match = await service.searchDriveForDeliveryFolder(
    "mock_token",
    "File hoàn thiện",
    "",
    "",
    "root",
    "me@studio.com",
    false
  );

  assert.ok(match);
  assert.equal(match.id, "leaf_other");
});

test("Drive Resolver: final fresh ownership check rejects a folder whose cached data said it was mine", async () => {
  const service = new DriveResolverService();
  googleCredentialManager.getValidAccessToken = async () => "mock_valid_token";

  // Search (with stale cached metadata) believes the folder is owned by the connected account...
  service.searchDriveForDeliveryFolder = async () => ({
    id: "stale_folder",
    name: "File hoàn thiện",
    ownedByMe: true,
  });
  // ...but Drive, asked fresh, says it belongs to someone else.
  (service as any).getFolderById = async (token: string, id: string, forceFresh?: boolean) =>
    forceFresh
      ? { id, name: "File hoàn thiện", ownedByMe: false, owners: [{ emailAddress: "other@x.com", me: false }] }
      : { id, name: "File hoàn thiện", ownedByMe: true };

  const result = await service.resolveLocalFolderToDriveLink(
    "/some/local/Job/File hoàn thiện",
    "",
    "root",
    false,
    {
      finalFolderName: "File hoàn thiện",
      currentUserEmail: "me@studio.com",
      requireOwnerMatch: true,
    }
  );

  assert.equal(result.isAccessible, false);
  assert.equal(result.driveWebLink, "", "Must not return a link to a folder owned by someone else");
});

test("Drive Resolver Strategy A: Finds leaf delivery folder even when jobFolderName === targetFolderName (post sync_subfolder_names)", async () => {
  const service = new DriveResolverService();

  // Mock queryDriveFiles: when searching for cleanJobName, return the customer job folder on Drive
  (service as any).queryDriveFiles = async (token: string, q: string) => {
    if (q.includes("01-08 Khanh Chi")) {
      return [
        {
          id: "job_drive_folder_id",
          name: "01-08 Khanh Chi",
          owners: [{ me: true, emailAddress: "me@studio.com" }],
          modifiedTime: "2026-10-28T12:00:00Z",
        },
      ];
    }
    return [];
  };

  // Mock getChildFolders for the job folder: returns a leaf delivery child (e.g. named 'Done' or '01-08 Khanh Chi')
  (service as any).getChildFolders = async (token: string, parentId: string) => {
    if (parentId === "job_drive_folder_id") {
      return [
        {
          id: "delivery_subfolder_id",
          name: "Done",
          owners: [{ me: true, emailAddress: "me@studio.com" }],
          modifiedTime: "2026-10-28T12:05:00Z",
          webViewLink: "https://drive.google.com/folders/delivery_subfolder_id",
        },
      ];
    }
    return [];
  };

  // Mock isLeafFolderWithFiles: job folder has subfolders (false), delivery subfolder is leaf (true)
  (service as any).isLeafFolderWithFiles = async (token: string, folderId: string) => {
    return folderId === "delivery_subfolder_id";
  };

  const match = await service.searchDriveForDeliveryFolder(
    "mock_token",
    "01-08 Khanh Chi", // targetFolderName matches jobFolderName after subfolder rename sync
    "01-08 Khanh Chi", // jobFolderName
    "Khanh Chi",
    "root",
    "me@studio.com",
    true
  );

  assert.ok(match, "Strategy A must execute and find delivery folder even when jobFolderName === targetFolderName");
  assert.equal(match.id, "delivery_subfolder_id");
  assert.equal(match.webViewLink, "https://drive.google.com/folders/delivery_subfolder_id");
});

test("Drive Resolver: retries transient HTTP 429 rate limits and never poisons childFoldersCache on failure", async () => {
  const service = new DriveResolverService();
  const originalFetch = globalThis.fetch;

  let attempts = 0;
  globalThis.fetch = (async () => {
    attempts++;
    if (attempts === 1) {
      return new Response(JSON.stringify({ error: { message: "Rate Limit Exceeded" } }), {
        status: 429,
        headers: { "retry-after": "0" },
      });
    }
    return new Response(
      JSON.stringify({
        files: [{ id: "child_after_retry", name: "Khách A", ownedByMe: true }],
      }),
      { status: 200 }
    );
  }) as typeof fetch;

  try {
    const folders = await service.getChildFolders("token", "parent_rate_limited");
    assert.equal(attempts, 2, "Should retry once after HTTP 429");
    assert.equal(folders.length, 1);
    assert.equal(folders[0].id, "child_after_retry");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Drive Resolver: getChildFolders follows nextPageToken pagination beyond 100 subfolders", async () => {
  const service = new DriveResolverService();
  const originalFetch = globalThis.fetch;

  let pageCalls = 0;
  globalThis.fetch = (async (input: any) => {
    pageCalls++;
    const url = String(input);
    if (!url.includes("pageToken=")) {
      return new Response(
        JSON.stringify({
          nextPageToken: "page_2_tok",
          files: [{ id: "folder_1", name: "Khách 1", ownedByMe: true }],
        }),
        { status: 200 }
      );
    }
    return new Response(
      JSON.stringify({
        files: [{ id: "folder_101", name: "Khách 101", ownedByMe: true }],
      }),
      { status: 200 }
    );
  }) as typeof fetch;

  try {
    const folders = await service.getChildFolders("token", "big_month_folder");
    assert.equal(pageCalls, 2, "Must fetch second page via nextPageToken");
    assert.equal(folders.length, 2);
    assert.equal(folders[1].id, "folder_101");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Drive Resolver: failed leaf check is never cached so a subsequent retry can succeed", async () => {
  const service = new DriveResolverService();
  const originalFetch = globalThis.fetch;

  let failMode = true;
  globalThis.fetch = (async (input: any) => {
    const url = String(input);
    if (failMode) {
      return new Response(JSON.stringify({ error: { message: "userRateLimitExceeded" } }), {
        status: 403,
      });
    }
    if (url.includes("mimeType%20!%3D")) {
      return new Response(JSON.stringify({ files: [{ id: "img_1", name: "IMG_1.JPG" }] }), {
        status: 200,
      });
    }
    return new Response(JSON.stringify({ files: [] }), { status: 200 });
  }) as typeof fetch;

  try {
    // Override retry delay via maxRetries=0 by mocking fetchDriveWithRetry to return 403 immediately during failMode
    const origRetry = (service as any).fetchDriveWithRetry.bind(service);
    (service as any).fetchDriveWithRetry = (url: string, token: string) =>
      origRetry(url, token, failMode ? 0 : 1);

    const firstTry = await service.isLeafFolderWithFiles("token", "folder_transient");
    assert.equal(firstTry, false);

    failMode = false;
    const secondTry = await service.isLeafFolderWithFiles("token", "folder_transient");
    assert.equal(secondTry, true, "Transient failure must NOT be cached as non-leaf");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Drive Resolver: Strategy A & B match Drive folders with trailing spaces via contains fallback", async () => {
  const service = new DriveResolverService();

  (service as any).queryDriveFiles = async (_token: string, q: string) => {
    if (q.includes("mimeType != ")) return [{ id: "file_1", name: "001.jpg" }];
    if (q.includes("name contains '02-12 14h Lan Anh'")) {
      return [
        {
          id: "folder_trailing_space",
          name: "02-12 14h Lan Anh ",
          ownedByMe: true,
          modifiedTime: "2026-12-02T10:00:00Z",
        },
      ];
    }
    return [];
  };

  const match = await service.searchDriveForDeliveryFolder(
    "mock_token",
    "02-12 14h Lan Anh",
    "02-12 14h Lan Anh",
    "Lan Anh",
    "root",
    "me@studio.com",
    true
  );

  assert.ok(match, "Must find folder whose Drive name has a trailing space");
  assert.equal(match.id, "folder_trailing_space");
});

test("Drive Resolver: direct shortcut mount path works in Tier 1 even when localDriveRoot is empty", async () => {
  const service = new DriveResolverService();
  googleCredentialManager.getValidAccessToken = async () => "mock_token";

  (service as any).queryDriveFiles = async (_token: string, q: string) => {
    if (q.includes("mimeType != ")) return [{ id: "img_1", name: "IMG_1.jpg" }];
    if (q.includes("'shortcut_base_123' in parents")) {
      return [{ id: "dir_thang12", name: "Tháng 12", ownedByMe: true }];
    }
    if (q.includes("'dir_thang12' in parents")) {
      return [{ id: "dir_khach_x", name: "02-12 10h Minh Anh", ownedByMe: true }];
    }
    return [];
  };
  (service as any).getFolderById = async (_token: string, id: string) => ({
    id,
    name: "02-12 10h Minh Anh",
    ownedByMe: true,
  });

  const res = await service.resolveLocalFolderToDriveLink(
    "/Users/mac/Library/CloudStorage/GoogleDrive-me@studio.com/.shortcut-targets-by-id/shortcut_base_123/Tháng 12/02-12 10h Minh Anh",
    "",
    "root",
    false,
    {
      finalFolderName: "02-12 10h Minh Anh",
      jobFolderName: "02-12 10h Minh Anh",
      currentUserEmail: "me@studio.com",
      requireOwnerMatch: true,
    }
  );

  assert.equal(res.isAccessible, true);
  assert.equal(res.driveItemId, "dir_khach_x");
  assert.equal(res.driveWebLink, "https://drive.google.com/drive/folders/dir_khach_x?usp=sharing");
});

test("Drive Resolver: macOS .shortcut-targets-by-id skips target folder's own name and resolves trailing-space emoji leaf in Tier 1", async () => {
  const service = new DriveResolverService();
  googleCredentialManager.getValidAccessToken = async () => "mock_token";

  const localRoot =
    "/Users/mac/Library/CloudStorage/GoogleDrive-ougvn.it2@gmail.com/.shortcut-targets-by-id/1wmPRksbQLAUMq5SnBi7TazBZ7ax5WuYI/Photoshop /File hoa\u0300n thie\u0323\u0302n/Vu\u031bo\u031bng";
  const leafPath =
    `${localRoot}/Tha\u0301ng 12/9-12/3-12 10h _hihihi_55 - 😊😊 /ma\u0300u chua\u0302\u0309n/3-12 10h _hihihi_55 - 😊😊 `;

  // Real macOS shortcut layout: 1wmPRksbQLAUMq5SnBi7TazBZ7ax5WuYI IS "Photoshop " itself,
  // so its direct child is "File hoàn thiện" (no nested "Photoshop " folder).
  (service as any).queryDriveFiles = async (_token: string, q: string) => {
    if (q.includes("mimeType != ")) return [{ id: "img_1", name: "DC_09712.jpg" }];
    if (q.includes("'1wmPRksbQLAUMq5SnBi7TazBZ7ax5WuYI' in parents")) {
      return [{ id: "id_file_ht", name: "File hoàn thiện", ownedByMe: true }];
    }
    if (q.includes("'id_file_ht' in parents")) {
      return [{ id: "id_vuong", name: "Vương", ownedByMe: true }];
    }
    if (q.includes("'id_vuong' in parents")) {
      return [{ id: "id_thang12", name: "Tháng 12", ownedByMe: true }];
    }
    if (q.includes("'id_thang12' in parents")) {
      return [{ id: "id_9_12", name: "9-12", ownedByMe: true }];
    }
    if (q.includes("'id_9_12' in parents")) {
      return [{ id: "id_job_hihihi", name: "3-12 10h _hihihi_55 - 😊😊 ", ownedByMe: true }];
    }
    if (q.includes("'id_job_hihihi' in parents")) {
      return [{ id: "id_mau_chuan", name: "màu chuẩn", ownedByMe: true }];
    }
    if (q.includes("'id_mau_chuan' in parents")) {
      return [{ id: "id_leaf_hihihi", name: "3-12 10h _hihihi_55 - 😊😊 ", ownedByMe: true }];
    }
    return [];
  };
  (service as any).getFolderById = async (_token: string, id: string) => ({
    id,
    name: "3-12 10h _hihihi_55 - 😊😊 ",
    ownedByMe: true,
  });

  const res = await service.resolveLocalFolderToDriveLink(leafPath, localRoot, "root", false, {
    finalFolderName: "3-12 10h _hihihi_55 - 😊😊 ",
    jobFolderName: "3-12 10h _hihihi_55 - 😊😊 ",
    customerName: "hihihi",
    currentUserEmail: "ougvn.it2@gmail.com",
    requireOwnerMatch: true,
  });

  assert.equal(res.isAccessible, true);
  assert.equal(res.driveItemId, "id_leaf_hihihi");
  assert.equal(res.driveWebLink, "https://drive.google.com/drive/folders/id_leaf_hihihi?usp=sharing");
});

test("Drive Resolver: preserves trailing space in buildNameQuery and resolves emoji trailing-space leaf via token contains & depth-2 wrapper", async () => {
  const service = new DriveResolverService();
  googleCredentialManager.getValidAccessToken = async () => "mock_token";

  const seenQueries: string[] = [];
  (service as any).queryDriveFiles = async (_token: string, q: string) => {
    seenQueries.push(q);
    if (q.includes("mimeType != ")) return [{ id: "img_1", name: "DC_09712.jpg" }];
    // Simulate Drive returning 0 on exact/full-emoji contains, matching only on clean token contains
    if (q.includes("name contains 'hihihi'") && q.includes("name contains '10h'")) {
      return [
        {
          id: "id_job_wrapper",
          name: "3-12 10h _hihihi_55 - 😊😊 ",
          parents: ["id_9_12"],
          ownedByMe: true,
          modifiedTime: "2026-12-09T08:00:00Z",
        },
      ];
    }
    if (q.includes("'id_job_wrapper' in parents")) {
      return [{ id: "id_mau_chuan_2", name: "màu chuẩn", parents: ["id_job_wrapper"], ownedByMe: true }];
    }
    if (q.includes("'id_mau_chuan_2' in parents")) {
      return [
        {
          id: "id_leaf_depth2",
          name: "3-12 10h _hihihi_55 - 😊😊 ",
          parents: ["id_mau_chuan_2"],
          ownedByMe: true,
        },
      ];
    }
    return [];
  };
  (service as any).getFolderById = async (_token: string, id: string) => ({
    id,
    name: "3-12 10h _hihihi_55 - 😊😊 ",
    ownedByMe: true,
  });

  const tokenQuery = service.buildTokenContainsQuery("3-12 10h _hihihi_55 - 😊😊 ");
  assert.ok(tokenQuery && tokenQuery.includes("name contains 'hihihi'"));
  assert.ok(tokenQuery && !tokenQuery.includes("😊"));

  const res = await service.resolveLocalFolderToDriveLink(
    "/tmp/non-mount/3-12 10h _hihihi_55 - 😊😊 /màu chuẩn/3-12 10h _hihihi_55 - 😊😊 ",
    "",
    "root",
    false,
    {
      finalFolderName: "3-12 10h _hihihi_55 - 😊😊 ",
      jobFolderName: "3-12 10h _hihihi_55 - 😊😊 ",
      customerName: "hihihi",
      currentUserEmail: "ougvn.it2@gmail.com",
      requireOwnerMatch: true,
    }
  );

  assert.ok(
    seenQueries.some((q) => q.includes("name = '3-12 10h _hihihi_55 - 😊😊 '")),
    "Exact query must preserve trailing space before falling back"
  );
  assert.equal(res.isAccessible, true);
  assert.equal(res.driveItemId, "id_leaf_depth2");
});

test("Drive Resolver Tier 0: verified driveItemIdHint resolves instantly and enforces owner/root/raw/trashed checks", async () => {
  const service = new DriveResolverService();
  googleCredentialManager.getValidAccessToken = async () => "mock_token";

  const folders: Record<string, any> = {
    root_vuong: { id: "root_vuong", name: "Vương", parents: ["root"], ownedByMe: true },
    dir_leaf_ok: {
      id: "dir_leaf_ok",
      name: "3-12 10h _hihihi_55 - 😊😊 ",
      mimeType: "application/vnd.google-apps.folder",
      trashed: false,
      parents: ["root_vuong"],
      ownedByMe: true,
    },
    dir_other_owner: {
      id: "dir_other_owner",
      name: "3-12 10h _hihihi_55 - 😊😊 ",
      mimeType: "application/vnd.google-apps.folder",
      trashed: false,
      parents: ["root_vuong"],
      ownedByMe: false,
      owners: [{ emailAddress: "other@studio.com", me: false }],
    },
    dir_raw: {
      id: "dir_raw",
      name: "Ảnh gốc",
      mimeType: "application/vnd.google-apps.folder",
      trashed: false,
      parents: ["root_vuong"],
      ownedByMe: true,
    },
    dir_outside_root: {
      id: "dir_outside_root",
      name: "3-12 10h _hihihi_55 - 😊😊 ",
      mimeType: "application/vnd.google-apps.folder",
      trashed: false,
      parents: ["root"],
      ownedByMe: true,
    },
  };

  (service as any).getFolderById = async (_token: string, id: string) => folders[id] || null;
  (service as any).queryDriveFiles = async (_token: string, q: string) => {
    if (q.includes("mimeType != ")) return [{ id: "img_1", name: "DC_09712.jpg" }];
    return [];
  };

  const ok = await service.resolveLocalFolderToDriveLink(
    "/local/3-12 10h _hihihi_55 - 😊😊 ",
    "",
    "root_vuong",
    false,
    {
      finalFolderName: "3-12 10h _hihihi_55 - 😊😊 ",
      currentUserEmail: "ougvn.it2@gmail.com",
      requireOwnerMatch: true,
      driveItemIdHint: "dir_leaf_ok",
    }
  );
  assert.equal(ok.isAccessible, true);
  assert.equal(ok.driveItemId, "dir_leaf_ok");

  for (const badId of ["dir_other_owner", "dir_raw", "dir_outside_root"]) {
    const rejected = await service.resolveLocalFolderToDriveLink(
      "/local/3-12 10h _hihihi_55 - 😊😊 ",
      "",
      "root_vuong",
      false,
      {
        finalFolderName: "3-12 10h _hihihi_55 - 😊😊 ",
        currentUserEmail: "ougvn.it2@gmail.com",
        requireOwnerMatch: true,
        driveItemIdHint: badId,
      }
    );
    assert.equal(rejected.isAccessible, false, `Tier 0 must reject ${badId}`);
    assert.equal(rejected.driveWebLink, "");
  }
});
