use tauri::{
    image::Image,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager, Runtime,
};

#[cfg(target_os = "macos")]
extern "C" {
    fn macos_configure_tray_panel_window();
    fn macos_activate_main_window();
}

pub fn build_tray_menu<R: Runtime>(app: &AppHandle<R>, language: &str) -> tauri::Result<Menu<R>> {
    let is_en = language.eq_ignore_ascii_case("en");
    let show_label = if is_en { "Show DH Studio Pro" } else { "Hiện DH Studio Pro" };
    let quit_label = if is_en { "Quit App" } else { "Thoát ứng dụng" };

    let show_i = MenuItem::with_id(app, "show", show_label, true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let quit_i = MenuItem::with_id(app, "quit", quit_label, true, None::<&str>)?;
    Menu::with_items(app, &[&show_i, &sep, &quit_i])
}

#[tauri::command]
pub fn update_tray_language(app: AppHandle, language: String) -> Result<(), String> {
    if let Some(tray) = app.tray_by_id("main-tray") {
        let menu = build_tray_menu(&app, &language).map_err(|e| e.to_string())?;
        tray.set_menu(Some(menu)).map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub fn create_tray<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    let initial_lang = crate::commands::config::load_settings_sync()
        .map(|s| s.language)
        .unwrap_or_else(|_| "vi".to_string());
    let menu = build_tray_menu(app, &initial_lang)?;

    // Sử dụng tray-white-44.png chuẩn màu trắng sắc nét hiển thị tuyệt đẹp trên Menu Bar macOS
    let tray_icon_bytes = include_bytes!("../icons/tray-white-44.png");
    let icon = Image::from_bytes(tray_icon_bytes)?;

    let builder = TrayIconBuilder::with_id("main-tray")
        .icon(icon)
        .icon_as_template(false)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .tooltip("DH Studio Pro");

    builder
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => {
                show_main_window(app);
            }
            "quit" => {
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                rect,
                ..
            } = event
            {
                let app = tray.app_handle();
                toggle_tray_panel(app, Some(rect));
            }
        })
        .build(app)?;

    Ok(())
}

pub fn toggle_tray_panel<R: Runtime>(app: &AppHandle<R>, rect: Option<tauri::Rect>) {
    if let Some(panel) = app.get_webview_window("tray-panel") {
        let is_visible = panel.is_visible().unwrap_or(false);
        if is_visible {
            let _ = panel.hide();
        } else {
            let panel_width = 340.0;
            if let Some(r) = rect {
                let scale_factor = panel.scale_factor().unwrap_or(1.0);
                let pos = r.position.to_logical::<f64>(scale_factor);
                let size = r.size.to_logical::<f64>(scale_factor);
                let center_x = pos.x + (size.width / 2.0);
                let mut target_x = center_x - (panel_width / 2.0);
                if target_x < 10.0 {
                    target_x = 10.0;
                }
                let target_y = pos.y + size.height + 1.0;
                let _ = panel.set_position(tauri::LogicalPosition::new(target_x, target_y));
            } else if let Ok(Some(mon)) = panel.primary_monitor() {
                let mon_size = mon.size().to_logical::<f64>(mon.scale_factor());
                let target_x = (mon_size.width - panel_width - 20.0).max(10.0);
                let target_y = 26.0;
                let _ = panel.set_position(tauri::LogicalPosition::new(target_x, target_y));
            }

            #[cfg(target_os = "macos")]
            unsafe {
                macos_configure_tray_panel_window();
            }

            let _ = panel.show();
            let _ = panel.set_focus();
            use tauri::Emitter;
            let _ = panel.emit("tray-panel-shown", ());
        }
    } else {
        toggle_main_window(app);
    }
}

pub fn show_main_window<R: Runtime>(app: &AppHandle<R>) {
    if let Some(bridge_state) = app.try_state::<std::sync::Arc<crate::bridge::BridgeState>>() {
        bridge_state.set_main_window_visible(true);
    }

    #[cfg(target_os = "macos")]
    let _ = app.set_activation_policy(tauri::ActivationPolicy::Regular);

    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }

    #[cfg(target_os = "macos")]
    unsafe {
        macos_activate_main_window();
    }
}

pub fn hide_main_window<R: Runtime>(app: &AppHandle<R>) {
    if let Some(bridge_state) = app.try_state::<std::sync::Arc<crate::bridge::BridgeState>>() {
        bridge_state.set_main_window_visible(false);
    }
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.hide();
    }
}

pub fn toggle_main_window<R: Runtime>(app: &AppHandle<R>) {
    let currently_visible = app
        .try_state::<std::sync::Arc<crate::bridge::BridgeState>>()
        .map(|s| s.is_main_window_visible())
        .unwrap_or_else(|| {
            app.get_webview_window("main")
                .and_then(|w| w.is_visible().ok())
                .unwrap_or(false)
        });

    if currently_visible {
        hide_main_window(app);
    } else {
        show_main_window(app);
    }
}
