//! The app killed in the middle of writing: Windows ends it at once when it shuts down or the
//! installer updates it, and a crash does the same. Each test runs a writer in a child process
//! (this test binary again, told so by an environment variable), kills it (SIGKILL on Linux and
//! macOS, TerminateProcess on Windows) at chosen moments, then checks what is on disk: an intact
//! file holding exactly what one of the writer's saves left, never part of a save.
//!
//! The writer notes each step it starts and finishes in a progress file, so after a kill the
//! state on disk must be the one after the last finished step, or after the step it was in.

mod common;

use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

use common::{invoke_request, open_main, APP_ORIGIN};
use spotify_stats_lib::app_state::{self, AppState, Entries};
use spotify_stats_lib::history::{self, HistoryDb};
use tauri::test::{get_ipc_response, mock_builder, mock_context, noop_assets, MockRuntime};
use tauri::{App, Manager, WebviewWindow};

/// Set in the child: the folder it writes in, and the first step it makes.
const CHILD_DIR: &str = "SS_KILL_TEST_DIR";
const CHILD_FROM: &str = "SS_KILL_TEST_FROM";

/// A fresh folder for one test's files, removed afterwards.
struct Folder(PathBuf);

impl Folder {
    fn new(tag: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("ss-kill-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        Folder(dir)
    }
}

impl Drop for Folder {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// A small deterministic random number generator (xorshift), for the kill timings.
struct Random(u64);

impl Random {
    fn below(&mut self, n: u64) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0 % n
    }
}

/// Run this same test in a child process as the writer, from step `from`.
fn spawn_writer(test: &str, dir: &Path, from: u64) -> Child {
    Command::new(std::env::current_exe().unwrap())
        .args(["--exact", test, "--nocapture", "--test-threads=1"])
        .env(CHILD_DIR, dir)
        .env(CHILD_FROM, from.to_string())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .unwrap()
}

/// The writer's notes so far: complete lines only (it may be killed half-way through one).
fn progress(dir: &Path) -> Vec<String> {
    let text = std::fs::read_to_string(dir.join("progress")).unwrap_or_default();
    let complete = text.rfind('\n').map_or("", |end| &text[..end]);
    complete
        .lines()
        .filter(|l| !l.is_empty())
        .map(String::from)
        .collect()
}

/// The last step the writer finished.
fn last_done(dir: &Path) -> Option<u64> {
    progress(dir)
        .iter()
        .rev()
        .find_map(|l| l.strip_prefix("done ").map(|n| n.parse().unwrap()))
}

/// Kill the writer the moment `path` exists: a file it writes for a moment only.
fn kill_on_sight(child: &mut Child, path: &Path) -> bool {
    let deadline = Instant::now() + Duration::from_secs(10);
    while !path.exists() {
        if Instant::now() > deadline || child.try_wait().unwrap().is_some() {
            child.kill().unwrap();
            child.wait().unwrap();
            return false;
        }
    }
    child.kill().unwrap();
    child.wait().unwrap();
    true
}

/// Wait until a note satisfies `pick` (the moment to kill), then wait `then` more and kill.
fn kill_when(child: &mut Child, dir: &Path, pick: impl Fn(&str) -> bool, then: Duration) {
    let deadline = Instant::now() + Duration::from_secs(60);
    while !progress(dir).iter().any(|l| pick(l)) {
        assert!(Instant::now() < deadline, "the writer never got there");
        assert!(
            child.try_wait().unwrap().is_none(),
            "the writer stopped by itself"
        );
        std::thread::sleep(Duration::from_millis(1));
    }
    std::thread::sleep(then);
    child.kill().unwrap();
    child.wait().unwrap();
}

/// The progress file, opened for the writer's notes.
fn notes(dir: &Path) -> impl FnMut(String) {
    let mut file = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(dir.join("progress"))
        .unwrap();
    move |line| {
        // One write per note: a kill leaves whole notes, or an unfinished last line.
        file.write_all(format!("{line}\n").as_bytes()).unwrap();
    }
}

// ---------------------------------------------------------------------------------------------
// Listening history
// ---------------------------------------------------------------------------------------------

const T0: i64 = 1_500_000_000_000;
/// Each step's plays start this far after the previous step's.
const STRIDE: i64 = 100_000_000;
const OTHER: &str = "someone-else";

#[derive(Clone, Copy, Debug, PartialEq)]
enum Kind {
    /// A whole new history, staged in parts and swapped in by the last.
    Rewrite,
    /// New plays added.
    Add,
    /// Some plays replaced by others.
    Swap,
    /// The account erased (and the file compacted with VACUUM).
    Erase,
}

fn kind(step: u64) -> Kind {
    match step % 6 {
        1 | 4 => Kind::Rewrite,
        2 | 5 => Kind::Add,
        3 => Kind::Swap,
        _ => Kind::Erase,
    }
}

/// A play as the test knows it: when it ended, and its song.
type Play = (i64, String);

/// What the account holds after `step` (nothing before the first).
fn state(step: u64) -> Vec<Play> {
    let mut plays: Vec<Play> = Vec::new();
    for s in 1..=step {
        let base = T0 + s as i64 * STRIDE;
        match kind(s) {
            Kind::Rewrite => {
                let n = 1_500 + (s * 7_919) % 4_000;
                plays = (0..n as i64)
                    .map(|i| (base + i * 1_000, format!("rewrite {s} song {}", i % 250)))
                    .collect();
            }
            Kind::Add => plays
                .extend((0..300).map(|i| (base + i * 1_000, format!("added {s} song {}", i % 30)))),
            Kind::Swap => {
                plays.sort();
                plays.drain(..plays.len().min(100));
                plays.extend((0..100).map(|i| (base + i * 1_000, format!("swapped {s} song {i}"))));
            }
            Kind::Erase => plays.clear(),
        }
    }
    plays.sort();
    plays
}

/// A play as the UI sends it (`PlayRow` in app/history/diff.ts).
fn row(play: &Play) -> serde_json::Value {
    serde_json::json!([
        play.0 as f64,
        180_000,
        play.1,
        "Artist",
        "Album",
        null,
        0,
        "windows",
        "GB",
        null,
        201_000
    ])
}

/// `a` without the plays of `b` (as multisets).
fn minus(a: &[Play], b: &[Play]) -> Vec<Play> {
    let mut left: HashMap<&Play, usize> = HashMap::new();
    for p in b {
        *left.entry(p).or_default() += 1;
    }
    a.iter()
        .filter(|p| match left.get_mut(p) {
            Some(n) if *n > 0 => {
                *n -= 1;
                false
            }
            _ => true,
        })
        .cloned()
        .collect()
}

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

fn call(webview: &WebviewWindow<MockRuntime>, cmd: &str, body: serde_json::Value) {
    if let Err(err) = get_ipc_response(webview, invoke_request(APP_ORIGIN, cmd, body)) {
        panic!("{cmd} failed: {err}");
    }
}

fn meta(step: u64) -> serde_json::Value {
    serde_json::json!({ "sources": [{ "kind": "api", "plays": step }], "podcastMs": 0, "podcastPlays": 0, "updatedAt": T0 + step as i64 })
}

/// The writer: every step from `from` on, the way the UI sends them, until it is killed.
fn history_writer(dir: &Path, from: u64) {
    let (_app, webview) = history_app(dir);
    let mut note = notes(dir);
    // Bounded only so the loop has an end: the writer is killed long before.
    for step in from..=u64::MAX {
        let (before, after) = (state(step - 1), state(step));
        note(format!("begin {step}"));
        match kind(step) {
            Kind::Rewrite => {
                let rows: Vec<serde_json::Value> = after.iter().map(row).collect();
                let parts: Vec<&[serde_json::Value]> = rows.chunks(500).collect();
                let (last, staged) = parts.split_last().unwrap();
                let id = format!("rewrite {step}");
                for (j, part) in staged.iter().enumerate() {
                    let body = serde_json::json!({ "owner": "me", "stage": { "id": id, "first": j == 0, "insert": part } });
                    call(&webview, "history_stage", body);
                    note(format!("part {step} {j}"));
                }
                let staged_plays = rows.len() - last.len();
                let change = serde_json::json!({ "replace": true, "insert": last, "delete": [], "meta": meta(step),
                    "staged": { "id": id, "plays": staged_plays } });
                call(
                    &webview,
                    "history_apply",
                    serde_json::json!({ "owner": "me", "change": change }),
                );
            }
            Kind::Add | Kind::Swap => {
                let insert: Vec<_> = minus(&after, &before).iter().map(row).collect();
                let delete: Vec<_> = minus(&before, &after).iter().map(row).collect();
                let change = serde_json::json!({ "replace": false, "insert": insert, "delete": delete, "meta": meta(step),
                    "expect": { "plays": before.len(), "updatedAt": T0 + step as i64 - 1 } });
                call(
                    &webview,
                    "history_apply",
                    serde_json::json!({ "owner": "me", "change": change }),
                );
            }
            Kind::Erase => call(
                &webview,
                "history_delete",
                serde_json::json!({ "owner": "me" }),
            ),
        }
        note(format!("done {step}"));
    }
}

/// What the file holds for `owner`, read with SQLite itself, after checking the file is intact
/// and that every song is one some play refers to.
fn on_disk(path: &Path, owner: &str) -> Vec<Play> {
    let conn = rusqlite::Connection::open(path).unwrap();
    let integrity: String = conn
        .query_row("PRAGMA integrity_check", [], |r| r.get(0))
        .unwrap();
    assert_eq!(integrity, "ok");
    let orphans: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM songs WHERE id NOT IN (SELECT song_id FROM plays)",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(orphans, 0, "songs without plays");
    let mut stmt = conn
        .prepare(
            "SELECT p.ended_at, s.name FROM plays p JOIN songs s ON s.id = p.song_id
             WHERE p.owner = ?1 ORDER BY p.ended_at, s.name",
        )
        .unwrap();
    let plays = stmt
        .query_map([owner], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap()
        .collect::<Result<Vec<Play>, _>>()
        .unwrap();
    plays
}

/// Killed at every kind of step, and between the parts of a rewrite, many times over: the
/// history on disk is always exactly what a finished save left, the file is intact, the other
/// account is untouched, and the app opens it.
#[test]
fn history_survives_being_killed_mid_save() {
    if let Ok(dir) = std::env::var(CHILD_DIR) {
        let from = std::env::var(CHILD_FROM).unwrap().parse().unwrap();
        return history_writer(Path::new(&dir), from);
    }
    let folder = Folder::new("history");
    let path = folder.0.join(history::FILE_NAME);
    // Someone else's history in the same file, which nothing here may touch.
    let others: Vec<Play> = (0..400)
        .map(|i| {
            (
                T0 - 10_000_000 + i * 1_000,
                format!("other song {}", i % 40),
            )
        })
        .collect();
    {
        let (app, webview) = history_app(&folder.0);
        let change = serde_json::json!({ "replace": true, "insert": others.iter().map(row).collect::<Vec<_>>(),
            "delete": [], "meta": meta(0) });
        call(
            &webview,
            "history_apply",
            serde_json::json!({ "owner": OTHER, "change": change }),
        );
        app.state::<HistoryDb>().close();
    }
    let mut random = Random(0x5EED_0FC0_FFEE);
    let mut next = 1;
    let mut interrupted: HashMap<String, usize> = HashMap::new();
    for round in 0..40 {
        // Each round aims at another moment: between the parts of a rewrite, or early in a save
        // of each kind.
        let target = [
            Kind::Rewrite,
            Kind::Rewrite,
            Kind::Add,
            Kind::Swap,
            Kind::Erase,
        ][round % 5];
        let between_parts = round % 5 == 0;
        let mut child = spawn_writer("history_survives_being_killed_mid_save", &folder.0, next);
        let pick = |line: &str| {
            let mut words = line.split(' ');
            let (what, step) = (
                words.next().unwrap(),
                words.next().unwrap().parse::<u64>().unwrap(),
            );
            step >= next
                && kind(step) == target
                && what == if between_parts { "part" } else { "begin" }
        };
        let then = Duration::from_micros(random.below(3_000));
        kill_when(&mut child, &folder.0, pick, then);

        // What the last round found on disk counts as done: its writer may have finished a step
        // and been killed before noting it.
        let done = last_done(&folder.0).unwrap_or(0).max(next - 1);
        let held = on_disk(&path, "me");
        let step = if held == state(done) {
            done
        } else if held == state(done + 1) {
            done + 1
        } else {
            panic!(
                "round {round}: {} plays on disk, neither step {done} ({}) nor {} ({})",
                held.len(),
                state(done).len(),
                done + 1,
                state(done + 1).len()
            );
        };
        assert_eq!(on_disk(&path, OTHER), {
            let mut o = others.clone();
            o.sort();
            o
        });
        let unfinished = if step == done { done + 1 } else { done + 2 };
        *interrupted
            .entry(format!("{:?}", kind(unfinished)))
            .or_default() += 1;
        next = step + 1;
    }
    // The app opens what is left and loads the same history.
    let (_app, webview) = history_app(&folder.0);
    let answer = get_ipc_response(
        &webview,
        invoke_request(
            APP_ORIGIN,
            "history_load",
            serde_json::json!({ "owner": "me" }),
        ),
    )
    .unwrap();
    let tauri::ipc::InvokeResponseBody::Raw(blob) = answer else {
        panic!("expected a binary answer");
    };
    let n = if blob.is_empty() {
        0
    } else {
        let len = u32::from_le_bytes(blob[4..8].try_into().unwrap()) as usize;
        let header: serde_json::Value = serde_json::from_slice(&blob[8..8 + len]).unwrap();
        header["n"].as_u64().unwrap() as usize
    };
    assert_eq!(n, state(next - 1).len());
    println!(
        "steps reached: {}, saves cut short by kind: {interrupted:?}",
        next - 1
    );
}

// ---------------------------------------------------------------------------------------------
// Saved state (app-state.json)
// ---------------------------------------------------------------------------------------------

/// A value big enough that writing the file takes a moment, numbered by the save that wrote it.
fn settings(n: u64) -> String {
    format!("{n}:{}", "x".repeat(300_000))
}

fn state_writer(dir: &Path, from: u64) {
    let state = AppState::new();
    state.set_path(dir.join(app_state::FILE_NAME));
    let mut note = notes(dir);
    // Bounded only so the loop has an end: the writer is killed long before.
    for n in from..=u64::MAX {
        let mut changes = Entries::new();
        changes.insert("ss.settings".into(), Some(settings(n)));
        note(format!("begin {n}"));
        state.save(changes).unwrap();
        note(format!("done {n}"));
    }
}

/// Killed while saving the settings copy, at every moment of a save: the file is always the
/// old one or the new one, whole, and a temporary file left behind is ignored and replaced.
#[test]
fn saved_state_survives_being_killed_mid_save() {
    if let Ok(dir) = std::env::var(CHILD_DIR) {
        let from = std::env::var(CHILD_FROM).unwrap().parse().unwrap();
        return state_writer(Path::new(&dir), from);
    }
    let folder = Folder::new("state");
    let tmp = folder.0.join("app-state.json.tmp");
    let mut random = Random(0x0A11_57A7);
    let mut next = 1;
    // How the kills fell: while the new file was written, otherwise before it was in place, after.
    let (mut writing, mut old, mut new) = (0, 0, 0);
    for round in 0..40 {
        let mid_write = round % 2 == 0;
        if mid_write {
            // Before the writer starts: one that is writing it would fail to rename it.
            let _ = std::fs::remove_file(&tmp);
        }
        let mut child = spawn_writer(
            "saved_state_survives_being_killed_mid_save",
            &folder.0,
            next,
        );
        if mid_write {
            // While the new file is being written and flushed, before it replaces the old one.
            let seen = kill_on_sight(&mut child, &tmp);
            assert!(seen, "round {round}: no save started");
        } else {
            let pick = |line: &str| line == format!("begin {next}");
            let then = Duration::from_micros(random.below(25_000));
            kill_when(&mut child, &folder.0, pick, then);
        }
        // What the last round found on disk counts as done: its writer may have finished a step
        // and been killed before noting it.
        let done = last_done(&folder.0).unwrap_or(0).max(next - 1);

        let state = AppState::new();
        state.set_path(folder.0.join(app_state::FILE_NAME));
        let saved = state.load().unwrap();
        let value = saved.entries.get("ss.settings").cloned().flatten();
        let n = match value {
            None => {
                assert_eq!(done, 0, "round {round}: the file is gone after save {done}");
                0
            }
            Some(v) => {
                let (n, rest) = v.split_once(':').unwrap();
                assert_eq!(rest.len(), 300_000, "round {round}: a value cut short");
                n.parse().unwrap()
            }
        };
        assert!(
            n == done || n == done + 1,
            "round {round}: save {n} after {done}"
        );
        match (mid_write, n == done) {
            (true, _) => writing += 1,
            (false, true) => old += 1,
            (false, false) => new += 1,
        }
        assert!(!folder.0.join("app-state.json.bad").exists());
        next = n.max(done) + 1;
    }
    // A temporary file left by a kill is no obstacle to the next save, which removes it.
    std::fs::write(&tmp, b"{\"version\":1,\"entries\":{\"ss.settings\":\"half").unwrap();
    let state = AppState::new();
    state.set_path(folder.0.join(app_state::FILE_NAME));
    let mut changes = Entries::new();
    changes.insert("ss.settings".into(), Some(settings(next)));
    state.save(changes).unwrap();
    assert!(!tmp.exists());
    let again = AppState::new();
    again.set_path(folder.0.join(app_state::FILE_NAME));
    assert_eq!(
        again.load().unwrap().entries.get("ss.settings"),
        Some(&Some(settings(next)))
    );
    println!("kills while the new file was written: {writing}, other kills before it was in place: {old}, after: {new}");
}
