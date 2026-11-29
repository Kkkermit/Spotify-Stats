//! Statsify desktop shell.
//!
//! The UI is the same React app as the web build, rendered by the system WebView
//! (WebView2 on Windows 11). Rust owns everything the browser sandbox cannot do well:
//! the OAuth loopback listener, the tray icon with playback shortcuts, single-instance
//! handling, window state, the listening-history database (SQLite) and starting the
//! Spotify app hidden when there's nothing to play on.

pub mod history;
mod oauth;
pub mod spotify_app;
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

/// Open the WebView's developer tools (right-click → Developer tools, or F12). It only shows
/// the user's own app to the user; nothing is exposed to anyone else.
#[tauri::command]
fn open_devtools(window: tauri::WebviewWindow) {
    window.open_devtools();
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
        .manage(history::HistoryDb::new())
        .invoke_handler(tauri::generate_handler![
            app_info,
            open_devtools,
            oauth::oauth_listen,
            oauth::oauth_cancel,
            tray::set_tray_tooltip,
            history::history_load,
            history::history_apply,
            history::history_delete,
            history::history_info,
            spotify_app::spotify_launch_hidden,
        ])
        .setup(|app| {
            // Listening history lives in the app's data folder (on Windows,
            // %APPDATA%\<identifier>\listening-history.sqlite3). Opened on first use.
            let dir = app.path().app_data_dir()?;
            app.state::<history::HistoryDb>()
                .set_path(dir.join(history::FILE_NAME));
            tray::create(app.handle())?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Statsify");
}
