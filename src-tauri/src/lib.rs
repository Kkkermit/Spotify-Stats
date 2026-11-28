//! Spotify Stats desktop shell.
//!
//! The UI is the same React app as the web build, rendered by the system WebView
//! (WebView2 on Windows 11). Rust owns everything the browser sandbox cannot do well:
//! the OAuth loopback listener, the tray icon with playback shortcuts, single-instance
//! handling and window state.

mod oauth;
mod tray;

use tauri::Manager;

/// Bring the main window to the front (used by the tray and second-instance launches).
pub(crate) fn show_main_window(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

#[derive(serde::Serialize)]
struct AppInfo {
    version: String,
    os: &'static str,
    arch: &'static str,
}

#[tauri::command]
fn app_info(app: tauri::AppHandle) -> AppInfo {
    AppInfo {
        version: app.package_info().version.to_string(),
        os: std::env::consts::OS,
        arch: std::env::consts::ARCH,
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Must be registered first so a second launch focuses the running app instead.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main_window(app);
        }))
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_opener::init())
        .manage(oauth::OAuthState::default())
        .invoke_handler(tauri::generate_handler![
            app_info,
            oauth::oauth_listen,
            oauth::oauth_cancel,
            tray::set_tray_tooltip,
        ])
        .setup(|app| {
            tray::create(app.handle())?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Spotify Stats");
}
