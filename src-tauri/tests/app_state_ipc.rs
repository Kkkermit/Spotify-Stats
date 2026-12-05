//! The saved-state commands called through Tauri's IPC layer (mock runtime), with the exact
//! argument shapes the UI sends (`app/lib/keptState.ts`): what one run saves, the next reads.

mod common;

use std::path::Path;

use common::{invoke_request, open_main, APP_ORIGIN};
use spotify_stats_lib::app_state::{self, AppState};
use tauri::test::{get_ipc_response, mock_builder, mock_context, noop_assets, MockRuntime};
use tauri::{App, WebviewWindow};

/// An app with the saved-state commands, like `run()` registers them, keeping its file in `dir`.
fn app_in(dir: &Path) -> (App<MockRuntime>, WebviewWindow<MockRuntime>) {
    let state = AppState::new();
    state.set_path(dir.join(app_state::FILE_NAME));
    open_main(
        mock_builder()
            .manage(state)
            .invoke_handler(tauri::generate_handler![
                app_state::state_load,
                app_state::state_save
            ]),
        mock_context(noop_assets()),
    )
}

fn call(
    webview: &WebviewWindow<MockRuntime>,
    cmd: &str,
    body: serde_json::Value,
) -> Result<serde_json::Value, String> {
    get_ipc_response(webview, invoke_request(APP_ORIGIN, cmd, body))
        .map(|b| b.deserialize::<serde_json::Value>().unwrap())
        .map_err(|e| e.to_string())
}

#[test]
fn what_one_run_saves_the_next_one_reads() {
    let dir = std::env::temp_dir().join(format!("ss-state-ipc-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);

    {
        let (_app, webview) = app_in(&dir);
        assert_eq!(
            call(&webview, "state_load", serde_json::json!({})).unwrap(),
            serde_json::json!({ "generation": 0, "entries": {} })
        );
        // The first start of a version that keeps the state copies what localStorage holds.
        let generation = call(
            &webview,
            "state_save",
            serde_json::json!({ "changes": {
                "ss.settings": "{\"state\":{\"theme\":\"oled\",\"clientId\":\"abc\"},\"version\":2}",
                "ss.auth": "{\"refreshToken\":\"r1\"}",
            } }),
        )
        .unwrap();
        assert_eq!(generation, serde_json::json!(1));
        // A refresh rotates the token; signing out of the demo removes its key.
        call(
            &webview,
            "state_save",
            serde_json::json!({ "changes": { "ss.auth": "{\"refreshToken\":\"r2\"}", "ss.demo": null } }),
        )
        .unwrap();
        // A page from anywhere else can neither read nor write it.
        for (cmd, body) in [
            ("state_load", serde_json::json!({})),
            (
                "state_save",
                serde_json::json!({ "changes": { "ss.auth": null } }),
            ),
        ] {
            assert!(
                get_ipc_response(&webview, invoke_request("https://evil.example", cmd, body))
                    .is_err()
            );
        }
        // Keys that aren't Statsify's are refused, and nothing of the call is written.
        let refused = call(
            &webview,
            "state_save",
            serde_json::json!({ "changes": { "ss.auth": null, "__proto__": "x" } }),
        )
        .unwrap_err();
        assert!(refused.contains("not a Statsify setting"), "{refused}");
    }

    // The app restarts (the WebView's storage may be gone): the file has the latest of everything.
    let (_app, webview) = app_in(&dir);
    assert_eq!(
        call(&webview, "state_load", serde_json::json!({})).unwrap(),
        serde_json::json!({ "generation": 2, "entries": {
            "ss.auth": "{\"refreshToken\":\"r2\"}",
            "ss.demo": null,
            "ss.settings": "{\"state\":{\"theme\":\"oled\",\"clientId\":\"abc\"},\"version\":2}",
        } })
    );
    let _ = std::fs::remove_dir_all(&dir);
}
