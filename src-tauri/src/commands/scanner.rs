use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Instant;

use rayon::prelude::*;
use tauri::{AppHandle, Emitter};
use walkdir::WalkDir;

use super::types::{PhotoFile, ProgressEvent, ScanResult};

/// Camera RAW extensions (also what the "RAW only" filter accepts)
const RAW_EXTENSIONS: &[&str] = &[
    "cr2", "cr3", "crw", "arw", "sr2", "nef", "nrw", "orf", "raf", "dng", "rw2", "raw",
    "pef", "srw", "x3f", "3fr", "mef", "mos", "erf", "kdc", "mrw", "rwl", "rwz",
];

/// Non-JPG, non-RAW formats accepted when no RAW/JPG filter is selected
const OTHER_IMAGE_EXTENSIONS: &[&str] = &["png", "heic", "heif", "tif", "tiff", "webp", "psd"];

fn accepts_extension(ext_lower: &str, filter_raw: bool, filter_jpg: bool) -> bool {
    let is_jpg = ext_lower == "jpg" || ext_lower == "jpeg";
    let is_raw = RAW_EXTENSIONS.contains(&ext_lower);

    // If both options are false, accept all valid images; otherwise only the selected types
    if filter_raw || filter_jpg {
        (filter_raw && is_raw) || (filter_jpg && is_jpg)
    } else {
        is_jpg || is_raw || OTHER_IMAGE_EXTENSIONS.contains(&ext_lower)
    }
}

/// Folder bundles created by catalog / editing apps. They hold thousands of cache files and never
/// contain the customer's original photos, so walking them only slows the scan down.
const SKIPPED_DIR_SUFFIXES: &[&str] = &[
    ".lrdata",
    ".photoslibrary",
    ".cocatalog",
    ".cocatalogdb",
    ".cosessiondb",
    ".app",
];

/// Returns true for sub-directories the recursive scan should not descend into:
/// hidden folders (`.Trashes`, `.Spotlight-V100`, `.fseventsd`…), catalog/cache bundles,
/// and any folder listed in `exclude_paths`.
fn should_skip_dir(dir_path: &Path, depth: usize, exclude_paths: &[std::path::PathBuf]) -> bool {
    if depth == 0 {
        return false;
    }
    if exclude_paths.iter().any(|ex| dir_path == ex.as_path()) {
        return true;
    }
    let Some(name) = dir_path.file_name().and_then(|n| n.to_str()) else {
        return false;
    };
    if name.starts_with('.') {
        return true;
    }
    let lower = name.to_ascii_lowercase();
    SKIPPED_DIR_SUFFIXES.iter().any(|suffix| lower.ends_with(suffix))
}

/// macOS writes AppleDouble companions (`._IMG_1234.CR2`) next to every file on exFAT/FAT/SMB volumes.
/// They carry an image extension but are not photos, and would otherwise show up as duplicate matches.
fn is_junk_file(filename: &str) -> bool {
    filename.starts_with("._")
}

/// Extracts the numeric portion from a filename for matching purposes.
/// Example: "IMG01234.JPG" -> "01234", "MVD000123.CR2" -> "000123"
fn extract_number_from_filename(filename: &str) -> String {
    let name_without_ext = Path::new(filename)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(filename);

    let numbers: String = name_without_ext
        .chars()
        .rev()
        .take_while(|c| c.is_ascii_digit())
        .collect::<String>()
        .chars()
        .rev()
        .collect();

    if numbers.is_empty() {
        // Try to find the longest numeric sequence in the filename
        let mut longest = String::new();
        let mut current = String::new();
        for ch in name_without_ext.chars() {
            if ch.is_ascii_digit() {
                current.push(ch);
            } else {
                if current.len() > longest.len() {
                    longest = current.clone();
                }
                current.clear();
            }
        }
        if current.len() > longest.len() {
            longest = current;
        }
        longest
    } else {
        numbers
    }
}

/// Scans multiple folders for image files using fast single-pass directory traversal.
/// Avoids per-file `stat()` / `metadata()` calls during scanning so Google Drive (CloudStorage),
/// network drives, and external disks never stall or deadlock on "indexing...".
/// Emits progress events back to the frontend via Tauri's event system.
#[tauri::command]
pub async fn scan_folders(
    app: AppHandle,
    paths: Vec<String>,
    options: super::types::ScanOptions,
    cancelled: tauri::State<'_, Arc<AtomicBool>>,
) -> Result<ScanResult, String> {
    cancelled.store(false, Ordering::SeqCst);
    let cancelled_flag = cancelled.inner().clone();

    tauri::async_runtime::spawn_blocking(move || {
        let start = Instant::now();
        let mut total_folders: usize = 0;
        let mut photos: Vec<PhotoFile> = Vec::with_capacity(512);
        let mut last_emit = Instant::now();
        let exclude_paths: Vec<std::path::PathBuf> = options
            .exclude_paths
            .iter()
            .map(|p| p.trim())
            .filter(|p| !p.is_empty())
            .map(|p| Path::new(p).to_path_buf())
            .collect();

        let _ = app.emit(
            "scan-progress",
            ProgressEvent {
                current: 0,
                total: 0,
                percentage: 0.0,
                message: "Đang đọc danh sách file ảnh...".to_string(),
                eta_seconds: None,
                speed: None,
            },
        );

        for path in &paths {
            if cancelled_flag.load(Ordering::Relaxed) {
                return Ok(ScanResult {
                    total_files: 0,
                    total_folders: 0,
                    files: Vec::new(),
                    elapsed_ms: start.elapsed().as_millis() as u64,
                });
            }

            let mut walker = WalkDir::new(path)
                .into_iter()
                .filter_entry(|e| {
                    !(e.file_type().is_dir() && should_skip_dir(e.path(), e.depth(), &exclude_paths))
                });

            while let Some(entry_result) = walker.next() {
                if cancelled_flag.load(Ordering::Relaxed) {
                    return Ok(ScanResult {
                        total_files: 0,
                        total_folders: 0,
                        files: Vec::new(),
                        elapsed_ms: start.elapsed().as_millis() as u64,
                    });
                }

                let Ok(entry) = entry_result else {
                    continue;
                };

                let file_type = entry.file_type();
                if file_type.is_dir() {
                    if !options.recursive && entry.depth() > 0 {
                        walker.skip_current_dir();
                        continue;
                    }
                    total_folders += 1;
                } else if file_type.is_file() {
                    let entry_path = entry.path();
                    let Some(ext) = entry_path.extension().and_then(|e| e.to_str()) else {
                        continue;
                    };
                    let ext_lower = ext.to_ascii_lowercase();
                    if !accepts_extension(&ext_lower, options.filter_raw, options.filter_jpg) {
                        continue;
                    }
                    if entry
                        .file_name()
                        .to_str()
                        .map(is_junk_file)
                        .unwrap_or(false)
                    {
                        continue;
                    }

                    let filename = entry_path
                        .file_name()
                        .and_then(|n| n.to_str())
                        .unwrap_or("")
                        .to_string();
                    let full_path = entry_path.to_string_lossy().to_string();
                    let folder = entry_path
                        .parent()
                        .map(|p| p.to_string_lossy().to_string())
                        .unwrap_or_default();
                    let normalized_number = extract_number_from_filename(&filename);

                    photos.push(PhotoFile {
                        full_path,
                        filename,
                        extension: ext_lower,
                        folder,
                        // Skip per-file stat() during scan to avoid CloudStorage/FileProvider stalls
                        size: 0,
                        normalized_number,
                    });

                    let count = photos.len();
                    if count % 150 == 0 && last_emit.elapsed().as_millis() >= 45 {
                        last_emit = Instant::now();
                        let elapsed_secs = start.elapsed().as_secs_f64().max(0.001);
                        let speed = count as f64 / elapsed_secs;
                        let _ = app.emit(
                            "scan-progress",
                            ProgressEvent {
                                current: count,
                                total: count,
                                percentage: 50.0,
                                message: format!("Đã quét {} file ảnh...", count),
                                eta_seconds: None,
                                speed: Some(format!("{:.0} files/s", speed)),
                            },
                        );
                    }
                }
            }
        }

        let total = photos.len();
        let elapsed = start.elapsed().as_millis() as u64;

        let _ = app.emit(
            "scan-progress",
            ProgressEvent {
                current: total,
                total,
                percentage: 100.0,
                message: format!("Hoàn tất quét: {} file trong {}ms", total, elapsed),
                eta_seconds: Some(0.0),
                speed: None,
            },
        );

        Ok(ScanResult {
            total_files: total,
            total_folders,
            files: photos,
            elapsed_ms: elapsed,
        })
    })
    .await
    .map_err(|e| format!("Scan task failed: {}", e))?
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct CustomerFolderItem {
    pub folder_path: String,
    pub folder_name: String,
    pub day_name: Option<String>,
    pub month_name: Option<String>,
    pub image_count: usize,
}

fn is_asset_subfolder_name(name: &str) -> bool {
    let lower = name.trim().to_lowercase();
    let norm: String = lower
        .replace('đ', "d")
        .replace('á', "a")
        .replace('à', "a")
        .replace('ả', "a")
        .replace('ã', "a")
        .replace('ạ', "a")
        .replace('ă', "a")
        .replace('ắ', "a")
        .replace('ằ', "a")
        .replace('ẳ', "a")
        .replace('ẵ', "a")
        .replace('ặ', "a")
        .replace('â', "a")
        .replace('ấ', "a")
        .replace('ầ', "a")
        .replace('ẩ', "a")
        .replace('ẫ', "a")
        .replace('ậ', "a")
        .replace('é', "e")
        .replace('è', "e")
        .replace('ẻ', "e")
        .replace('ẽ', "e")
        .replace('ẹ', "e")
        .replace('ê', "e")
        .replace('ế', "e")
        .replace('ề', "e")
        .replace('ể', "e")
        .replace('ễ', "e")
        .replace('ệ', "e")
        .replace('í', "i")
        .replace('ì', "i")
        .replace('ỉ', "i")
        .replace('ĩ', "i")
        .replace('ị', "i")
        .replace('ó', "o")
        .replace('ò', "o")
        .replace('ỏ', "o")
        .replace('õ', "o")
        .replace('ọ', "o")
        .replace('ô', "o")
        .replace('ố', "o")
        .replace('ồ', "o")
        .replace('ổ', "o")
        .replace('ỗ', "o")
        .replace('ộ', "o")
        .replace('ơ', "o")
        .replace('ớ', "o")
        .replace('ờ', "o")
        .replace('ở', "o")
        .replace('ỡ', "o")
        .replace('ợ', "o")
        .replace('ú', "u")
        .replace('ù', "u")
        .replace('ủ', "u")
        .replace('ũ', "u")
        .replace('ụ', "u")
        .replace('ư', "u")
        .replace('ứ', "u")
        .replace('ừ', "u")
        .replace('ử', "u")
        .replace('ữ', "u")
        .replace('ự', "u")
        .replace('ý', "y")
        .replace('ỳ', "y")
        .replace('ỷ', "y")
        .replace('ỹ', "y")
        .replace('ỵ', "y");

    matches!(
        norm.as_str(),
        "raw" | "jpg" | "jpeg" | "png" | "cr2" | "cr3" | "nef" | "arw" | "dng"
            | "export" | "exports" | "xuat" | "xuat jpg" | "selected" | "select" | "chon"
            | "goc" | "file goc" | "anh goc" | "coc" | "chup" | "chua loc"
            | "final" | "edited" | "done" | "da sua" | "da loc" | "loc"
            | "psd" | "tif" | "tiff" | "backup" | "edit" | "retouch" | "blend" | "in" | "album" | "preview"
    )
}

fn is_dir_entry_directory(entry: &std::fs::DirEntry) -> bool {
    // Use d_type from readdir directly to avoid per-file stat() syscalls (huge speedup on
    // Google Drive FileProvider / network mounts when folders contain thousands of RAW photos).
    match entry.file_type() {
        Ok(ft) if ft.is_dir() => true,
        Ok(ft) if ft.is_symlink() => entry.path().is_dir(),
        Ok(_) => false,
        Err(_) => entry.path().is_dir(),
    }
}

fn get_immediate_subdirs(dir: &Path) -> Vec<std::path::PathBuf> {
    let mut dirs = Vec::new();
    if let Ok(entries) = std::fs::read_dir(dir) {
        for entry in entries.flatten() {
            if is_dir_entry_directory(&entry) {
                let name = entry.file_name();
                if !name.to_string_lossy().starts_with('.') {
                    dirs.push(entry.path());
                }
            }
        }
    }
    dirs.sort_by(|a, b| a.file_name().cmp(&b.file_name()));
    dirs
}

/// Recursively and intelligently expands input paths (Month folder, Day folder, or Customer folders)
/// into a flat list of individual Customer Folder items with 2-level parallel traversal.
/// Ultra-fast: avoids deep file counting to prevent hanging on Google Drive / network drives.
#[tauri::command]
pub async fn expand_batch_customer_folders(paths: Vec<String>) -> Result<Vec<CustomerFolderItem>, String> {
    tauri::async_runtime::spawn_blocking(move || expand_batch_customer_folders_sync(paths))
        .await
        .map_err(|e| format!("Expand folders task failed: {}", e))?
}

pub fn expand_batch_customer_folders_sync(paths: Vec<String>) -> Result<Vec<CustomerFolderItem>, String> {
    use std::collections::HashSet;
    let mut results: Vec<CustomerFolderItem> = Vec::new();
    let mut seen_paths: HashSet<String> = HashSet::new();

    for path_str in paths {
        let root = Path::new(&path_str);
        if !root.exists() || !root.is_dir() {
            continue;
        }

        let child_dirs = get_immediate_subdirs(root);

        // Check if child_dirs is empty or ALL child_dirs are asset subfolders (like raw/jpg)
        let has_only_asset_subdirs = !child_dirs.is_empty()
            && child_dirs.iter().all(|d| {
                let name = d.file_name().map(|n| n.to_string_lossy()).unwrap_or_default();
                is_asset_subfolder_name(&name)
            });

        if child_dirs.is_empty() || has_only_asset_subdirs {
            // This directory itself is a Customer Folder!
            let p_str = root.to_string_lossy().to_string();
            if !seen_paths.contains(&p_str) {
                seen_paths.insert(p_str.clone());
                let folder_name = root
                    .file_name()
                    .map(|n| n.to_string_lossy().to_string())
                    .unwrap_or_else(|| p_str.clone());
                results.push(CustomerFolderItem {
                    folder_path: p_str,
                    folder_name,
                    day_name: None,
                    month_name: None,
                    image_count: 0,
                });
            }
            continue;
        }

        // Check if this is a Month folder in parallel and cache the probed child subdirs
        // so we never read the same directories twice on Google Drive / external disks.
        let probed_count = child_dirs.len().min(5);
        let probed_children: Vec<Vec<std::path::PathBuf>> = child_dirs[..probed_count]
            .par_iter()
            .map(|d| get_immediate_subdirs(d))
            .collect();

        let is_month_folder = probed_children.iter().any(|sub_sub| {
            sub_sub.iter().any(|sub_p| {
                let name = sub_p.file_name().map(|n| n.to_string_lossy()).unwrap_or_default();
                !is_asset_subfolder_name(&name)
            })
        });

        if is_month_folder {
            let month_name = root.file_name().map(|n| n.to_string_lossy().to_string());

            // Scan each Day folder in parallel (reusing already-probed subdirs for indices < probed_count)
            let day_results: Vec<Vec<CustomerFolderItem>> = child_dirs
                .par_iter()
                .enumerate()
                .map(|(idx, day_dir)| {
                    let day_name = day_dir.file_name().map(|n| n.to_string_lossy().to_string());
                    let mut items: Vec<CustomerFolderItem> = Vec::new();
                    let cust_dirs: std::borrow::Cow<'_, [std::path::PathBuf]> = if idx < probed_count {
                        std::borrow::Cow::Borrowed(&probed_children[idx])
                    } else {
                        std::borrow::Cow::Owned(get_immediate_subdirs(day_dir))
                    };

                    for p in cust_dirs.iter() {
                        let name = p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
                        if !is_asset_subfolder_name(&name) {
                            items.push(CustomerFolderItem {
                                folder_path: p.to_string_lossy().to_string(),
                                folder_name: name,
                                day_name: day_name.clone(),
                                month_name: month_name.clone(),
                                image_count: 0,
                            });
                        }
                    }
                    items
                })
                .collect();

            for items in day_results {
                for item in items {
                    if !seen_paths.contains(&item.folder_path) {
                        seen_paths.insert(item.folder_path.clone());
                        results.push(item);
                    }
                }
            }
        } else {
            // It's a Day folder (contains customer folders directly: 1-9 8h Hà Tiny, etc.)
            let day_name = root.file_name().map(|n| n.to_string_lossy().to_string());
            let month_name = root
                .parent()
                .and_then(|p| p.file_name().map(|n| n.to_string_lossy().to_string()));

            for cust_dir in child_dirs {
                let name = cust_dir.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
                if !is_asset_subfolder_name(&name) {
                    let p_str = cust_dir.to_string_lossy().to_string();
                    if !seen_paths.contains(&p_str) {
                        seen_paths.insert(p_str.clone());
                        results.push(CustomerFolderItem {
                            folder_path: p_str,
                            folder_name: name,
                            day_name: day_name.clone(),
                            month_name: month_name.clone(),
                            image_count: 0,
                        });
                    }
                }
            }
        }
    }

    Ok(results)
}

/// Cancels an ongoing scan operation
#[tauri::command]
pub async fn cancel_scan(
    cancelled: tauri::State<'_, Arc<AtomicBool>>,
) -> Result<(), String> {
    cancelled.store(true, Ordering::SeqCst);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_extract_number_trailing() {
        assert_eq!(extract_number_from_filename("IMG01234.JPG"), "01234");
    }

    #[test]
    fn test_extract_number_with_prefix() {
        assert_eq!(extract_number_from_filename("MVD000123.CR2"), "000123");
    }

    #[test]
    fn test_extract_number_only_digits() {
        assert_eq!(extract_number_from_filename("01234.jpg"), "01234");
    }

    #[test]
    fn test_extract_number_complex() {
        assert_eq!(extract_number_from_filename("DSC_1234_edit.tif"), "1234");
    }

    #[test]
    fn test_extract_number_no_digits() {
        assert_eq!(extract_number_from_filename("photo.jpg"), "");
    }

    #[test]
    fn test_all_mode_accepts_retouch_formats() {
        for ext in ["tif", "tiff", "psd", "webp", "png", "heic", "jpg", "cr3", "pef", "srw", "x3f"] {
            assert!(accepts_extension(ext, false, false), "{ext} should be accepted");
        }
        assert!(!accepts_extension("txt", false, false));
        assert!(!accepts_extension("xmp", false, false));
    }

    #[test]
    fn test_type_filters_stay_strict() {
        assert!(accepts_extension("pef", true, false));
        assert!(!accepts_extension("psd", true, false));
        assert!(!accepts_extension("tif", false, true));
        assert!(accepts_extension("jpeg", false, true));
        assert!(!accepts_extension("cr2", false, true));
    }

    #[test]
    fn test_expand_batch_customer_folders() {
        use std::fs::{create_dir_all, File};

        let temp_dir = std::env::temp_dir().join(format!("mvd_test_batch_{}", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
        let cust1 = temp_dir.join("Tháng 9").join("01-09").join("1-9 8h Hà Tiny 2cc");
        let cust2 = temp_dir.join("Tháng 9").join("01-09").join("1-9 9h Như Quỳnh 1cc");
        let cust3 = temp_dir.join("Tháng 9").join("02-09").join("2-9 10h Linh Thùy 1cc");

        create_dir_all(&cust1).unwrap();
        create_dir_all(&cust2).unwrap();
        create_dir_all(&cust3).unwrap();

        File::create(cust1.join("IMG_0001.JPG")).unwrap();
        File::create(cust2.join("IMG_0002.CR3")).unwrap();
        File::create(cust3.join("IMG_0003.ARW")).unwrap();

        let month_path = temp_dir.join("Tháng 9").to_string_lossy().to_string();
        let items = expand_batch_customer_folders_sync(vec![month_path]).unwrap();

        assert_eq!(items.len(), 3);
        let names: Vec<String> = items.into_iter().map(|it| it.folder_name).collect();
        assert!(names.contains(&"1-9 8h Hà Tiny 2cc".to_string()));
        assert!(names.contains(&"1-9 9h Như Quỳnh 1cc".to_string()));
        assert!(names.contains(&"2-9 10h Linh Thùy 1cc".to_string()));

        let _ = std::fs::remove_dir_all(temp_dir);
    }
    #[test]
    fn test_should_skip_dir_hidden_cache_and_excluded() {
        let excluded = vec![std::path::PathBuf::from("/data/khach/Output")];
        // Root input folder is never skipped, even if hidden
        assert!(!should_skip_dir(Path::new("/data/.khach"), 0, &excluded));
        assert!(should_skip_dir(Path::new("/data/khach/.Trashes"), 1, &excluded));
        assert!(should_skip_dir(Path::new("/data/khach/Catalog Previews.lrdata"), 1, &excluded));
        assert!(should_skip_dir(Path::new("/data/khach/Output"), 1, &excluded));
        assert!(!should_skip_dir(Path::new("/data/khach/Máy 1"), 1, &excluded));
        assert!(!should_skip_dir(Path::new("/data/khach/Output 2"), 1, &excluded));
    }

    #[test]
    fn test_is_junk_file_appledouble() {
        assert!(is_junk_file("._IMG_1234.CR2"));
        assert!(!is_junk_file("IMG_1234.CR2"));
        assert!(!is_junk_file("_MG_1234.CR2"));
    }
}
