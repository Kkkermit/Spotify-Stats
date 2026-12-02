//! `window_set_material` called through Tauri's IPC layer (mock runtime) with the shipped
//! capabilities and the exact arguments `desktopMaterialWindow()` in `app/lib/platform.ts` sends:
//! `{ material: "none" | "acrylic" | "mica", reassert }`. Anything else is refused before it
//! reaches the window. (What the command does to a real window is Windows-only; its steps are
//! unit-tested in `src/window_material.rs`.)

mod common;

use common::{invoke_request, open_main, APP_ORIGIN};
use tauri::test::{get_ipc_response, mock_builder, noop_assets, MockRuntime};
use tauri::WebviewWindow;

fn app() -> (tauri::App<MockRuntime>, WebviewWindow<MockRuntime>) {
    let context: tauri::Context<MockRuntime> =
        tauri::generate_context!(test = true, assets = noop_assets());
    open_main(spotify_stats_lib::with_commands(mock_builder()), context)
}

fn call(
    webview: &WebviewWindow<MockRuntime>,
    args: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let request = invoke_request(APP_ORIGIN, "window_set_material", args);
    get_ipc_response(webview, request)
        .map(|body| body.deserialize().unwrap())
        .map_err(|err| err.to_string())
}

#[test]
fn accepts_every_material_the_ui_sends_and_reasserts() {
    let (_app, webview) = app();
    // Startup, switching, re-asserting, switching back and off: the order the UI can send them.
    for (material, reassert) in [
        ("none", false),
        ("acrylic", false),
        ("acrylic", true),
        ("mica", false),
        ("mica", true),
        ("acrylic", false),
        ("none", false),
        ("none", true),
    ] {
        let answer = call(
            &webview,
            serde_json::json!({ "material": material, "reassert": reassert }),
        );
        assert_eq!(
            answer,
            Ok(serde_json::Value::Null),
            "{material}, reassert {reassert}"
        );
    }
}

#[test]
fn refuses_anything_else() {
    let (_app, webview) = app();
    for args in [
        // The blur stand-in the UI no longer asks for, and other window-vibrancy effects.
        serde_json::json!({ "material": "blur", "reassert": false }),
        serde_json::json!({ "material": "tabbed", "reassert": false }),
        serde_json::json!({ "material": "Acrylic", "reassert": false }),
        serde_json::json!({ "material": 3, "reassert": false }),
        serde_json::json!({ "material": null, "reassert": false }),
        serde_json::json!({ "material": "acrylic" }),
        serde_json::json!({ "material": "acrylic", "reassert": "yes" }),
        serde_json::json!({}),
    ] {
        assert!(call(&webview, args.clone()).is_err(), "{args} was accepted");
    }
}
