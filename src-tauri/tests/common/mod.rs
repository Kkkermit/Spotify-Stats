//! Shared by the IPC tests: a mock app with its "main" window, and requests shaped like the
//! UI's `invoke` calls.

use tauri::ipc::{CallbackFn, InvokeBody};
use tauri::test::{MockRuntime, INVOKE_KEY};
use tauri::webview::InvokeRequest;
use tauri::{App, WebviewWindow, WebviewWindowBuilder};

/// The app's own origin (on Windows it is http://tauri.localhost).
pub const APP_ORIGIN: &str = "tauri://localhost";

/// Build the app and open its "main" window, the one the capabilities grant.
pub fn open_main(
    builder: tauri::Builder<MockRuntime>,
    context: tauri::Context<MockRuntime>,
) -> (App<MockRuntime>, WebviewWindow<MockRuntime>) {
    let app = builder.build(context).expect("app builds");
    let webview = WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .unwrap();
    (app, webview)
}

/// `invoke(cmd, body)` from a page at `origin`.
pub fn invoke_request(origin: &str, cmd: &str, body: serde_json::Value) -> InvokeRequest {
    InvokeRequest {
        cmd: cmd.into(),
        callback: CallbackFn(0),
        error: CallbackFn(1),
        url: origin.parse().unwrap(),
        body: InvokeBody::Json(body),
        headers: Default::default(),
        invoke_key: INVOKE_KEY.to_string(),
    }
}
