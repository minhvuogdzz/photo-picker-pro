import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";

export interface FolderDialogOptions {
  readonly title?: string;
  readonly defaultPath?: string;
  readonly multiple?: boolean;
  readonly canCreateDirectories?: boolean;
}

let inFlightDialog: Promise<string[] | null> | null = null;

/**
 * Opens a fast, non-blocking native directory picker (`pick_folders_native` on Tauri desktop,
 * avoiding rfd's modal sheet freeze on macOS and blocking Tokio threads).
 * Deduplicates rapid double-clicks while a picker is already open.
 */
export async function pickFolders(options: FolderDialogOptions = {}): Promise<string[] | null> {
  if (inFlightDialog) {
    // Ask native layer to focus the currently visible panel if available, without stacking a 2nd dialog.
    void invoke<string[] | null>("pick_folders_native", {
      options: {
        title: options.title,
        defaultPath: options.defaultPath,
        multiple: Boolean(options.multiple),
        canCreateDirectories: options.canCreateDirectories ?? true,
      },
    }).catch(() => {});
    return null;
  }

  const run = async (): Promise<string[] | null> => {
    try {
      const result = await invoke<string[] | null>("pick_folders_native", {
        options: {
          title: options.title,
          defaultPath: options.defaultPath,
          multiple: Boolean(options.multiple),
          canCreateDirectories: options.canCreateDirectories ?? true,
        },
      });
      if (!result || result.length === 0) return null;
      return result;
    } catch (nativeErr) {
      // Fallback for non-Tauri / mock environments where the native command is unavailable
      console.warn("[FolderDialog] Native picker unavailable, falling back to plugin-dialog:", nativeErr);
      const selected = await open({
        directory: true,
        multiple: Boolean(options.multiple),
        title: options.title,
        defaultPath: options.defaultPath,
      });
      if (!selected) return null;
      const list = Array.isArray(selected) ? selected : [selected];
      return list.length > 0 ? list : null;
    }
  };

  inFlightDialog = run();
  try {
    return await inFlightDialog;
  } finally {
    inFlightDialog = null;
  }
}

export async function pickFolder(
  options: Omit<FolderDialogOptions, "multiple"> = {}
): Promise<string | null> {
  const folders = await pickFolders({ ...options, multiple: false });
  return folders && folders.length > 0 ? folders[0] : null;
}
