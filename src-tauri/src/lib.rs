//! Statsify desktop shell.
//!
//! The UI is the same React app as the web build, rendered by the system WebView
//! (WebView2 on Windows, WKWebView on macOS, WebKitGTK on Linux). Rust owns everything the
//! browser sandbox cannot do well: the OAuth loopback listener, the tray icon with playback
//! shortcuts, single-instance handling, window state, the listening-history database (SQLite),
//! starting the Spotify app hidden when there's nothing to play on, and the Windows material
//! behind the see-through window.

pub mod history;
mod oauth;
pub mod spotify_app;
mod tray;
pub mod window_material;

use tauri::{Manager, Runtime};

/// Bring the main window to the front (the tray, a second launch, a finished sign-in).
pub(crate) fn show_main_window<R: Runtime>(app: &tauri::AppHandle<R>) {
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
fn app_info<R: Runtime>(app: tauri::AppHandle<R>) -> AppInfo {
    AppInfo {
        version: app.package_info().version.to_string(),
        os: std::env::consts::OS,
        arch: std::env::consts::ARCH,
    }
}

/// Open the WebView's developer tools (right-click → Developer tools, or F12). It only shows
/// the user's own app to the user; nothing is exposed to anyone else.
#[tauri::command]
fn open_devtools<R: Runtime>(window: tauri::WebviewWindow<R>) {
    window.open_devtools();
}

/// Every command the UI can call, with the state they use: the one list `run()` and the IPC
/// tests share, so a test calls exactly what the app registers.
pub fn with_commands<R: Runtime>(builder: tauri::Builder<R>) -> tauri::Builder<R> {
    builder
        .manage(oauth::OAuthState::default())
        .manage(history::HistoryDb::new())
        .manage(window_material::MaterialState::default())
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
            window_material::window_set_material,
        ])
}

pub fn run() {
    let builder = tauri::Builder::default()
        // Must be registered first so a second launch focuses the running app instead.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main_window(app);
        }))
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_opener::init());
    with_commands(builder)
        .setup(|app| {
            // Listening history lives in the app's data folder (on Windows,
            // %APPDATA%\<identifier>\listening-history.sqlite3). Opened on first use.
            let dir = app.path().app_data_dir()?;
            app.state::<history::HistoryDb>()
                .set_path(dir.join(history::FILE_NAME));
            tray::create(app.handle())?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building Statsify")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                app.state::<history::HistoryDb>().close();
            }
        });
}
