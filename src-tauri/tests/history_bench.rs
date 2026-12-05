//! Time and peak heap of the history commands on a large history, called through the IPC
//! layer (mock runtime) with the argument shapes the UI sends. A benchmark, not part of the
//! normal run:
//!
//!     cargo test --release --test history_bench -- --ignored --nocapture
//!
//! CPU time (Linux) is the process's, all threads, so it holds up better than wall time on a
//! busy machine. The heap figures count Rust's allocations only, not SQLite's page cache.

mod common;

use std::alloc::{GlobalAlloc, Layout, System};
use std::sync::atomic::{AtomicUsize, Ordering::Relaxed};
use std::time::Instant;

use common::{invoke_request, open_main, APP_ORIGIN};
use spotify_stats_lib::history::{self, HistoryDb};
use tauri::ipc::InvokeResponseBody;
use tauri::test::{get_ipc_response, mock_builder, mock_context, noop_assets, MockRuntime};
use tauri::webview::InvokeRequest;
use tauri::WebviewWindow;

/// The system allocator, counting live and peak bytes.
struct Counting;
static LIVE: AtomicUsize = AtomicUsize::new(0);
static PEAK: AtomicUsize = AtomicUsize::new(0);

fn grew(by: usize) {
    let live = LIVE.fetch_add(by, Relaxed) + by;
    PEAK.fetch_max(live, Relaxed);
}

// SAFETY: every call is passed straight to the system allocator; the counters are only read.
unsafe impl GlobalAlloc for Counting {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        let p = System.alloc(layout);
        if !p.is_null() {
            grew(layout.size());
        }
        p
    }
    unsafe fn alloc_zeroed(&self, layout: Layout) -> *mut u8 {
        let p = System.alloc_zeroed(layout);
        if !p.is_null() {
            grew(layout.size());
        }
        p
    }
    unsafe fn dealloc(&self, p: *mut u8, layout: Layout) {
        System.dealloc(p, layout);
        LIVE.fetch_sub(layout.size(), Relaxed);
    }
    unsafe fn realloc(&self, p: *mut u8, layout: Layout, new: usize) -> *mut u8 {
        let q = System.realloc(p, layout, new);
        if !q.is_null() {
            if new > layout.size() {
                grew(new - layout.size());
            } else {
                LIVE.fetch_sub(layout.size() - new, Relaxed);
            }
        }
        q
    }
}

#[global_allocator]
static ALLOC: Counting = Counting;

/// CPU time this process has used, in ms (user and system, every thread; 10 ms steps).
fn cpu_ms() -> Option<f64> {
    let stat = std::fs::read_to_string("/proc/self/stat").ok()?;
    let fields: Vec<&str> = stat[stat.rfind(')')? + 2..].split(' ').collect();
    let ticks: f64 = fields[11].parse::<f64>().ok()? + fields[12].parse::<f64>().ok()?;
    Some(ticks * 10.0)
}

/// Run `f` `times` times and print the time each took on average (wall and CPU) and the most
/// heap one held beyond what was live before.
fn measure<T>(label: &str, times: u32, mut f: impl FnMut() -> T) -> T {
    let before = LIVE.load(Relaxed);
    PEAK.store(before, Relaxed);
    let cpu = cpu_ms();
    let started = Instant::now();
    let mut out = f();
    for _ in 1..times {
        out = f();
    }
    let wall = started.elapsed().as_secs_f64() * 1e3 / f64::from(times);
    let cpu = cpu_ms()
        .zip(cpu)
        .map(|(after, before)| format!("   cpu {:>7.0} ms", (after - before) / f64::from(times)))
        .unwrap_or_default();
    let peak = PEAK.load(Relaxed).saturating_sub(before) as f64 / 1e6;
    println!("{label:<40} {wall:>8.1} ms{cpu}   heap +{peak:>5.1} MB");
    out
}

const PLAYS: usize = 200_000;
const SONGS: usize = 20_000;
const T0: f64 = 1_600_000_000_000.0;

/// A play as `allRows` in app/history/diff.ts sends it; `variant` renames every song.
fn row(i: usize, variant: usize) -> serde_json::Value {
    let s = (i * 7919) % SONGS;
    let country = ["GB", "US", "DE", "FR", "SE"][i % 5];
    serde_json::json!([
        T0 + (i as f64) * 120_000.0,
        (i * 37 % 240_000) as f64,
        format!("Song number {s} (Remastered 2011) {variant}"),
        format!("Artist {}", s % 3_000),
        format!("Album {}", s % 6_000),
        format!("spotify:track:{s:022}"),
        (i % 64) as u8,
        format!("Android OS 1{} API 3{}", i % 7, i % 5),
        country,
        format!("https://i.scdn.co/image/ab67616d0000b273{s:024}"),
        180_000 + (s % 60_000) as u64
    ])
}

fn apply_request(
    replace: bool,
    insert: Vec<serde_json::Value>,
    delete: Vec<serde_json::Value>,
) -> InvokeRequest {
    change_request(serde_json::json!({ "replace": replace, "insert": insert, "delete": delete }))
}

/// `history_apply` with these fields of `change`, and the meta every save carries.
fn change_request(mut change: serde_json::Value) -> InvokeRequest {
    change["meta"] = serde_json::json!({ "sources": [{ "kind": "extended", "label": "Extended streaming history", "plays": PLAYS, "importedAt": 1 }],
        "podcastMs": 0, "podcastPlays": 0, "updatedAt": 1_700_000_000_000.0 });
    let body = serde_json::json!({ "owner": "me", "change": change });
    invoke_request(APP_ORIGIN, "history_apply", body)
}

/// A whole history as the UI saves it (`sqliteSave`): 50k-play parts staged, and the last one
/// sent with the save that swaps them all in.
fn save_requests(variant: usize) -> Vec<InvokeRequest> {
    let rows: Vec<serde_json::Value> = (0..PLAYS).map(|i| row(i, variant)).collect();
    let chunks: Vec<&[serde_json::Value]> = rows.chunks(50_000).collect();
    let (last, staged) = chunks.split_last().unwrap();
    let id = format!("rewrite-{variant}");
    let mut requests: Vec<InvokeRequest> = staged
        .iter()
        .enumerate()
        .map(|(k, chunk)| {
            let body = serde_json::json!({ "owner": "me", "stage": { "id": id, "first": k == 0, "insert": chunk } });
            invoke_request(APP_ORIGIN, "history_stage", body)
        })
        .collect();
    let plays = PLAYS - last.len();
    requests.push(change_request(serde_json::json!({
        "replace": true, "insert": last, "delete": [], "staged": { "id": id, "plays": plays }
    })));
    requests
}

fn send(webview: &WebviewWindow<MockRuntime>, request: InvokeRequest) -> InvokeResponseBody {
    get_ipc_response(webview, request).unwrap()
}

fn load(webview: &WebviewWindow<MockRuntime>) -> usize {
    let request = invoke_request(
        APP_ORIGIN,
        "history_load",
        serde_json::json!({ "owner": "me" }),
    );
    match send(webview, request) {
        InvokeResponseBody::Raw(bytes) => bytes.len(),
        other => panic!("expected a binary answer, got {other:?}"),
    }
}

#[test]
#[ignore = "a benchmark: run with --release --ignored --nocapture"]
fn large_history() {
    let dir = std::env::temp_dir().join(format!("ss-bench-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let db = HistoryDb::new();
    db.set_path(dir.join(history::FILE_NAME));
    let (_app, webview) = open_main(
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
    );

    // Requests are built beforehand and handed over whole, so only the command is measured.
    let mut first = Some(save_requests(0));
    measure("first save: 200k plays, 20k songs", 1, || {
        for request in first.take().unwrap() {
            send(&webview, request);
        }
    });
    let bytes = measure("load 200k plays (average of 5)", 5, || load(&webview));
    println!("  {} KB sent to the UI", bytes / 1024);
    let sync: Vec<_> = (PLAYS..PLAYS + 50).map(|i| row(i, 0)).collect();
    let mut sync = Some(apply_request(false, sync, vec![]));
    measure("sync: 50 new plays", 1, || {
        send(&webview, sync.take().unwrap())
    });
    // An import replacing 5,000 plays with plays of other songs.
    let mut import = Some(apply_request(
        false,
        (0..5_000).map(|i| row(i, 1)).collect(),
        (0..5_000).map(|i| row(i, 0)).collect(),
    ));
    measure("import: 5k plays replaced", 1, || {
        send(&webview, import.take().unwrap())
    });
    // What the UI does after a save failed: rewrite everything. Here every song is renamed, so
    // the old ones are dropped.
    let mut rewrite = Some(save_requests(2));
    measure("full rewrite of an existing history", 1, || {
        for request in rewrite.take().unwrap() {
            send(&webview, request);
        }
    });
    let info = send(
        &webview,
        invoke_request(APP_ORIGIN, "history_info", serde_json::json!({})),
    );
    let info: serde_json::Value = info.deserialize().unwrap();
    println!(
        "  database and log: {} KB",
        info["bytes"].as_u64().unwrap() / 1024
    );
    measure("erase the account", 1, || {
        send(
            &webview,
            invoke_request(
                APP_ORIGIN,
                "history_delete",
                serde_json::json!({ "owner": "me" }),
            ),
        )
    });
    std::fs::remove_dir_all(&dir).ok();
}
