//! The history commands called through Tauri's IPC layer (mock runtime), with the exact
//! argument shapes the UI sends (`app/history/sqlite.ts`).

use spotify_stats_lib::history::{self, HistoryDb};
use tauri::ipc::{CallbackFn, InvokeBody, InvokeResponse, InvokeResponseBody};
use tauri::test::{get_ipc_response, mock_builder, mock_context, noop_assets, INVOKE_KEY};
use tauri::webview::InvokeRequest;
use tauri::WebviewWindowBuilder;

/// The app's own origin (on Windows it is http://tauri.localhost).
const APP_ORIGIN: &str = "tauri://localhost";

fn request(cmd: &str, body: serde_json::Value) -> InvokeRequest {
    request_from(APP_ORIGIN, cmd, body)
}

fn request_from(origin: &str, cmd: &str, body: serde_json::Value) -> InvokeRequest {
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

#[test]
fn ui_saves_and_loads_history_through_ipc() {
    let dir = std::env::temp_dir().join(format!("ss-ipc-{}", std::process::id()));
    let db = HistoryDb::new();
    db.set_path(dir.join(history::FILE_NAME));
    let app = mock_builder()
        .manage(db)
        .invoke_handler(tauri::generate_handler![
            history::history_load,
            history::history_apply,
            history::history_delete,
            history::history_info
        ])
        .build(mock_context(noop_assets()))
        .expect("app builds");
    let webview = WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .unwrap();

    // A page from anywhere else can't touch the history.
    let remote = get_ipc_response(
        &webview,
        request_from(
            "https://evil.example",
            "history_load",
            serde_json::json!({ "owner": "me" }),
        ),
    );
    assert!(remote.is_err(), "remote origins must be rejected");

    // Nothing saved yet: an empty binary answer.
    let empty = get_ipc_response(
        &webview,
        request("history_load", serde_json::json!({ "owner": "me" })),
    )
    .unwrap();
    assert!(matches!(empty, InvokeResponseBody::Raw(ref b) if b.is_empty()));

    // Exactly what sqliteSave sends for a first save.
    let change = serde_json::json!({
        "owner": "me",
        "change": {
            "replace": true,
            "insert": [
                [1_700_000_000_000.0, 180_000, "Song", "Artist", "Album", "spotify:track:0000000000000000000001", 0, "windows", "GB", "https://i.scdn.co/image/a", 201_000],
                [1_700_000_060_000.0, 15_000, "Other", "Artist", "Album", null, 1, null, null, null, null]
            ],
            "delete": [],
            "meta": { "sources": [{ "kind": "api", "label": "Tracked by this app", "plays": 2, "importedAt": 1 }], "podcastMs": 0, "podcastPlays": 0, "updatedAt": 1_700_000_100_000.0 }
        }
    });
    let saved = get_ipc_response(&webview, request("history_apply", change)).unwrap();
    assert_eq!(saved.deserialize::<u64>().unwrap(), 2);

    let blob = match get_ipc_response(
        &webview,
        request("history_load", serde_json::json!({ "owner": "me" })),
    )
    .unwrap()
    {
        InvokeResponseBody::Raw(bytes) => bytes,
        other => panic!("expected a binary response, got {other:?}"),
    };
    assert_eq!(&blob[0..4], b"SSH1");
    let len = u32::from_le_bytes(blob[4..8].try_into().unwrap()) as usize;
    let header: serde_json::Value = serde_json::from_slice(&blob[8..8 + len]).unwrap();
    assert_eq!(header["n"], 2);
    assert_eq!(header["tracks"][0][4], "https://i.scdn.co/image/a");
    assert_eq!(blob.len(), 8 + len + 2 * 19);

    let info = get_ipc_response(&webview, request("history_info", serde_json::json!({}))).unwrap();
    let info: serde_json::Value = info.deserialize().unwrap();
    assert_eq!(info["plays"], 2);
    assert!(info["path"].as_str().unwrap().ends_with(history::FILE_NAME));
    assert!(info["bytes"].as_u64().unwrap() > 0);

    // Malformed input is an error, not a crash.
    let bad = get_ipc_response(
        &webview,
        request(
            "history_apply",
            serde_json::json!({ "owner": "me", "change": { "replace": "yes" } }),
        ),
    );
    assert!(bad.is_err());

    get_ipc_response(
        &webview,
        request("history_delete", serde_json::json!({ "owner": "me" })),
    )
    .unwrap();
    let gone = get_ipc_response(
        &webview,
        request("history_load", serde_json::json!({ "owner": "me" })),
    )
    .unwrap();
    assert!(matches!(gone, InvokeResponseBody::Raw(ref b) if b.is_empty()));
    std::fs::remove_dir_all(&dir).ok();
}

/// In the app, IPC messages arrive on the main thread, and a plain (sync) command answers right
/// there, freezing the window while it works. A first import or erasing history can take
/// seconds, so every history command must answer from a worker thread instead.
#[test]
fn history_commands_answer_off_the_calling_thread() {
    let dir = std::env::temp_dir().join(format!("ss-ipc-thread-{}", std::process::id()));
    let db = HistoryDb::new();
    db.set_path(dir.join(history::FILE_NAME));
    let app = mock_builder()
        .manage(db)
        .invoke_handler(tauri::generate_handler![
            history::history_load,
            history::history_apply,
            history::history_delete,
            history::history_info
        ])
        .build(mock_context(noop_assets()))
        .expect("app builds");
    let webview = WebviewWindowBuilder::new(&app, "main", Default::default())
        .build()
        .unwrap();
    let caller = std::thread::current().id();
    let calls = [
        ("history_info", serde_json::json!({})),
        ("history_load", serde_json::json!({ "owner": "me" })),
        (
            "history_apply",
            serde_json::json!({ "owner": "me", "change": { "replace": true, "insert": [], "delete": [],
                "meta": { "sources": [], "podcastMs": 0, "podcastPlays": 0, "updatedAt": 1 } } }),
        ),
        ("history_delete", serde_json::json!({ "owner": "me" })),
    ];
    for (cmd, body) in calls {
        let (tx, rx) = std::sync::mpsc::sync_channel(1);
        webview.clone().on_message(
            request(cmd, body),
            Box::new(move |_webview, _cmd, response, _callback, _error| {
                let ok = matches!(response, InvokeResponse::Ok(_));
                tx.send((std::thread::current().id(), ok)).unwrap();
            }),
        );
        let (answered_on, ok) = rx.recv().expect("the command answers");
        assert!(ok, "{cmd} failed");
        assert_ne!(answered_on, caller, "{cmd} ran on the calling thread");
    }
    std::fs::remove_dir_all(&dir).ok();
}
