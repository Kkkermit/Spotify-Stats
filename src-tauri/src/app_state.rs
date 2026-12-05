//! A copy of the UI's own state (settings, the sign-in, folders and pins, lyrics timing...) in
//! the app's data folder, next to the listening-history database.
//!
//! The UI keeps that state in the WebView's localStorage, which the browser engine writes to disk
//! a while after each change. Windows ends the app at once when it shuts down and when the
//! installer updates it (tao answers `WM_ENDSESSION` with `process::exit`), so the WebView can
//! miss writes it hadn't saved yet (a refresh token Spotify has already replaced, which signs the
//! user out) or find its storage unreadable and start again empty: no settings, no Client ID, no
//! sign-in, while the history in SQLite was fine. This file is written as soon as the UI asks,
//! whole and atomically (a new file, flushed to disk, renamed over the old one), and on start-up
//! the UI puts back whatever the WebView lost (`app/lib/keptState.ts`).
//!
//! Each entry is a localStorage key and its value as the UI stored it, or `null` for a key the UI
//! removed (signing out), so a removal the WebView lost can't bring the key back. Every write
//! counts up a `generation`, which the UI notes in localStorage after each save: a WebView that
//! is behind the file lost writes (the file wins), and one that is level with it but different
//! was changed without the file, by an older Statsify that didn't keep it (the WebView wins).

use std::collections::BTreeMap;
use std::fs::{File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use serde::{Deserialize, Serialize};

pub const FILE_NAME: &str = "app-state.json";
const VERSION: u32 = 1;
/// Longest key accepted, in bytes.
const MAX_KEY: usize = 64;
/// Largest value accepted, in bytes (the biggest, the resume positions, stay well under this).
const MAX_VALUE: usize = 1024 * 1024;
/// Largest file, all values together.
const MAX_TOTAL: usize = 4 * 1024 * 1024;
/// Most keys kept, removed ones included: the UI keeps about a dozen.
const MAX_KEYS: usize = 64;

/// Key → value, or `None` for a key the UI removed.
pub type Entries = BTreeMap<String, Option<String>>;

#[derive(Serialize, Deserialize)]
struct StateFile {
    version: u32,
    /// Files from before generations count as 0.
    #[serde(default)]
    generation: u64,
    entries: Entries,
}

/// What the file holds: the entries, and how many times it has been written.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
pub struct Saved {
    pub generation: u64,
    pub entries: Entries,
}

/// Only the app's own `ss.*` keys, of a sane length and plain characters.
fn valid_key(key: &str) -> bool {
    key.len() <= MAX_KEY
        && key.len() > "ss.".len()
        && key.starts_with("ss.")
        && key
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_'))
}

fn total_bytes(entries: &Entries) -> usize {
    entries
        .iter()
        .map(|(k, v)| k.len() + v.as_ref().map_or(0, String::len))
        .sum()
}

/// What reading a file found.
enum Parsed {
    Saved(Saved),
    /// Written by a newer Statsify, in a format this one may not understand.
    Newer(u32),
    Invalid,
}

#[derive(Deserialize)]
struct VersionOnly {
    version: u32,
}

/// What a file holds, keeping only entries the UI could have saved.
fn parse(bytes: &[u8]) -> Parsed {
    // The version first: a newer format is left alone even if it doesn't parse as this one.
    if let Ok(VersionOnly { version }) = serde_json::from_slice(bytes) {
        if version > VERSION {
            return Parsed::Newer(version);
        }
    }
    match parse_current(bytes) {
        Some(saved) => Parsed::Saved(saved),
        None => Parsed::Invalid,
    }
}

fn parse_current(bytes: &[u8]) -> Option<Saved> {
    let file: StateFile = serde_json::from_slice(bytes).ok()?;
    let mut entries: Entries = file
        .entries
        .into_iter()
        .filter(|(k, v)| valid_key(k) && v.as_ref().is_none_or(|v| v.len() <= MAX_VALUE))
        .collect();
    // A file edited by hand can be bigger than the UI would make it: keep what fits.
    while entries.len() > MAX_KEYS || total_bytes(&entries) > MAX_TOTAL {
        entries.pop_last();
    }
    Some(Saved {
        generation: file.generation,
        entries,
    })
}

/// Write `bytes` to `path` so that the file is always either the old one or the new one, whole:
/// a new file next to it, flushed to disk, then renamed over it.
fn write_atomic(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let tmp = path.with_extension("json.tmp");
    {
        let mut options = OpenOptions::new();
        options.write(true).create(true).truncate(true);
        // It holds the Spotify sign-in: only the user may read it (Windows' AppData is already
        // private to the user).
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options.open(&tmp)?;
        let written = file.write_all(bytes).and_then(|()| file.sync_all());
        if let Err(err) = written {
            // A full disk: a half-written copy would only take more of the room that is left.
            drop(file);
            let _ = std::fs::remove_file(&tmp);
            return Err(err);
        }
    }
    // Windows refuses to replace a file another program has open for a moment (an antivirus or
    // a backup reading it), so try a few times before giving up.
    let mut attempt = 0;
    loop {
        match std::fs::rename(&tmp, path) {
            Ok(()) => break,
            Err(_) if attempt < 4 => {
                attempt += 1;
                std::thread::sleep(Duration::from_millis(50));
            }
            Err(e) => {
                let _ = std::fs::remove_file(&tmp);
                return Err(e);
            }
        }
    }
    // The rename itself is only on disk once the folder is (POSIX; NTFS journals it).
    #[cfg(unix)]
    if let Some(dir) = path.parent() {
        if let Ok(dir) = File::open(dir) {
            let _ = dir.sync_all();
        }
    }
    Ok(())
}

#[derive(Default)]
struct Inner {
    path: Option<PathBuf>,
    /// What the file holds, once read.
    saved: Option<Saved>,
}

/// What these locks guard is whole at every step (the file is replaced in one rename), so a
/// panic elsewhere while one was held is no reason to stop.
fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// The saved state. Cheap to clone (a shared handle), so a command can hand it to a worker thread.
#[derive(Clone, Default)]
pub struct AppState(Arc<Mutex<Inner>>);

impl AppState {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn set_path(&self, path: PathBuf) {
        let mut inner = lock(&self.0);
        inner.path = Some(path);
        inner.saved = None;
    }

    /// Everything saved. A missing file is an empty one. One that can't be read (locked, no
    /// permission) is an error, and saving waits until it can be read, so it is never replaced
    /// by a file that lacks what it held. One that reads but isn't valid is set aside as
    /// `app-state.json.bad` and started again.
    pub fn load(&self) -> Result<Saved, String> {
        let mut inner = lock(&self.0);
        Ok(Self::saved(&mut inner)?.clone())
    }

    /// Apply `changes` (`None` removes a key) and write the file, unless nothing changed. Returns
    /// the file's generation afterwards.
    pub fn save(&self, changes: Entries) -> Result<u64, String> {
        if let Some((key, _)) = changes.iter().find(|(k, _)| !valid_key(k)) {
            return Err(format!(
                "Can't save \"{}\": not a Statsify setting.",
                key.escape_debug()
            ));
        }
        if changes
            .values()
            .any(|v| v.as_ref().is_some_and(|v| v.len() > MAX_VALUE))
        {
            return Err("A setting is too large to save.".into());
        }
        let mut inner = lock(&self.0);
        let path = inner.path.clone().ok_or("Settings storage isn't ready.")?;
        let current = Self::saved(&mut inner)?;
        let mut next = current.entries.clone();
        next.extend(changes);
        if next == current.entries {
            return Ok(current.generation);
        }
        if next.len() > MAX_KEYS || total_bytes(&next) > MAX_TOTAL {
            return Err("Too much to save: the settings file is full.".into());
        }
        let generation = current.generation + 1;
        let bytes = serde_json::to_vec(&StateFile {
            version: VERSION,
            generation,
            entries: next.clone(),
        })
        .map_err(|e| format!("Couldn't save the settings: {e}"))?;
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir)
                .map_err(|e| format!("Couldn't create the settings folder: {e}"))?;
        }
        write_atomic(&path, &bytes).map_err(|e| format!("Couldn't save the settings: {e}"))?;
        inner.saved = Some(Saved {
            generation,
            entries: next,
        });
        Ok(generation)
    }

    /// What the file holds, in memory, reading the file the first time.
    fn saved(inner: &mut Inner) -> Result<&Saved, String> {
        if inner.saved.is_none() {
            let path = inner.path.clone().ok_or("Settings storage isn't ready.")?;
            let saved = match std::fs::read(&path) {
                Ok(bytes) => match parse(&bytes) {
                    Parsed::Saved(saved) => saved,
                    // Neither read nor replaced, like a history database from a newer schema: going
                    // back to the newer version finds it as it was.
                    Parsed::Newer(version) => {
                        return Err(format!(
                            "The saved settings are from a newer version of Statsify (format {version}). Update Statsify to use them."
                        ))
                    }
                    Parsed::Invalid => {
                        // Keep it for whoever wants to look, out of the way of the next save.
                        let _ = std::fs::rename(&path, path.with_extension("json.bad"));
                        Saved::default()
                    }
                },
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => Saved::default(),
                Err(e) => return Err(format!("Couldn't read the saved settings: {e}")),
            };
            inner.saved = Some(saved);
        }
        Ok(inner.saved.as_ref().expect("the file was just read"))
    }

    /// Run `f` on a blocking worker thread: reading and writing the disk never holds up the window.
    async fn run<T: Send + 'static>(
        &self,
        f: impl FnOnce(&AppState) -> Result<T, String> + Send + 'static,
    ) -> Result<T, String> {
        let state = self.clone();
        tauri::async_runtime::spawn_blocking(move || f(&state))
            .await
            .map_err(|e| format!("The settings task failed: {e}"))?
    }
}

/// Everything saved, for the UI to put back what the WebView lost.
#[tauri::command]
pub async fn state_load(state: tauri::State<'_, AppState>) -> Result<Saved, String> {
    state.run(AppState::load).await
}

/// Save changes to the UI's state (`null` for a removed key); answers the file's generation.
#[tauri::command]
pub async fn state_save(
    state: tauri::State<'_, AppState>,
    changes: Entries,
) -> Result<u64, String> {
    state.run(move |s| s.save(changes)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("ss-state-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    fn state_in(dir: &Path) -> AppState {
        let state = AppState::new();
        state.set_path(dir.join(FILE_NAME));
        state
    }

    fn entries(pairs: &[(&str, Option<&str>)]) -> Entries {
        pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.map(str::to_string)))
            .collect()
    }

    #[test]
    fn nothing_saved_yet_is_empty_and_writes_no_file() {
        let dir = temp_dir("empty");
        let state = state_in(&dir);
        assert!(state.load().unwrap().entries.is_empty());
        state.save(Entries::new()).unwrap();
        assert!(!dir.join(FILE_NAME).exists());
    }

    #[test]
    fn saves_survive_a_restart_and_removals_are_remembered() {
        let dir = temp_dir("restart");
        let state = state_in(&dir);
        state
            .save(entries(&[
                (
                    "ss.settings",
                    Some(r#"{"state":{"theme":"oled"},"version":2}"#),
                ),
                ("ss.auth", Some(r#"{"refreshToken":"r1"}"#)),
            ]))
            .unwrap();
        state
            .save(entries(&[("ss.auth", Some(r#"{"refreshToken":"r2"}"#))]))
            .unwrap();
        state.save(entries(&[("ss.demo", None)])).unwrap();

        // A new app (a restart) reads the file afresh.
        let loaded = state_in(&dir).load().unwrap().entries;
        assert_eq!(
            loaded,
            entries(&[
                ("ss.auth", Some(r#"{"refreshToken":"r2"}"#)),
                ("ss.demo", None),
                (
                    "ss.settings",
                    Some(r#"{"state":{"theme":"oled"},"version":2}"#)
                ),
            ])
        );
        // Signing out removes the sign-in, and that is what a restart finds.
        state.save(entries(&[("ss.auth", None)])).unwrap();
        assert_eq!(
            state_in(&dir).load().unwrap().entries.get("ss.auth"),
            Some(&None)
        );
        // No temporary file is left behind.
        assert!(!dir.join("app-state.json.tmp").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn every_write_counts_up_the_generation_and_a_restart_reads_it() {
        let dir = temp_dir("generation");
        let state = state_in(&dir);
        assert_eq!(state.load().unwrap().generation, 0);
        assert_eq!(
            state.save(entries(&[("ss.demo", Some("true"))])).unwrap(),
            1
        );
        // Nothing changed: nothing written, the same generation.
        assert_eq!(
            state.save(entries(&[("ss.demo", Some("true"))])).unwrap(),
            1
        );
        assert_eq!(state.save(entries(&[("ss.demo", None)])).unwrap(), 2);
        assert_eq!(state_in(&dir).load().unwrap().generation, 2);
        // A file from before generations reads as generation 0, and goes on from there.
        std::fs::write(
            dir.join(FILE_NAME),
            r#"{"version":1,"entries":{"ss.demo":"true"}}"#,
        )
        .unwrap();
        let old = state_in(&dir);
        assert_eq!(old.load().unwrap().generation, 0);
        assert_eq!(old.save(entries(&[("ss.demo", None)])).unwrap(), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn refuses_keys_and_values_the_ui_never_writes() {
        let dir = temp_dir("refuse");
        let state = state_in(&dir);
        for key in [
            "",
            "ss.",
            "theme",
            "SS.settings",
            "ss.a b",
            "ss.ü",
            "ss.x/../y",
            &format!("ss.{}", "a".repeat(64)),
        ] {
            assert!(
                state.save(entries(&[(key, Some("1"))])).is_err(),
                "{key:?} is refused"
            );
        }
        let big = "x".repeat(MAX_VALUE + 1);
        assert!(state.save(entries(&[("ss.settings", Some(&big))])).is_err());
        // One bad key refuses the whole call: nothing of it is written.
        assert!(state
            .save(entries(&[("ss.settings", Some("{}")), ("nope", Some("1"))]))
            .is_err());
        assert!(state.load().unwrap().entries.is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_file_never_grows_past_its_limits() {
        let dir = temp_dir("limits");
        let state = state_in(&dir);
        for i in 0..MAX_KEYS {
            state
                .save(entries(&[(&format!("ss.k{i}"), Some("v"))]))
                .unwrap();
        }
        assert!(state.save(entries(&[("ss.one-more", Some("v"))])).is_err());
        // Changing a key it already holds still works.
        state.save(entries(&[("ss.k0", Some("w"))])).unwrap();

        let dir2 = temp_dir("limits-total");
        let state = state_in(&dir2);
        let value = "x".repeat(MAX_VALUE);
        for i in 0..4 {
            let _ = state.save(entries(&[(&format!("ss.big{i}"), Some(&value))]));
        }
        assert!(total_bytes(&state.load().unwrap().entries) <= MAX_TOTAL);
        let _ = std::fs::remove_dir_all(&dir);
        let _ = std::fs::remove_dir_all(&dir2);
    }

    #[test]
    fn a_damaged_file_is_set_aside_and_saving_starts_again() {
        let dir = temp_dir("damaged");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join(FILE_NAME),
            b"{\"version\":1,\"entries\":{\"ss.settings\":",
        )
        .unwrap();
        let state = state_in(&dir);
        assert!(state.load().unwrap().entries.is_empty());
        assert!(dir.join("app-state.json.bad").exists());
        state.save(entries(&[("ss.settings", Some("{}"))])).unwrap();
        assert_eq!(state_in(&dir).load().unwrap().entries.len(), 1);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_file_edited_by_hand_keeps_only_what_the_ui_could_have_saved() {
        let dir = temp_dir("edited");
        std::fs::create_dir_all(&dir).unwrap();
        let file = serde_json::json!({
            "version": 1,
            "entries": { "ss.settings": "{}", "../escape": "1", "ss.ok": null }
        });
        std::fs::write(dir.join(FILE_NAME), file.to_string()).unwrap();
        assert_eq!(
            state_in(&dir).load().unwrap().entries,
            entries(&[("ss.ok", None), ("ss.settings", Some("{}"))])
        );
        // Values of the wrong type make the file unreadable: set aside, not half-trusted.
        std::fs::write(
            dir.join(FILE_NAME),
            r#"{"version":1,"entries":{"ss.settings":3}}"#,
        )
        .unwrap();
        assert!(state_in(&dir).load().unwrap().entries.is_empty());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_file_from_a_newer_version_is_neither_read_nor_replaced() {
        let dir = temp_dir("newer");
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join(FILE_NAME);
        for newer in [
            r#"{"version":2,"generation":9,"entries":{"ss.settings":"{}"},"more":{}}"#,
            r#"{"version":2,"layout":["something else entirely"]}"#,
        ] {
            std::fs::write(&path, newer).unwrap();
            let state = state_in(&dir);
            let refused = state.load().unwrap_err();
            assert!(refused.contains("newer version"), "{refused}");
            assert!(state.save(entries(&[("ss.demo", Some("true"))])).is_err());
            assert_eq!(std::fs::read_to_string(&path).unwrap(), newer);
            assert!(!dir.join("app-state.json.bad").exists());
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A save the disk has no room for leaves the saved file as it was, and no half-written
    /// copy beside it taking up what room is left.
    #[cfg(target_os = "linux")]
    #[test]
    fn a_full_disk_leaves_the_file_as_it_was_and_no_partial_copy() {
        let dir = temp_dir("full");
        let state = state_in(&dir);
        state.save(entries(&[("ss.settings", Some("{}"))])).unwrap();
        // Writing to /dev/full fails as a full disk does.
        let tmp = dir.join("app-state.json.tmp");
        std::os::unix::fs::symlink("/dev/full", &tmp).unwrap();
        let err = state
            .save(entries(&[("ss.settings", Some("{\"theme\":\"oled\"}"))]))
            .unwrap_err();
        assert!(err.contains("No space left"), "{err}");
        assert!(
            std::fs::symlink_metadata(&tmp).is_err(),
            "the copy is left behind"
        );
        assert_eq!(
            state_in(&dir).load().unwrap().entries.get("ss.settings"),
            Some(&Some("{}".to_string()))
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn only_the_user_can_read_the_file() {
        use std::os::unix::fs::PermissionsExt;
        let dir = temp_dir("mode");
        state_in(&dir)
            .save(entries(&[("ss.auth", Some("{}"))]))
            .unwrap();
        let mode = std::fs::metadata(dir.join(FILE_NAME))
            .unwrap()
            .permissions()
            .mode();
        assert_eq!(mode & 0o077, 0, "no access for group or others ({mode:o})");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn a_file_that_cant_be_read_is_never_replaced() {
        use std::os::unix::fs::PermissionsExt;
        let dir = temp_dir("unreadable");
        state_in(&dir)
            .save(entries(&[("ss.settings", Some("{\"theme\":\"oled\"}"))]))
            .unwrap();
        let path = dir.join(FILE_NAME);
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o000)).unwrap();
        // Root reads anything: the check only means something for a normal user.
        if std::fs::read(&path).is_err() {
            let state = state_in(&dir);
            assert!(state.load().is_err());
            assert!(state.save(entries(&[("ss.demo", Some("true"))])).is_err());
            std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600)).unwrap();
            assert_eq!(
                state.load().unwrap().entries.len(),
                1,
                "read again once it can be"
            );
        }
        let _ = std::fs::remove_dir_all(&dir);
    }
}
