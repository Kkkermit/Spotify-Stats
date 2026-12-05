//! The history commands called through Tauri's IPC layer (mock runtime), with the exact
//! argument shapes the UI sends (`app/history/sqlite.ts`).

mod common;

use std::path::Path;

use common::{invoke_request, open_main, APP_ORIGIN};
use spotify_stats_lib::history::{self, HistoryDb};
use tauri::ipc::{InvokeResponse, InvokeResponseBody};
use tauri::test::{get_ipc_response, mock_builder, mock_context, noop_assets, MockRuntime};
use tauri::webview::InvokeRequest;
use tauri::{App, Manager, WebviewWindow};

fn request(cmd: &str, body: serde_json::Value) -> InvokeRequest {
    invoke_request(APP_ORIGIN, cmd, body)
}

/// An app with the history commands, like `run()` registers them, storing into `dir`.
fn history_app(dir: &Path) -> (App<MockRuntime>, WebviewWindow<MockRuntime>) {
    let db = HistoryDb::new();
    db.set_path(dir.join(history::FILE_NAME));
    open_main(
        mock_builder()
            .manage(db)
            .invoke_handler(tauri::generate_handler![
                history::history_load,
                history::history_apply,
                history::history_stage,
                history::history_delete,
                history::history_info
            ]),
        mock_context(noop_assets()),
    )
}

#[test]
fn ui_saves_and_loads_history_through_ipc() {
    let dir = std::env::temp_dir().join(format!("ss-ipc-{}", std::process::id()));
    let (_app, webview) = history_app(&dir);

    // A page from anywhere else can't touch the history.
    let remote = get_ipc_response(
        &webview,
        invoke_request(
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
    let (_app, webview) = history_app(&dir);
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

/// A fresh folder for one test's database, removed afterwards.
struct TempDir(std::path::PathBuf);

impl TempDir {
    fn new(tag: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("ss-ipc-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        TempDir(dir)
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// A play as `PlayRow` in app/history/diff.ts.
fn play(ended_at: f64, name: &str) -> serde_json::Value {
    serde_json::json!([ended_at, 180_000, name, "Artist", "Album", null, 0, null, null, null, null])
}

fn apply(
    webview: &WebviewWindow<MockRuntime>,
    replace: bool,
    insert: Vec<serde_json::Value>,
    delete: Vec<serde_json::Value>,
) -> Result<u64, String> {
    let body = serde_json::json!({ "owner": "me", "change": { "replace": replace, "insert": insert, "delete": delete,
        "meta": { "sources": [], "podcastMs": 0, "podcastPlays": 0, "updatedAt": 1 } } });
    get_ipc_response(webview, request("history_apply", body))
        .map(|answer| answer.deserialize::<u64>().unwrap())
        .map_err(|err| err.to_string())
}

fn load(webview: &WebviewWindow<MockRuntime>) -> Result<Vec<u8>, String> {
    let answer = get_ipc_response(
        webview,
        request("history_load", serde_json::json!({ "owner": "me" })),
    );
    match answer.map_err(|err| err.to_string())? {
        InvokeResponseBody::Raw(bytes) => Ok(bytes),
        other => panic!("expected a binary answer, got {other:?}"),
    }
}

/// The header of a `history_load` answer.
fn header(blob: &[u8]) -> serde_json::Value {
    let len = u32::from_le_bytes(blob[4..8].try_into().unwrap()) as usize;
    serde_json::from_slice(&blob[8..8 + len]).unwrap()
}

const T0: f64 = 1_700_000_000_000.0;

#[test]
fn hostile_saves_are_refused_or_clipped() {
    let dir = TempDir::new("hostile");
    let (_app, webview) = history_app(&dir.0);
    // A megabyte-long name is stored clipped to 300 bytes, between characters.
    let long = "é".repeat(500_000);
    assert_eq!(apply(&webview, true, vec![play(T0, &long)], vec![]), Ok(1));
    let stored = header(&load(&webview).unwrap())["tracks"][0][0]
        .as_str()
        .unwrap()
        .to_string();
    assert_eq!(stored, "é".repeat(150));

    let refused = [
        // Before 2006, far in the future, beyond what a number can be.
        play(1_000.0, "old"),
        play(T0 * 10.0, "future"),
        play(1e300, "huge"),
        play(-T0, "negative"),
        // Impossible lengths and flags.
        serde_json::json!([T0, -1, "s", "a", "b", null, 0, null, null, null, null]),
        serde_json::json!([T0, 1e12, "s", "a", "b", null, 0, null, null, null, null]),
        serde_json::json!([T0, 1, "s", "a", "b", null, 256, null, null, null, null]),
        serde_json::json!([T0, 1, "s", "a", "b", null, -1, null, null, null, null]),
        // Wrong shapes.
        serde_json::json!([T0, 1, "s", "a"]),
        serde_json::json!([T0, 1, 5, "a", "b", null, 0, null, null, null, null]),
        serde_json::json!({ "endedAt": T0 }),
        serde_json::json!(null),
    ];
    for bad in refused {
        let plays = vec![play(T0 + 1.0, "ok"), bad.clone()];
        assert!(
            apply(&webview, false, plays, vec![]).is_err(),
            "{bad} was accepted"
        );
    }
    for owner in [
        serde_json::json!(""),
        serde_json::json!("x".repeat(129)),
        serde_json::json!("me\u{0}"),
        serde_json::json!(5),
    ] {
        let body = serde_json::json!({ "owner": owner });
        assert!(get_ipc_response(&webview, request("history_load", body.clone())).is_err());
        assert!(get_ipc_response(&webview, request("history_delete", body)).is_err());
    }
    // Nothing of the refused saves was written.
    assert_eq!(header(&load(&webview).unwrap())["n"], 1);
    // Deleting plays that were never saved, even impossible ones, changes nothing.
    let never = vec![play(1e300, "never"), play(-1.0, "never")];
    assert_eq!(apply(&webview, false, vec![], never), Ok(1));
}

/// The UI saves, loads and erases from several places at once (a sync while an import is
/// saving, say). Each command runs whole, one at a time.
#[test]
fn concurrent_commands_run_one_at_a_time() {
    let dir = TempDir::new("concurrent");
    let (_app, webview) = history_app(&dir.0);
    assert_eq!(apply(&webview, true, vec![], vec![]), Ok(0));
    let savers: Vec<_> = (0..8)
        .map(|t| {
            let webview = webview.clone();
            std::thread::spawn(move || {
                for k in 0..10 {
                    let at = T0 + f64::from(t * 1_000 + k);
                    let plays = (0..10)
                        .map(|i| play(at + f64::from(i) * 0.1, "s"))
                        .collect();
                    apply(&webview, false, plays, vec![]).unwrap();
                    load(&webview).unwrap();
                }
            })
        })
        .collect();
    for saver in savers {
        saver.join().unwrap();
    }
    assert_eq!(header(&load(&webview).unwrap())["n"], 800);

    // An erase racing saves: afterwards only plays saved after it remain.
    let eraser = {
        let webview = webview.clone();
        std::thread::spawn(move || {
            get_ipc_response(
                &webview,
                request("history_delete", serde_json::json!({ "owner": "me" })),
            )
            .unwrap();
        })
    };
    for k in 0..5 {
        apply(
            &webview,
            false,
            vec![play(T0 + f64::from(k), "late")],
            vec![],
        )
        .unwrap();
    }
    eraser.join().unwrap();
    let left = match load(&webview).unwrap() {
        blob if blob.is_empty() => 0,
        blob => header(&blob)["n"].as_u64().unwrap(),
    };
    assert!(left <= 5, "{left} plays survived the erase");
}

fn stage(
    webview: &WebviewWindow<MockRuntime>,
    id: &str,
    first: bool,
    insert: Vec<serde_json::Value>,
) -> Result<u64, String> {
    let body = serde_json::json!({ "owner": "me", "stage": { "id": id, "first": first, "insert": insert } });
    get_ipc_response(webview, request("history_stage", body))
        .map(|answer| answer.deserialize::<u64>().unwrap())
        .map_err(|err| err.to_string())
}

/// `history_apply` with these fields of `change` and the meta every save carries.
fn save(
    webview: &WebviewWindow<MockRuntime>,
    mut change: serde_json::Value,
) -> Result<u64, String> {
    change["meta"] =
        serde_json::json!({ "sources": [], "podcastMs": 0, "podcastPlays": 0, "updatedAt": 7 });
    let body = serde_json::json!({ "owner": "me", "change": change });
    get_ipc_response(webview, request("history_apply", body))
        .map(|answer| answer.deserialize::<u64>().unwrap())
        .map_err(|err| err.to_string())
}

fn plays(from: u32, n: u32) -> Vec<serde_json::Value> {
    (from..from + n)
        .map(|i| play(T0 + f64::from(i), &format!("song {}", i % 9)))
        .collect()
}

/// A history too large for one message is sent as staged parts and a last save that swaps
/// them in (`sqliteSave`). The app ending between parts (here the database closed, as when it
/// quits) leaves the stored history whole, and the unfinished rewrite can't be finished.
#[test]
fn a_rewrite_in_parts_survives_the_app_ending_between_parts() {
    let dir = TempDir::new("staged");
    let (app, webview) = history_app(&dir.0);
    assert_eq!(apply(&webview, true, plays(0, 20), vec![]), Ok(20));

    assert_eq!(stage(&webview, "r1", true, plays(1_000, 50)), Ok(50));
    assert_eq!(stage(&webview, "r1", false, plays(2_000, 50)), Ok(100));
    app.state::<HistoryDb>().close();
    assert_eq!(
        header(&load(&webview).unwrap())["n"],
        20,
        "the history is as it was"
    );
    let finish = serde_json::json!({ "replace": true, "insert": plays(3_000, 5), "delete": [],
        "staged": { "id": "r1", "plays": 100 } });
    let err = save(&webview, finish).unwrap_err();
    assert!(err.contains("interrupted"), "{err}");
    assert_eq!(header(&load(&webview).unwrap())["n"], 20);

    assert_eq!(stage(&webview, "r2", true, plays(1_000, 50)), Ok(50));
    assert_eq!(stage(&webview, "r2", false, plays(2_000, 50)), Ok(100));
    let finish = serde_json::json!({ "replace": true, "insert": plays(3_000, 5), "delete": [],
        "staged": { "id": "r2", "plays": 100 } });
    assert_eq!(save(&webview, finish), Ok(105));
    let blob = load(&webview).unwrap();
    assert_eq!(header(&blob)["n"], 105);
    let first = f64::from_le_bytes(blob[8 + header_len(&blob)..][..8].try_into().unwrap());
    assert_eq!(first, T0 + 1_000.0, "the old plays are gone");
}

fn header_len(blob: &[u8]) -> usize {
    u32::from_le_bytes(blob[4..8].try_into().unwrap()) as usize
}

/// An incremental save carries the play count and save time of the history it was computed
/// from; the database refuses it with "history_changed" when it holds something else, and the
/// UI reads the history again (`HistoryChangedError`).
#[test]
fn a_difference_computed_from_another_history_is_refused() {
    let dir = TempDir::new("expect");
    let (_app, webview) = history_app(&dir.0);
    assert_eq!(
        save(
            &webview,
            serde_json::json!({ "replace": true, "insert": plays(0, 3), "delete": [] })
        ),
        Ok(3)
    );
    let stale = serde_json::json!({ "replace": false, "insert": plays(10, 1), "delete": [],
        "expect": { "plays": 2, "updatedAt": 7 } });
    // Errors cross the bridge as JSON strings.
    let changed = serde_json::json!(history::CHANGED).to_string();
    assert_eq!(save(&webview, stale), Err(changed));
    let fresh = serde_json::json!({ "replace": false, "insert": plays(10, 1), "delete": [],
        "expect": { "plays": 3, "updatedAt": 7 } });
    assert_eq!(save(&webview, fresh), Ok(4));
}

/// A file that isn't a database is reported in words and never written to: the UI then
/// stops saving rather than replace the user's file with a new history.
#[test]
fn a_damaged_file_is_refused_and_left_alone() {
    let dir = TempDir::new("damaged");
    let path = dir.0.join(history::FILE_NAME);
    let garbage = b"definitely not a database, but someone's precious file".repeat(100);
    std::fs::write(&path, &garbage).unwrap();
    let (_app, webview) = history_app(&dir.0);
    let err = load(&webview).unwrap_err();
    assert!(
        err.contains("The history database file is damaged"),
        "{err}"
    );
    assert!(apply(&webview, true, vec![play(T0, "new")], vec![]).is_err());
    let erase = request("history_delete", serde_json::json!({ "owner": "me" }));
    assert!(get_ipc_response(&webview, erase).is_err());
    assert_eq!(std::fs::read(&path).unwrap(), garbage);
}

/// A database cut short (a disk that filled up mid-copy, say) fails to load in words rather
/// than loading as an empty or partial history.
#[test]
fn a_truncated_file_does_not_load_as_a_shorter_history() {
    let dir = TempDir::new("truncated");
    let path = dir.0.join(history::FILE_NAME);
    let (app, webview) = history_app(&dir.0);
    let plays = (0..5_000)
        .map(|i| play(T0 + f64::from(i), &format!("song {}", i % 500)))
        .collect();
    assert_eq!(apply(&webview, true, plays, vec![]), Ok(5_000));
    // As the app quits: the log is folded into the file, which then holds everything.
    app.state::<HistoryDb>().close();
    assert!(!path.with_extension("sqlite3-wal").exists());
    let bytes = std::fs::read(&path).unwrap();
    std::fs::write(&path, &bytes[..bytes.len() / 2]).unwrap();
    match load(&webview) {
        Err(err) => assert!(err.contains("The history database"), "{err}"),
        Ok(blob) => panic!("loaded {} from half a file", header(&blob)["n"]),
    }
}

/// A damaged file put right while the app runs (a backup copied back over it): the next try
/// opens it, without a restart. An empty file is a new database: there was nothing in it to
/// keep.
#[test]
fn a_damaged_file_put_right_opens_without_a_restart() {
    let dir = TempDir::new("put-right");
    let path = dir.0.join(history::FILE_NAME);
    let (app, webview) = history_app(&dir.0);
    let all = plays(0, 3_000);
    assert_eq!(apply(&webview, true, all, vec![]), Ok(3_000));
    app.state::<HistoryDb>().close();
    let good = std::fs::read(&path).unwrap();
    for damage in [
        &good[..good.len() / 3],
        &b"not a database at all".repeat(50)[..],
    ] {
        std::fs::write(&path, damage).unwrap();
        let err = load(&webview).unwrap_err();
        assert!(err.contains("The history database"), "{err}");
        assert!(apply(&webview, false, plays(9_000, 1), vec![]).is_err());
        std::fs::write(&path, &good).unwrap();
        assert_eq!(header(&load(&webview).unwrap())["n"], 3_000);
        app.state::<HistoryDb>().close();
    }
    std::fs::write(&path, b"").unwrap();
    assert!(load(&webview).unwrap().is_empty());
    assert_eq!(apply(&webview, true, plays(0, 2), vec![]), Ok(2));
}
