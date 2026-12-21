use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use serde::Deserialize;
use tauri::{Manager, Window};
use tauri_plugin_fs::FsExt;

static DIALOG_IN_FLIGHT: AtomicBool = AtomicBool::new(false);

struct ActiveDialogGuard;

impl Drop for ActiveDialogGuard {
    fn drop(&mut self) {
        DIALOG_IN_FLIGHT.store(false, Ordering::SeqCst);
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PickFoldersOptions {
    pub title: Option<String>,
    pub default_path: Option<String>,
    #[serde(default)]
    pub multiple: bool,
    #[serde(default = "default_can_create_dirs")]
    pub can_create_directories: bool,
}

fn default_can_create_dirs() -> bool {
    true
}

/// Resolves an optional user-supplied `default_path` to an existing directory,
/// walking up at most 2 parent levels if the target is a file or was deleted.
/// Runs off the main thread under a short timeout so slow/unmounted drives never stall the dialog.
pub fn resolve_valid_default_dir(raw: &str) -> Option<PathBuf> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let mut candidate = Path::new(trimmed).to_path_buf();
    for _ in 0..=2 {
        if let Ok(meta) = std::fs::metadata(&candidate) {
            if meta.is_dir() {
                return Some(candidate);
            }
            if let Some(parent) = candidate.parent() {
                candidate = parent.to_path_buf();
                continue;
            }
            return None;
        }
        match candidate.parent() {
            Some(parent) if !parent.as_os_str().is_empty() => candidate = parent.to_path_buf(),
            _ => return None,
        }
    }
    None
}

#[cfg(target_os = "macos")]
mod macos_ffi {
    use std::ffi::{CStr, CString};
    use std::os::raw::{c_char, c_int, c_void};

    type FolderPickerCallback =
        extern "C" fn(paths: *const *const c_char, count: usize, user_data: *mut c_void);

    extern "C" {
        pub fn macos_sanitize_stale_last_open_directory();
        pub fn macos_focus_active_folder_panel();
        fn macos_pick_folders(
            title: *const c_char,
            default_path: *const c_char,
            multiple: c_int,
            can_create_directories: c_int,
            callback: FolderPickerCallback,
            user_data: *mut c_void,
        );
    }

    struct CallbackContext {
        tx: tauri::async_runtime::Sender<Option<Vec<String>>>,
    }

    extern "C" fn on_folders_picked(
        paths: *const *const c_char,
        count: usize,
        user_data: *mut c_void,
    ) {
        if user_data.is_null() {
            return;
        }
        let ctx = unsafe { Box::from_raw(user_data as *mut CallbackContext) };
        let result = if !paths.is_null() && count > 0 {
            let mut out = Vec::with_capacity(count);
            for i in 0..count {
                let ptr = unsafe { *paths.add(i) };
                if !ptr.is_null() {
                    if let Ok(s) = unsafe { CStr::from_ptr(ptr) }.to_str() {
                        if !s.is_empty() {
                            out.push(s.to_string());
                        }
                    }
                }
            }
            if out.is_empty() { None } else { Some(out) }
        } else {
            None
        };
        let _ = ctx.tx.try_send(result);
    }

    pub async fn pick_folders_async(
        title: Option<String>,
        default_path: Option<String>,
        multiple: bool,
        can_create_directories: bool,
    ) -> Option<Vec<String>> {
        let (tx, mut rx) = tauri::async_runtime::channel::<Option<Vec<String>>>(1);
        let ctx = Box::new(CallbackContext { tx });
        let user_data = Box::into_raw(ctx) as *mut c_void;

        let c_title = title
            .as_deref()
            .filter(|s| !s.is_empty())
            .and_then(|s| CString::new(s).ok());
        let c_default = default_path
            .as_deref()
            .filter(|s| !s.is_empty())
            .and_then(|s| CString::new(s).ok());

        unsafe {
            macos_pick_folders(
                c_title.as_ref().map_or(std::ptr::null(), |s| s.as_ptr()),
                c_default.as_ref().map_or(std::ptr::null(), |s| s.as_ptr()),
                if multiple { 1 } else { 0 },
                if can_create_directories { 1 } else { 0 },
                on_folders_picked,
                user_data,
            );
        }

        rx.recv().await.flatten()
    }
}

/// Non-blocking native folder picker.
/// - Never blocks Tokio worker threads (`sync_channel` / `blocking_pick_folder` avoided).
/// - On macOS: uses standalone async `[NSOpenPanel beginWithCompletionHandler:]` without
///   `beginSheetModalForWindow:` or `CGShieldingWindowLevel()`, plus off-thread stale bookmark
///   sanitization so CloudStorage / unmounted drives never freeze the main window.
/// - Single-flight guard: clicking while a dialog is open focuses the existing panel instead of
///   queuing duplicate dialogs.
#[tauri::command]
pub async fn pick_folders_native(
    window: Window,
    options: PickFoldersOptions,
) -> Result<Option<Vec<String>>, String> {
    if DIALOG_IN_FLIGHT
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        #[cfg(target_os = "macos")]
        unsafe {
            macos_ffi::macos_focus_active_folder_panel();
        }
        return Ok(None);
    }
    let _guard = ActiveDialogGuard;

    // Validate default_path & sanitize stale macOS bookmark OFF the main thread with a 180ms cap.
    let raw_default = options.default_path.clone();
    let validated_default = tauri::async_runtime::spawn_blocking(move || {
        let (done_tx, done_rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            #[cfg(target_os = "macos")]
            unsafe {
                macos_ffi::macos_sanitize_stale_last_open_directory();
            }
            let valid = raw_default
                .as_deref()
                .and_then(resolve_valid_default_dir)
                .map(|p| p.to_string_lossy().to_string());
            let _ = done_tx.send(valid);
        });
        done_rx
            .recv_timeout(Duration::from_millis(180))
            .ok()
            .flatten()
    })
    .await
    .ok()
    .flatten();

    #[cfg(target_os = "macos")]
    let picked = macos_ffi::pick_folders_async(
        options.title,
        validated_default,
        options.multiple,
        options.can_create_directories,
    )
    .await;

    #[cfg(not(target_os = "macos"))]
    let picked = {
        use tauri_plugin_dialog::DialogExt;

        let mut builder = window.app_handle().dialog().file().set_parent(&window);
        if let Some(title) = options.title {
            builder = builder.set_title(title);
        }
        if let Some(dir) = validated_default {
            builder = builder.set_directory(dir);
        }
        builder = builder.set_can_create_directories(options.can_create_directories);

        let (tx, mut rx) = tauri::async_runtime::channel::<Option<Vec<String>>>(1);
        if options.multiple {
            builder.pick_folders(move |folders| {
                let paths = folders.map(|list| {
                    list.into_iter()
                        .filter_map(|p| p.into_path().ok())
                        .map(|p| p.to_string_lossy().to_string())
                        .collect::<Vec<_>>()
                });
                let _ = tx.try_send(paths.filter(|v| !v.is_empty()));
            });
        } else {
            builder.pick_folder(move |folder| {
                let paths = folder
                    .and_then(|p| p.into_path().ok())
                    .map(|p| vec![p.to_string_lossy().to_string()]);
                let _ = tx.try_send(paths);
            });
        }
        rx.recv().await.flatten()
    };

    // Grant Tauri FS & asset scopes just like tauri-plugin-dialog does.
    if let Some(ref paths) = picked {
        let tauri_scope = window.state::<tauri::scope::Scopes>();
        for p in paths {
            let path = Path::new(p);
            if let Some(s) = window.try_fs_scope() {
                let _ = s.allow_directory(path, true);
            }
            let _ = tauri_scope.allow_directory(path, true);
        }
    }

    Ok(picked)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_resolve_valid_default_dir_handles_existing_file_and_missing_child() {
        let temp = std::env::temp_dir().join(format!(
            "dh_dialog_test_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&temp).unwrap();
        let file = temp.join("sample.jpg");
        std::fs::File::create(&file).unwrap();

        assert_eq!(resolve_valid_default_dir(""), None);
        assert_eq!(
            resolve_valid_default_dir(&temp.to_string_lossy()),
            Some(temp.clone())
        );
        assert_eq!(
            resolve_valid_default_dir(&file.to_string_lossy()),
            Some(temp.clone())
        );
        assert_eq!(
            resolve_valid_default_dir(&temp.join("missing_child").to_string_lossy()),
            Some(temp.clone())
        );

        let _ = std::fs::remove_dir_all(&temp);
    }
}
