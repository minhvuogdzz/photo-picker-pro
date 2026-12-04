use std::io::{ErrorKind, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

const KEYRING_SERVICE: &str = "com.minhvuong.photopicker.google_oauth";

#[derive(Debug, Serialize, Deserialize)]
pub struct OAuthLoopbackInfo {
    pub port: u16,
    pub redirect_uri: String,
    pub code_verifier: String,
    pub code_challenge: String,
    pub state: String,
}

/// Fixed loopback ports are tried first so the browser sees the same origin on every sign-in
/// and can remember "always allow this site to open DH Studio Pro". Google accepts any
/// loopback port for desktop clients, so falling back to a random one still signs in.
const PREFERRED_LOOPBACK_PORTS: [u16; 3] = [53682, 53683, 53684];
const OAUTH_WAIT_TIMEOUT: Duration = Duration::from_secs(300);
/// How long the browser's "Open DH Studio Pro?" prompt gets before the app comes forward on its own.
#[cfg(target_os = "macos")]
const RETURN_FALLBACK_DELAY: Duration = Duration::from_secs(8);
#[cfg(not(target_os = "macos"))]
const RETURN_FALLBACK_DELAY: Duration = Duration::from_millis(0);

/// URL scheme registered in `Info.plist`. It only brings the app forward and carries no data.
pub const APP_URL_SCHEME: &str = "dhstudiopro";
const APP_RETURN_URL: &str = "dhstudiopro://oauth/google";

const ERR_CANCELLED: &str = "OAUTH_CANCELLED";
const ERR_TIMEOUT: &str = "OAUTH_TIMEOUT";
const ERR_DENIED: &str = "OAUTH_DENIED";

struct PendingOAuth {
    port: u16,
    /// Taken by `wait_for_google_oauth_code`; `None` while a wait is running.
    listener: Option<TcpListener>,
    cancelled: Arc<AtomicBool>,
}

static PENDING_OAUTH: Mutex<Option<PendingOAuth>> = Mutex::new(None);
static RETURNED_VIA_LINK: AtomicBool = AtomicBool::new(false);

fn pending_oauth() -> std::sync::MutexGuard<'static, Option<PendingOAuth>> {
    PENDING_OAUTH.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn random_token<const N: usize>() -> Result<String, String> {
    let mut bytes = [0u8; N];
    getrandom::getrandom(&mut bytes)
        .map_err(|e| format!("Không thể tạo mã ngẫu nhiên OAuth: {}", e))?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

/// Generates a PKCE code verifier (43 chars) and challenge (base64url SHA256)
fn generate_pkce() -> Result<(String, String), String> {
    let verifier = random_token::<32>()?;
    let mut hasher = Sha256::new();
    hasher.update(verifier.as_bytes());
    let challenge = URL_SAFE_NO_PAD.encode(hasher.finalize());
    Ok((verifier, challenge))
}

fn cancel_pending_oauth() -> bool {
    match pending_oauth().take() {
        Some(pending) => {
            pending.cancelled.store(true, Ordering::SeqCst);
            true
        }
        None => false,
    }
}

fn bind_loopback(retry_preferred: bool) -> std::io::Result<TcpListener> {
    // A wait that was just cancelled releases its port within one poll interval.
    let attempts = if retry_preferred { 10 } else { 1 };
    for attempt in 0..attempts {
        if attempt > 0 {
            std::thread::sleep(Duration::from_millis(30));
        }
        if let Ok(listener) = TcpListener::bind(("127.0.0.1", PREFERRED_LOOPBACK_PORTS[0])) {
            return Ok(listener);
        }
    }
    for port in &PREFERRED_LOOPBACK_PORTS[1..] {
        if let Ok(listener) = TcpListener::bind(("127.0.0.1", *port)) {
            return Ok(listener);
        }
    }
    TcpListener::bind("127.0.0.1:0")
}

/// Opens the loopback listener for a new sign-in, replacing any sign-in still waiting.
#[tauri::command]
pub fn start_google_oauth_loopback() -> Result<OAuthLoopbackInfo, String> {
    let replaced = cancel_pending_oauth();
    let listener = bind_loopback(replaced)
        .map_err(|e| format!("Không thể mở cổng loopback OAuth: {}", e))?;
    let port = listener.local_addr()
        .map_err(|e| format!("Không thể lấy thông tin cổng: {}", e))?
        .port();

    let (verifier, challenge) = generate_pkce()?;
    let state = random_token::<24>()?;
    let redirect_uri = format!("http://127.0.0.1:{}", port);

    *pending_oauth() = Some(PendingOAuth {
        port,
        listener: Some(listener),
        cancelled: Arc::new(AtomicBool::new(false)),
    });

    Ok(OAuthLoopbackInfo {
        port,
        redirect_uri,
        code_verifier: verifier,
        code_challenge: challenge,
        state,
    })
}

/// Stops the sign-in that is waiting for the browser, if any.
#[tauri::command]
pub fn cancel_google_oauth() {
    cancel_pending_oauth();
}

/// Waits for Google's redirect off the main thread, so the window stays usable meanwhile.
#[tauri::command]
pub async fn wait_for_google_oauth_code(
    app: tauri::AppHandle,
    port: u16,
    expected_state: String,
    language: Option<String>,
) -> Result<String, String> {
    let (listener, cancelled) = {
        let mut guard = pending_oauth();
        match guard.as_mut() {
            Some(pending) if pending.port == port => match pending.listener.take() {
                Some(listener) => (listener, Arc::clone(&pending.cancelled)),
                None => return Err(ERR_CANCELLED.to_string()),
            },
            _ => return Err(ERR_CANCELLED.to_string()),
        }
    };

    let is_en = language.is_some_and(|l| l.eq_ignore_ascii_case("en"));
    let code = tauri::async_runtime::spawn_blocking(move || {
        wait_for_callback(listener, &expected_state, &cancelled, OAUTH_WAIT_TIMEOUT, is_en)
    })
    .await
    .map_err(|e| format!("Lỗi chờ OAuth callback: {}", e))??;

    return_to_app_later(app);
    Ok(code)
}

/// Called when the browser opens `dhstudiopro://…`.
#[cfg(target_os = "macos")]
pub fn mark_returned_via_link() {
    RETURNED_VIA_LINK.store(true, Ordering::SeqCst);
}

/// Brings the window forward if the user did not come back through the browser prompt.
fn return_to_app_later(app: tauri::AppHandle) {
    RETURNED_VIA_LINK.store(false, Ordering::SeqCst);
    std::thread::spawn(move || {
        std::thread::sleep(RETURN_FALLBACK_DELAY);
        if RETURNED_VIA_LINK.load(Ordering::SeqCst) {
            return;
        }
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || crate::tray::show_main_window(&handle));
    });
}

fn wait_for_callback(
    listener: TcpListener,
    expected_state: &str,
    cancelled: &AtomicBool,
    timeout: Duration,
    is_en: bool,
) -> Result<String, String> {
    listener
        .set_nonblocking(true)
        .map_err(|e| format!("Lỗi cấu hình cổng loopback: {}", e))?;
    let started = Instant::now();

    loop {
        if cancelled.load(Ordering::SeqCst) {
            return Err(ERR_CANCELLED.to_string());
        }
        if started.elapsed() >= timeout {
            return Err(ERR_TIMEOUT.to_string());
        }
        let mut stream = match listener.accept() {
            Ok((stream, _)) => stream,
            Err(e) if e.kind() == ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(50));
                continue;
            }
            Err(e) => return Err(format!("Lỗi nhận kết nối OAuth callback: {}", e)),
        };

        let Some(request_line) = read_request_line(&mut stream) else {
            continue; // Browser preconnect that never sent a request
        };
        let path = request_line.split_whitespace().nth(1).unwrap_or("");
        let query = path.split_once('?').map(|(_, q)| q).unwrap_or("");
        let param = |name: &str| {
            query
                .split('&')
                .filter_map(|p| p.split_once('='))
                .find(|(key, _)| *key == name)
                .map(|(_, value)| value.to_string())
        };

        // Requests without our state (favicon, stale tab, another program) must not end the wait
        if param("state").as_deref() != Some(expected_state) {
            respond(&mut stream, "404 Not Found", "");
            continue;
        }
        if param("error").is_some() {
            respond(&mut stream, "200 OK", &result_page(false, is_en));
            return Err(ERR_DENIED.to_string());
        }
        match param("code") {
            Some(code) if !code.is_empty() => {
                respond(&mut stream, "200 OK", &result_page(true, is_en));
                return Ok(code);
            }
            _ => respond(&mut stream, "400 Bad Request", ""),
        }
    }
}

fn read_request_line(stream: &mut TcpStream) -> Option<String> {
    // Accepted sockets inherit non-blocking mode on some platforms
    stream.set_nonblocking(false).ok()?;
    stream.set_read_timeout(Some(Duration::from_secs(2))).ok()?;
    let mut data = Vec::new();
    let mut chunk = [0u8; 1024];
    while data.len() < 16 * 1024 {
        let read = stream.read(&mut chunk).ok()?;
        if read == 0 {
            return None;
        }
        data.extend_from_slice(&chunk[..read]);
        // Read the whole header block so closing the socket does not reset the connection
        if data.windows(4).any(|w| w == b"\r\n\r\n") {
            break;
        }
    }
    String::from_utf8_lossy(&data).lines().next().map(str::to_string)
}

fn respond(stream: &mut TcpStream, status: &str, body: &str) {
    let response = format!(
        "HTTP/1.1 {}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n{}",
        status,
        body.len(),
        body
    );
    let _ = stream.write_all(response.as_bytes());
}

/// Page the browser shows after Google redirects back.
fn result_page(success: bool, is_en: bool) -> String {
    let pick = |vi: &'static str, en: &'static str| if is_en { en } else { vi };
    let title = if success {
        pick("Xác thực Google thành công!", "Google sign-in successful!")
    } else {
        pick("Bạn chưa cấp quyền", "Access was not granted")
    };
    let opens_app = cfg!(target_os = "macos");
    let message = if opens_app {
        pick(
            "Khi trình duyệt hỏi có mở DH Studio Pro không, hãy tích ô luôn cho phép rồi bấm mở.",
            "When the browser asks to open DH Studio Pro, tick the always-allow box, then open it.",
        )
    } else {
        pick(
            "Bạn có thể đóng tab này và quay lại DH Studio Pro.",
            "You can close this tab and return to DH Studio Pro.",
        )
    };
    let open_app = if opens_app {
        format!(
            "<a href='{url}' style='display:inline-block;margin-top:12px;padding:10px 20px;border-radius:10px;background:#2563eb;color:#fff;text-decoration:none;font-size:14px'>{label}</a><script>setTimeout(function(){{location.href='{url}'}},300)</script>",
            url = APP_RETURN_URL,
            label = pick("Mở DH Studio Pro", "Open DH Studio Pro"),
        )
    } else {
        String::new()
    };
    format!(
        "<!doctype html><html lang='{lang}'><head><meta charset='utf-8'><title>DH Studio Pro</title></head><body style='font-family:system-ui,sans-serif;text-align:center;padding:40px;background:#0f172a;color:#f8fafc'><div style='max-width:480px;margin:0 auto;background:#1e293b;padding:32px;border-radius:16px;border:1px solid #334155'><h2 style='margin-top:0'>{title}</h2><p style='color:#94a3b8;font-size:14px'>{message}</p>{open_app}</div><script>history.replaceState(null,'','/')</script></body></html>",
        lang = if is_en { "en" } else { "vi" },
    )
}

fn get_google_tokens_path() -> Result<std::path::PathBuf, String> {
    let base = dirs_next().ok_or_else(|| "Cannot determine config directory".to_string())?;
    Ok(base.join("google_tokens.json"))
}

fn dirs_next() -> Option<std::path::PathBuf> {
    #[cfg(target_os = "macos")]
    {
        std::env::var("HOME")
            .ok()
            .map(|home| std::path::PathBuf::from(home).join("Library/Application Support/photo-picker-pro"))
    }
    #[cfg(target_os = "windows")]
    {
        std::env::var("APPDATA")
            .ok()
            .map(|appdata| std::path::PathBuf::from(appdata).join("photo-picker-pro"))
    }
    #[cfg(target_os = "linux")]
    {
        std::env::var("HOME")
            .ok()
            .map(|home| std::path::PathBuf::from(home).join(".config/photo-picker-pro"))
    }
}

fn read_tokens_file() -> std::collections::HashMap<String, String> {
    if let Ok(path) = get_google_tokens_path() {
        if path.exists() {
            if let Ok(content) = std::fs::read_to_string(&path) {
                if let Ok(map) = serde_json::from_str::<std::collections::HashMap<String, String>>(&content) {
                    return map;
                }
            }
        }
    }
    std::collections::HashMap::new()
}

fn write_tokens_file(tokens: &std::collections::HashMap<String, String>) -> Result<(), String> {
    let path = get_google_tokens_path()?;
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let content = serde_json::to_string_pretty(tokens)
        .map_err(|e| format!("Failed to serialize google tokens: {}", e))?;
    std::fs::write(&path, content)
        .map_err(|e| format!("Failed to write google tokens: {}", e))?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

/// Saves Google refresh token securely on disk (0o600 owner-only) & OS Keychain
#[tauri::command]
pub fn save_google_secure_token(account_email: String, refresh_token: String) -> Result<(), String> {
    // 1. Primary: Save to secure owner-only JSON file in Application Support
    let mut tokens = read_tokens_file();
    tokens.insert(account_email.clone(), refresh_token.clone());
    write_tokens_file(&tokens)?;

    // 2. Best-effort secondary: OS Keychain
    if let Ok(entry) = keyring::Entry::new(KEYRING_SERVICE, &account_email) {
        let _ = entry.set_password(&refresh_token);
    }

    Ok(())
}

/// Retrieves Google refresh token securely from disk or OS Keychain
#[tauri::command]
pub fn get_google_secure_token(account_email: String) -> Result<Option<String>, String> {
    // 1. Check primary persistent file
    let tokens = read_tokens_file();
    if let Some(token) = tokens.get(&account_email) {
        if !token.is_empty() {
            return Ok(Some(token.clone()));
        }
    }

    // 2. Fallback: Check OS Keychain
    if let Ok(entry) = keyring::Entry::new(KEYRING_SERVICE, &account_email) {
        if let Ok(token) = entry.get_password() {
            if !token.is_empty() {
                // Back-fill into file
                let mut tokens = read_tokens_file();
                tokens.insert(account_email, token.clone());
                let _ = write_tokens_file(&tokens);
                return Ok(Some(token));
            }
        }
    }

    Ok(None)
}

/// Deletes Google refresh token securely from disk and OS Keychain
#[tauri::command]
pub fn delete_google_secure_token(account_email: String) -> Result<(), String> {
    let mut tokens = read_tokens_file();
    tokens.remove(&account_email);
    let _ = write_tokens_file(&tokens);

    if let Ok(entry) = keyring::Entry::new(KEYRING_SERVICE, &account_email) {
        let _ = entry.delete_credential();
    }

    Ok(())
}

fn get_active_accounts_path() -> Result<std::path::PathBuf, String> {
    let base = dirs_next().ok_or_else(|| "Cannot determine config directory".to_string())?;
    Ok(base.join("google_active_accounts.json"))
}

fn read_active_accounts() -> std::collections::HashMap<String, String> {
    get_active_accounts_path()
        .ok()
        .and_then(|path| std::fs::read_to_string(path).ok())
        .and_then(|content| serde_json::from_str(&content).ok())
        .unwrap_or_default()
}

fn write_active_accounts(accounts: &std::collections::HashMap<String, String>) -> Result<(), String> {
    let path = get_active_accounts_path()?;
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let content = serde_json::to_string_pretty(accounts)
        .map_err(|e| format!("Failed to serialize google accounts: {}", e))?;
    std::fs::write(&path, content).map_err(|e| format!("Failed to write google accounts: {}", e))
}

/// Remembers which Google account an app user connected, on disk next to the refresh tokens,
/// so the connection can be restored even if the WebView's localStorage is lost.
#[tauri::command]
pub fn save_google_active_account(user_id: String, account_email: String) -> Result<(), String> {
    let mut accounts = read_active_accounts();
    accounts.insert(user_id, account_email);
    write_active_accounts(&accounts)
}

#[tauri::command]
pub fn get_google_active_account(user_id: String) -> Result<Option<String>, String> {
    Ok(read_active_accounts().get(&user_id).filter(|e| !e.is_empty()).cloned())
}

#[tauri::command]
pub fn clear_google_active_account(user_id: String) -> Result<(), String> {
    let mut accounts = read_active_accounts();
    if accounts.remove(&user_id).is_some() {
        write_active_accounts(&accounts)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn spawn_wait(
        timeout: Duration,
    ) -> (u16, Arc<AtomicBool>, std::thread::JoinHandle<Result<String, String>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let cancelled = Arc::new(AtomicBool::new(false));
        let flag = Arc::clone(&cancelled);
        let handle = std::thread::spawn(move || {
            wait_for_callback(listener, "expected", &flag, timeout, false)
        });
        (port, cancelled, handle)
    }

    fn browser_get(port: u16, path: &str) -> String {
        let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
        write!(stream, "GET {} HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n", path).unwrap();
        let mut response = String::new();
        stream.read_to_string(&mut response).unwrap();
        response
    }

    #[test]
    fn oauth_wait_returns_code_after_ignoring_stray_requests() {
        let (port, _, handle) = spawn_wait(Duration::from_secs(10));
        assert!(browser_get(port, "/favicon.ico").starts_with("HTTP/1.1 404"));
        assert!(browser_get(port, "/?code=forged&state=wrong").starts_with("HTTP/1.1 404"));
        let page = browser_get(port, "/?state=expected&code=real-code&scope=email");
        assert!(page.starts_with("HTTP/1.1 200"));
        assert_eq!(page.contains(APP_RETURN_URL), cfg!(target_os = "macos"));
        assert_eq!(handle.join().unwrap(), Ok("real-code".to_string()));
    }

    #[test]
    fn oauth_wait_reports_denied_consent() {
        let (port, _, handle) = spawn_wait(Duration::from_secs(10));
        browser_get(port, "/?error=access_denied&state=expected");
        assert_eq!(handle.join().unwrap(), Err(ERR_DENIED.to_string()));
    }

    #[test]
    fn oauth_wait_stops_when_cancelled_or_timed_out() {
        let (_, cancelled, handle) = spawn_wait(Duration::from_secs(10));
        cancelled.store(true, Ordering::SeqCst);
        assert_eq!(handle.join().unwrap(), Err(ERR_CANCELLED.to_string()));

        let (_, _, handle) = spawn_wait(Duration::from_millis(120));
        assert_eq!(handle.join().unwrap(), Err(ERR_TIMEOUT.to_string()));
    }

    #[test]
    fn oauth_restart_replaces_the_waiting_sign_in_and_uses_random_secrets() {
        let first = start_google_oauth_loopback().unwrap();
        let first_flag = Arc::clone(&pending_oauth().as_ref().unwrap().cancelled);
        let second = start_google_oauth_loopback().unwrap();
        assert!(first_flag.load(Ordering::SeqCst), "the older sign-in must be cancelled");
        assert_ne!(first.state, second.state);
        assert_ne!(first.code_verifier, second.code_verifier);
        assert_eq!(second.code_verifier.len(), 43);
        cancel_google_oauth();
        assert!(pending_oauth().is_none());
    }

    #[test]
    fn test_keyring_store_and_retrieve() {
        let email = "test_user_persistence@studio.com".to_string();
        let token = "test_refresh_token_xyz_12345".to_string();
        let save_res = save_google_secure_token(email.clone(), token.clone());
        assert!(save_res.is_ok(), "Save token must succeed");

        let get_res = get_google_secure_token(email.clone());
        assert_eq!(get_res, Ok(Some(token)), "Token must be retrieved reliably across restarts");

        let del_res = delete_google_secure_token(email.clone());
        assert!(del_res.is_ok(), "Delete token must succeed");

        let get_after_del = get_google_secure_token(email);
        assert_eq!(get_after_del, Ok(None), "Deleted token must return None");
    }
}
