//! Listening history database: one SQLite file in the app's data folder.
//!
//! The desktop app keeps every play here (imported history and plays recorded while it runs).
//! The schema and the binary format `history_load` answers with are documented in
//! `docs/DATABASE.md`; the file can be opened with any SQLite tool.
//!
//! The UI holds history in memory as typed arrays for fast analytics. It loads them from here
//! in one binary response, and saves by sending only the plays that changed.
//!
//! The commands run on a blocking worker thread, never the main thread: a first import of a
//! few hundred thousand plays, or the VACUUM after erasing, would otherwise freeze the window.

use std::collections::HashMap;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use rusqlite::config::DbConfig;
use rusqlite::ffi::ErrorCode;
use rusqlite::{
    params, Connection, OptionalExtension, Statement, Transaction, TransactionBehavior,
};
use serde::{Deserialize, Serialize};
use serde_json::value::RawValue;

pub const FILE_NAME: &str = "listening-history.sqlite3";
/// Bumped when the schema changes; `migrate` upgrades older files in place.
const SCHEMA_VERSION: i32 = 3;
/// Largest `extras` JSON accepted (a heavy podcast listener's log is well under this).
const MAX_EXTRAS: usize = 16 * 1024 * 1024;
const MAX_SOURCES: usize = 100_000;
/// Platform/country indexes are bytes in the UI; 255 means "unknown".
const UNKNOWN: u8 = 255;
/// Longest name, URI or URL kept, in bytes.
const MAX_TEXT: usize = 300;
const MAX_OWNER: usize = 128;
const MAX_ROWS: usize = 5_000_000;
/// Plays must fall between 2006 and a little past now (same rule as the importer), allowing
/// for clocks that differ by up to two days.
const MIN_TS: i64 = 1_136_073_600_000;
const MAX_AHEAD_MS: i64 = 2 * 86_400_000;
const MAGIC: &[u8; 4] = b"SSH1";
/// Bytes per play in `load`'s columns: f64 + u32 + u32 + three u8.
const BYTES_PER_PLAY: usize = 19;
/// How long a command waits for another program (a database browser, say) to finish writing.
const BUSY_TIMEOUT: Duration = Duration::from_secs(5);
/// Size the write-ahead log is cut back to once its contents are in the file. A first import
/// lands in one transaction, so the log grows to the size of the whole history for a moment;
/// without a limit it would keep that size on disk until the app quits.
const LOG_LIMIT: i64 = 16 * 1024 * 1024;
/// Longest id the UI may give a staged rewrite.
const MAX_STAGE_ID: usize = 64;
/// What an incremental save answers when the database no longer holds the history the UI
/// computed it from (the UI then reads it again and redoes its change on top).
pub const CHANGED: &str = "history_changed";
/// What finishing a staged rewrite answers when its parts aren't all there (the UI starts it
/// again from the first part).
pub const INTERRUPTED: &str =
    "The save was interrupted before all of it arrived. It starts again with the next save.";

const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS accounts (
    owner         TEXT PRIMARY KEY NOT NULL,   -- Spotify user id
    sources       TEXT NOT NULL DEFAULT '[]',  -- JSON: where this history came from
    podcast_ms    INTEGER NOT NULL DEFAULT 0,  -- podcast listening (not stored per play)
    podcast_plays INTEGER NOT NULL DEFAULT 0,
    updated_at    INTEGER NOT NULL,            -- unix ms
    extras        TEXT NOT NULL DEFAULT '{}'   -- JSON: podcast and audiobook plays per show (v2)
);
CREATE TABLE IF NOT EXISTS songs (
    id          INTEGER PRIMARY KEY,
    uri         TEXT NOT NULL DEFAULT '',      -- spotify:track:..., '' when unknown
    name        TEXT NOT NULL,
    artist      TEXT NOT NULL,
    album       TEXT NOT NULL,
    image       TEXT,                          -- album artwork URL, when known
    duration_ms INTEGER                        -- track length, when known
);
CREATE UNIQUE INDEX IF NOT EXISTS songs_identity ON songs (uri, name, artist, album);
CREATE TABLE IF NOT EXISTS plays (
    id        INTEGER PRIMARY KEY,
    owner     TEXT NOT NULL REFERENCES accounts (owner) ON DELETE CASCADE,
    ended_at  INTEGER NOT NULL,                -- unix ms when the play ended
    ms_played INTEGER NOT NULL,
    song_id   INTEGER NOT NULL REFERENCES songs (id),
    flags     INTEGER NOT NULL DEFAULT 0,      -- 1 skipped, 2 shuffle, 4 offline, 8 incognito,
                                               -- 16 estimated length, 32 played to the end
    platform  TEXT,
    country   TEXT
);
CREATE INDEX IF NOT EXISTS plays_owner_time ON plays (owner, ended_at);
-- Removing a song makes SQLite check that no play refers to it (the foreign key): without this
-- index, by reading every play (v3).
CREATE INDEX IF NOT EXISTS plays_song ON plays (song_id);
"#;

/// Where a full rewrite too big for one message waits for its last part (`history_stage`): the
/// connection's private TEMP database, which no other program sees and which disappears with
/// the connection. A crash or a kill between parts leaves the history file untouched.
const STAGING: &str = r#"
CREATE TEMP TABLE IF NOT EXISTS staging (owner TEXT NOT NULL, id TEXT NOT NULL, plays INTEGER NOT NULL);
CREATE TEMP TABLE IF NOT EXISTS staged_songs (
    id INTEGER PRIMARY KEY, uri TEXT NOT NULL, name TEXT NOT NULL, artist TEXT NOT NULL,
    album TEXT NOT NULL, image TEXT, duration_ms INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS temp.staged_songs_identity ON staged_songs (uri, name, artist, album);
CREATE TEMP TABLE IF NOT EXISTS staged_plays (
    id INTEGER PRIMARY KEY, ended_at INTEGER NOT NULL, ms_played INTEGER NOT NULL,
    song INTEGER NOT NULL, flags INTEGER NOT NULL, platform TEXT, country TEXT
);
"#;
const UNSTAGE: &str = "DROP TABLE IF EXISTS temp.staged_plays; DROP TABLE IF EXISTS temp.staged_songs; DROP TABLE IF EXISTS temp.staging;";

/// One play as the UI sends it (`PlayRow` in `app/history/diff.ts`): [endedAt, msPlayed, name,
/// artist, album, uri, flags, platform, country, image, durationMs].
#[derive(Debug, Clone, Deserialize)]
struct Play(
    f64,
    f64,
    String,
    String,
    String,
    Option<String>,
    u8,
    Option<String>,
    Option<String>,
    #[serde(default)] Option<String>,
    #[serde(default)] Option<f64>,
);

/// A song's identity, as the `songs_identity` index has it: (uri, name, artist, album).
type SongKey<'a> = (&'a str, &'a str, &'a str, &'a str);

/// `s` cut to MAX_TEXT bytes, between characters.
fn clip(s: &str) -> &str {
    if s.len() <= MAX_TEXT {
        return s;
    }
    let mut end = MAX_TEXT;
    while !s.is_char_boundary(end) {
        end -= 1;
    }
    &s[..end]
}

/// Optional text, clipped; empty counts as missing.
fn clip_opt(s: &Option<String>) -> Option<&str> {
    s.as_deref().filter(|v| !v.is_empty()).map(clip)
}

impl Play {
    fn ended_at(&self) -> i64 {
        self.0 as i64
    }

    fn ms_played(&self) -> i64 {
        self.1 as i64
    }

    fn song(&self) -> SongKey<'_> {
        (
            clip_opt(&self.5).unwrap_or(""),
            clip(&self.2),
            clip(&self.3),
            clip(&self.4),
        )
    }

    fn flags(&self) -> u8 {
        self.6
    }

    fn platform(&self) -> Option<&str> {
        clip_opt(&self.7)
    }

    fn country(&self) -> Option<&str> {
        clip_opt(&self.8)
    }

    fn image(&self) -> Option<&str> {
        clip_opt(&self.9)
    }

    /// The song's length, when it is a plausible one.
    fn duration(&self) -> Option<i64> {
        self.10
            .filter(|d| d.is_finite() && *d > 0.0 && *d <= u32::MAX as f64)
            .map(|d| d as i64)
    }

    /// `latest`: the latest plausible end time (a little past now, for clock differences).
    fn check(&self, latest: f64) -> Result<(), String> {
        if !self.0.is_finite() || self.0 < MIN_TS as f64 || self.0 > latest {
            return Err("A play has an impossible date.".into());
        }
        if !self.1.is_finite() || self.1 < 0.0 || self.1 > u32::MAX as f64 {
            return Err("A play has an impossible length.".into());
        }
        Ok(())
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Meta {
    sources: serde_json::Value,
    podcast_ms: f64,
    podcast_plays: f64,
    updated_at: f64,
    /// Everything else kept per account, as JSON (`{ "podcasts": ... }`). Left out (older UIs,
    /// or nothing changed) keeps what is stored.
    #[serde(default)]
    extras: Option<serde_json::Value>,
}

/// The parts of a full rewrite sent ahead with `history_stage`, which this save finishes.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Staged {
    id: String,
    /// How many plays the UI staged: the save is refused unless every one of them arrived.
    plays: u64,
}

/// The history an incremental save was computed from, as the UI read it.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Expect {
    plays: u64,
    updated_at: f64,
}

/// One save from the UI (`history_apply`).
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Change {
    /// Replace all of this account's plays (first save, or a save without a known previous state).
    replace: bool,
    insert: Vec<Play>,
    delete: Vec<Play>,
    meta: Meta,
    /// With `replace`: the plays staged before these, which go in first, in the same transaction.
    #[serde(default)]
    staged: Option<Staged>,
    /// Without `replace`: what the account must hold for this difference to apply to it.
    #[serde(default)]
    expect: Option<Expect>,
}

/// Part of a full rewrite (`history_stage`), held back until `history_apply` finishes it.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Stage {
    /// Chosen by the UI for one rewrite.
    id: String,
    /// The rewrite's first part: whatever an earlier, unfinished one staged is dropped.
    first: bool,
    insert: Vec<Play>,
}

/// What `history_info` reports about the database file.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Info {
    path: String,
    bytes: u64,
    plays: u64,
    songs: u64,
}

/// Why a command failed: input or a state it refuses (a sentence for the UI), or the database.
#[derive(Debug)]
enum Failure {
    Refused(String),
    Db(rusqlite::Error),
}

impl From<rusqlite::Error> for Failure {
    fn from(err: rusqlite::Error) -> Self {
        Failure::Db(err)
    }
}

impl From<String> for Failure {
    fn from(message: String) -> Self {
        Failure::Refused(message)
    }
}

impl From<&str> for Failure {
    fn from(message: &str) -> Self {
        Failure::Refused(message.into())
    }
}

impl std::fmt::Display for Failure {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Failure::Refused(message) => f.write_str(message),
            Failure::Db(err) => f.write_str(&db_error(err)),
        }
    }
}

impl Failure {
    /// Whether the next command should open the file afresh rather than reuse the connection.
    /// A connection opened while the file was read-only stays read-only, and one that met a
    /// damaged or unreadable file keeps what it read: without this, putting the file right
    /// would only help after a restart. Another program's lock passes by itself.
    fn reopen(&self) -> bool {
        match self {
            Failure::Refused(_) => false,
            Failure::Db(err) => !matches!(
                err.sqlite_error_code(),
                Some(
                    ErrorCode::DatabaseBusy
                        | ErrorCode::DatabaseLocked
                        | ErrorCode::ConstraintViolation
                )
            ),
        }
    }
}

/// A database error as a sentence the UI can show (it ends up in "Listening history can't be
/// saved right now: ..."), with SQLite's own words for the developer log.
fn db_error(err: &rusqlite::Error) -> String {
    let what = match err.sqlite_error_code() {
        Some(ErrorCode::DatabaseBusy | ErrorCode::DatabaseLocked) => {
            "The history database is in use by another program"
        }
        Some(ErrorCode::DatabaseCorrupt | ErrorCode::NotADatabase) => {
            "The history database file is damaged"
        }
        Some(ErrorCode::DiskFull) => "The disk is full",
        Some(ErrorCode::ReadOnly | ErrorCode::PermissionDenied) => {
            "The history database file can't be written to"
        }
        Some(ErrorCode::CannotOpen) => "The history database file can't be opened",
        _ => "The history database failed",
    };
    format!("{what} ({err}).")
}

/// `path` with `suffix` added to its name, as SQLite names its `-wal` and `-shm` files.
fn sidecar(path: &Path, suffix: &str) -> PathBuf {
    let mut name = OsString::from(path.as_os_str());
    name.push(suffix);
    PathBuf::from(name)
}

/// SQLite takes a missing or empty database file for a new database, and deletes the
/// write-ahead log it finds beside it. This app never leaves a log without its file (the schema
/// is written before the log is used), so one means the file was lost or moved away, and the
/// log may hold the latest plays: it is left for the user to put right, not deleted.
fn refuse_orphaned_log(path: &Path) -> Result<(), Failure> {
    let empty = match std::fs::metadata(path) {
        Ok(meta) => meta.len() == 0,
        Err(err) => err.kind() == std::io::ErrorKind::NotFound,
    };
    let log = sidecar(path, "-wal");
    if empty && std::fs::metadata(&log).is_ok_and(|meta| meta.len() > 0) {
        let name = log.file_name().unwrap_or_default().to_string_lossy();
        return Err(Failure::Refused(format!(
            "The history database file is missing or empty, but its log ({name}) is still there. Put the file back from a backup, or move the log away to start a new history."
        )));
    }
    Ok(())
}

/// SQLite creates the log and its index with the database file's permissions. Opened while the
/// file was read-only, they stay read-only after the file is made writable again, and the
/// database with them, restarts included: they get the file's permissions back.
fn match_sidecar_permissions(path: &Path) {
    let Ok(file) = std::fs::metadata(path) else {
        return;
    };
    if file.permissions().readonly() {
        return;
    }
    for suffix in ["-wal", "-shm"] {
        let side = sidecar(path, suffix);
        if std::fs::metadata(&side).is_ok_and(|m| m.permissions().readonly()) {
            let _ = std::fs::set_permissions(&side, file.permissions());
        }
    }
}

fn open(path: &Path) -> Result<Connection, Failure> {
    refuse_orphaned_log(path)?;
    match_sidecar_permissions(path);
    let conn = Connection::open(path)?;
    // Closing the connection folds the write-ahead log into the file. Until the file is known
    // to be one this version may write to, closing must leave a log alone too: one left by a
    // newer Statsify is refused untouched, log and all.
    conn.set_db_config(DbConfig::SQLITE_DBCONFIG_NO_CKPT_ON_CLOSE, true)?;
    conn.busy_timeout(BUSY_TIMEOUT)?;
    // Before anything else: a file from a newer Statsify is refused untouched.
    migrate(&conn)?;
    conn.set_db_config(DbConfig::SQLITE_DBCONFIG_NO_CKPT_ON_CLOSE, false)?;
    // WAL: fast appends, and a crash mid-write can't corrupt earlier history. NORMAL is as
    // safe with WAL (a power cut can lose only the last save) and syncs far less often.
    conn.pragma_update(None, "journal_mode", "WAL")?;
    conn.pragma_update(None, "synchronous", "NORMAL")?;
    conn.pragma_update(None, "journal_size_limit", LOG_LIMIT)?;
    Ok(conn)
}

fn has_column(conn: &Connection, table: &str, column: &str) -> rusqlite::Result<bool> {
    let mut stmt = conn.prepare(&format!("PRAGMA table_info({table})"))?;
    let mut names = stmt.query_map([], |r| r.get::<_, String>(1))?;
    names.try_fold(false, |found, name| Ok(found || name? == column))
}

/// Create or upgrade the schema. One transaction, so a crash mid-upgrade leaves the old
/// version intact; each step is also safe to repeat.
fn migrate(conn: &Connection) -> Result<(), Failure> {
    conn.pragma_update(None, "foreign_keys", "ON")?;
    let version: i32 = conn.pragma_query_value(None, "user_version", |r| r.get(0))?;
    if version > SCHEMA_VERSION {
        // Written by a newer Statsify: writing to a schema this version doesn't know could
        // damage it, so the UI is told and stops saving instead.
        return Err(Failure::Refused(format!(
            "This history file is from a newer version of Statsify (schema {version}). Update Statsify to use it."
        )));
    }
    if version == SCHEMA_VERSION {
        return Ok(());
    }
    let step = || -> rusqlite::Result<()> {
        let tx = Transaction::new_unchecked(conn, TransactionBehavior::Immediate)?;
        // Creates whatever is missing: everything for a new file, the `plays_song` index (v3)
        // for an older one.
        tx.execute_batch(SCHEMA)?;
        // v1 -> v2: per-account extras (podcast log).
        if !has_column(&tx, "accounts", "extras")? {
            tx.execute_batch("ALTER TABLE accounts ADD COLUMN extras TEXT NOT NULL DEFAULT '{}';")?;
        }
        tx.pragma_update(None, "user_version", SCHEMA_VERSION)?;
        tx.commit()
    };
    Ok(step()?)
}

fn check_owner(owner: &str) -> Result<(), String> {
    if owner.is_empty() || owner.len() > MAX_OWNER || owner.chars().any(char::is_control) {
        return Err("Invalid account id.".into());
    }
    Ok(())
}

/// Unix time in milliseconds.
fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// A song one save has looked up or written, and the artwork and length the save last wrote
/// to it.
struct KnownSong<'a> {
    id: i64,
    image: Option<&'a str>,
    duration: Option<i64>,
}

/// Song ids for one save. Most plays in a save are of songs it has met already, so those are
/// answered from memory, keyed by text borrowed from the save itself.
struct Songs<'c, 'a> {
    find: Statement<'c>,
    insert: Statement<'c>,
    fill_in: Statement<'c>,
    known: HashMap<SongKey<'a>, KnownSong<'a>>,
}

impl<'c, 'a> Songs<'c, 'a> {
    /// The history's songs.
    fn new(tx: &'c Transaction) -> rusqlite::Result<Self> {
        Self::of(tx, "main.songs")
    }

    /// The songs of a staged rewrite (`STAGING`), which work the same way.
    fn staged(tx: &'c Transaction) -> rusqlite::Result<Self> {
        Self::of(tx, "temp.staged_songs")
    }

    fn of(tx: &'c Transaction, table: &'static str) -> rusqlite::Result<Self> {
        Ok(Self {
            find: tx.prepare(&format!(
                "SELECT id FROM {table} WHERE uri = ?1 AND name = ?2 AND artist = ?3 AND album = ?4"
            ))?,
            insert: tx.prepare(&format!(
                "INSERT INTO {table} AS s (uri, name, artist, album, image, duration_ms) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                 ON CONFLICT (uri, name, artist, album) DO UPDATE SET
                   image = COALESCE(excluded.image, s.image),
                   duration_ms = COALESCE(excluded.duration_ms, s.duration_ms)
                 RETURNING id"
            ))?,
            fill_in: tx.prepare(&format!(
                "UPDATE {table} SET image = COALESCE(?2, image), duration_ms = COALESCE(?3, duration_ms) WHERE id = ?1"
            ))?,
            known: HashMap::new(),
        })
    }

    /// The id of the song `play` is of, if it is stored.
    fn find(&mut self, play: &'a Play) -> rusqlite::Result<Option<i64>> {
        let key = play.song();
        if let Some(song) = self.known.get(&key) {
            return Ok(Some(song.id));
        }
        let (uri, name, artist, album) = key;
        let id = self
            .find
            .query_row(params![uri, name, artist, album], |r| r.get(0))
            .optional()?;
        if let Some(id) = id {
            let song = KnownSong {
                id,
                image: None,
                duration: None,
            };
            self.known.insert(key, song);
        }
        Ok(id)
    }

    /// The id of the song `play` is of, storing the song or filling in its artwork and length.
    fn upsert(&mut self, play: &'a Play) -> rusqlite::Result<i64> {
        let key = play.song();
        let (image, duration) = (play.image(), play.duration());
        if let Some(song) = self.known.get_mut(&key) {
            // Plays of one song carry the same artwork and length: write only what is new.
            let new_image = image.is_some() && image != song.image;
            let new_duration = duration.is_some() && duration != song.duration;
            if new_image || new_duration {
                self.fill_in.execute(params![song.id, image, duration])?;
                song.image = image.or(song.image);
                song.duration = duration.or(song.duration);
            }
            return Ok(song.id);
        }
        let (uri, name, artist, album) = key;
        let id = self
            .insert
            .query_row(params![uri, name, artist, album, image, duration], |r| {
                r.get(0)
            })?;
        let song = KnownSong {
            id,
            image,
            duration,
        };
        self.known.insert(key, song);
        Ok(id)
    }
}

/// Whether the account holds what the UI computed `change` from: the account's play count and
/// the time of its last save. When it doesn't (the file was replaced or edited since, or a save
/// the UI thinks failed went through), applying only the difference would leave a history the
/// UI never meant.
fn holds(tx: &Transaction, owner: &str, expect: &Expect) -> rusqlite::Result<bool> {
    let stored: Option<(i64, i64)> = tx
        .query_row(
            "SELECT updated_at, (SELECT COUNT(*) FROM plays WHERE owner = ?1) FROM accounts WHERE owner = ?1",
            [owner],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    // A time the UI couldn't have read (none, or the file edited by hand) can't be compared.
    Ok(stored.is_some_and(|(updated_at, plays)| {
        plays as u64 == expect.plays && (updated_at <= 0 || updated_at == expect.updated_at as i64)
    }))
}

/// Move a staged rewrite (`stage`) into the history, as the plays before the save's own: the
/// songs first, then the plays, matched to them by identity.
fn unstage(tx: &Transaction, owner: &str, staged: &Staged) -> Result<(), Failure> {
    let has_staging: bool = tx.query_row(
        "SELECT COUNT(*) FROM temp.sqlite_master WHERE name = 'staging'",
        [],
        |r| r.get::<_, i64>(0).map(|n| n > 0),
    )?;
    let current: Option<(String, String, i64)> = if has_staging {
        tx.query_row("SELECT owner, id, plays FROM temp.staging", [], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?))
        })
        .optional()?
    } else {
        None
    };
    // Parts lost on the way (a connection opened again in between, another rewrite started
    // since): finishing would store part of the history as all of it.
    let whole = current.is_some_and(|(o, id, plays)| {
        o == owner && id == staged.id && plays as u64 == staged.plays
    });
    if !whole {
        return Err(INTERRUPTED.into());
    }
    tx.execute(
        "INSERT INTO main.songs AS s (uri, name, artist, album, image, duration_ms)
         SELECT uri, name, artist, album, image, duration_ms FROM temp.staged_songs WHERE true
         ON CONFLICT (uri, name, artist, album) DO UPDATE SET
           image = COALESCE(excluded.image, s.image),
           duration_ms = COALESCE(excluded.duration_ms, s.duration_ms)",
        [],
    )?;
    let moved = tx.execute(
        "INSERT INTO main.plays (owner, ended_at, ms_played, song_id, flags, platform, country)
         SELECT ?1, p.ended_at, p.ms_played, s.id, p.flags, p.platform, p.country
         FROM temp.staged_plays p
         JOIN temp.staged_songs t ON t.id = p.song
         JOIN main.songs s ON s.uri = t.uri AND s.name = t.name AND s.artist = t.artist AND s.album = t.album
         ORDER BY p.id",
        [owner],
    )?;
    if moved as u64 != staged.plays {
        return Err(INTERRUPTED.into());
    }
    Ok(())
}

/// Write a checked change set; returns the account's play count.
fn write(
    tx: &Transaction,
    owner: &str,
    change: &Change,
    sources: &str,
    extras: Option<&str>,
) -> Result<u64, Failure> {
    if let Some(expect) = &change.expect {
        if !holds(tx, owner, expect)? {
            return Err(CHANGED.into());
        }
    }
    let meta = &change.meta;
    tx.execute(
        "INSERT INTO accounts (owner, sources, podcast_ms, podcast_plays, updated_at, extras) VALUES (?1, ?2, ?3, ?4, ?5, COALESCE(?6, '{}'))
         ON CONFLICT (owner) DO UPDATE SET sources = excluded.sources, podcast_ms = excluded.podcast_ms,
           podcast_plays = excluded.podcast_plays, updated_at = excluded.updated_at,
           extras = COALESCE(?6, accounts.extras)",
        params![
            owner,
            sources,
            meta.podcast_ms.max(0.0) as i64,
            meta.podcast_plays.max(0.0) as i64,
            meta.updated_at as i64,
            extras
        ],
    )?;
    if change.replace {
        tx.execute("DELETE FROM plays WHERE owner = ?1", [owner])?;
        if let Some(staged) = &change.staged {
            unstage(tx, owner, staged)?;
        }
    }
    let mut songs = Songs::new(tx)?;
    if !change.replace && !change.delete.is_empty() {
        // One play each, even when the account holds several identical ones.
        let mut delete = tx.prepare(
            "DELETE FROM plays WHERE id = (SELECT id FROM plays WHERE owner = ?1 AND ended_at = ?2
             AND ms_played = ?3 AND song_id = ?4 AND flags = ?5 AND platform IS ?6 AND country IS ?7 LIMIT 1)",
        )?;
        for play in &change.delete {
            if let Some(song) = songs.find(play)? {
                delete.execute(params![
                    owner,
                    play.ended_at(),
                    play.ms_played(),
                    song,
                    play.flags(),
                    play.platform(),
                    play.country()
                ])?;
            }
        }
    }
    let mut insert = tx.prepare(
        "INSERT INTO plays (owner, ended_at, ms_played, song_id, flags, platform, country) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
    )?;
    for play in &change.insert {
        let song = songs.upsert(play)?;
        insert.execute(params![
            owner,
            play.ended_at(),
            play.ms_played(),
            song,
            play.flags(),
            play.platform(),
            play.country()
        ])?;
    }
    if change.replace || !change.delete.is_empty() {
        drop_unused_songs(tx)?;
    }
    let plays: i64 = tx.query_row(
        "SELECT COUNT(*) FROM plays WHERE owner = ?1",
        [owner],
        |r| r.get(0),
    )?;
    Ok(plays as u64)
}

fn check_stage_id(id: &str) -> Result<(), Failure> {
    if id.is_empty() || id.len() > MAX_STAGE_ID || id.chars().any(char::is_control) {
        return Err("Invalid save id.".into());
    }
    Ok(())
}

/// Apply a change set in one transaction: all of it lands, or none of it.
fn apply(conn: &mut Connection, owner: &str, change: &Change) -> Result<u64, Failure> {
    let result = apply_change(conn, owner, change);
    if change.staged.is_some() {
        // Finished or failed, the UI starts any next rewrite from its first part, which drops
        // the staged plays too if this can't: the save's own outcome is what to answer.
        let _ = conn.execute_batch(UNSTAGE);
    }
    result
}

fn apply_change(conn: &mut Connection, owner: &str, change: &Change) -> Result<u64, Failure> {
    check_owner(owner)?;
    if change.insert.len() + change.delete.len() > MAX_ROWS {
        return Err("Too many plays in one save.".into());
    }
    if let Some(staged) = &change.staged {
        check_stage_id(&staged.id)?;
        if !change.replace {
            return Err("Only a full rewrite can finish staged plays.".into());
        }
    }
    let latest = (now_ms() + MAX_AHEAD_MS) as f64;
    for play in &change.insert {
        play.check(latest)?;
    }
    let sources = serde_json::to_string(&change.meta.sources).map_err(|e| e.to_string())?;
    if sources.len() > MAX_SOURCES {
        return Err("Source list is too large.".into());
    }
    let extras = match &change.meta.extras {
        Some(v) if v.is_object() => Some(serde_json::to_string(v).map_err(|e| e.to_string())?),
        Some(serde_json::Value::Null) | None => None,
        Some(_) => return Err("Extras must be an object.".into()),
    };
    if extras.as_ref().is_some_and(|e| e.len() > MAX_EXTRAS) {
        return Err("Podcast history is too large.".into());
    }
    // Immediate: take the write lock now, waiting for another program to finish writing.
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let plays = write(&tx, owner, change, &sources, extras.as_deref())?;
    tx.commit()?;
    Ok(plays)
}

/// Hold back part of a full rewrite until `apply` finishes it; returns how many plays are
/// staged. Checked like `apply`'s plays. Only the connection's TEMP database is written, so
/// this takes no lock on the history file and changes nothing in it.
fn stage(conn: &mut Connection, owner: &str, part: &Stage) -> Result<u64, Failure> {
    check_owner(owner)?;
    check_stage_id(&part.id)?;
    if part.insert.len() > MAX_ROWS {
        return Err("Too many plays in one save.".into());
    }
    let latest = (now_ms() + MAX_AHEAD_MS) as f64;
    for play in &part.insert {
        play.check(latest)?;
    }
    if part.first {
        conn.execute_batch(UNSTAGE)?;
    }
    let tx = conn.transaction()?;
    tx.execute_batch(STAGING)?;
    let current: Option<(String, String, i64)> = tx
        .query_row("SELECT owner, id, plays FROM temp.staging", [], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?))
        })
        .optional()?;
    let before = match current {
        None if part.first => {
            tx.execute(
                "INSERT INTO temp.staging (owner, id, plays) VALUES (?1, ?2, 0)",
                params![owner, part.id],
            )?;
            0
        }
        Some((o, id, plays)) if !part.first && o == owner && id == part.id => plays as u64,
        _ => return Err(INTERRUPTED.into()),
    };
    let plays = before + part.insert.len() as u64;
    if plays > MAX_ROWS as u64 {
        return Err("Too many plays in one save.".into());
    }
    {
        let mut songs = Songs::staged(&tx)?;
        let mut insert = tx.prepare(
            "INSERT INTO temp.staged_plays (ended_at, ms_played, song, flags, platform, country) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        )?;
        for play in &part.insert {
            let song = songs.upsert(play)?;
            insert.execute(params![
                play.ended_at(),
                play.ms_played(),
                song,
                play.flags(),
                play.platform(),
                play.country()
            ])?;
        }
    }
    tx.execute("UPDATE temp.staging SET plays = ?1", [plays as i64])?;
    tx.commit()?;
    Ok(plays)
}

/// Names and their indexes in a `load` header, in order of first use.
#[derive(Default)]
struct Table {
    names: Vec<String>,
    index: HashMap<String, u32>,
}

impl Table {
    fn intern(&mut self, name: &str) -> u32 {
        if let Some(&i) = self.index.get(name) {
            return i;
        }
        let i = self.names.len() as u32;
        self.index.insert(name.to_owned(), i);
        self.names.push(name.to_owned());
        i
    }

    /// For the tables the UI indexes with a byte: UNKNOWN for no name, or no room for another.
    fn intern_byte(&mut self, name: Option<&str>) -> u8 {
        match name {
            Some(name) if self.names.len() < UNKNOWN as usize || self.index.contains_key(name) => {
                self.intern(name) as u8
            }
            _ => UNKNOWN,
        }
    }
}

/// A song in a `load` header: [name, artist index, album index, uri, image, duration].
#[derive(Serialize)]
struct Track(
    String,
    u32,
    u32,
    Option<String>,
    Option<String>,
    Option<i64>,
);

/// The JSON header of `load`'s answer.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Header<'a> {
    n: usize,
    tracks: &'a [Track],
    artists: &'a [String],
    albums: &'a [String],
    platforms: &'a [String],
    countries: &'a [String],
    sources: &'a RawValue,
    podcast_ms: i64,
    podcast_plays: i64,
    updated_at: i64,
    extras: &'a RawValue,
}

/// JSON stored in the database, passed on as it is; `fallback` if it isn't valid JSON (the
/// file is the user's to edit).
fn stored_json<'a>(text: &'a str, fallback: &'static str) -> &'a RawValue {
    serde_json::from_str(text)
        .or_else(|_| serde_json::from_str(fallback))
        .expect("the fallback is valid JSON")
}

struct Account {
    sources: String,
    podcast_ms: i64,
    podcast_plays: i64,
    updated_at: i64,
    extras: String,
}

/// An account's plays, as `load` sends them: columns, and the tables they index into.
#[derive(Default)]
struct Columns {
    ts: Vec<f64>,
    ms: Vec<u32>,
    track: Vec<u32>,
    flags: Vec<u8>,
    platform: Vec<u8>,
    country: Vec<u8>,
    tracks: Vec<Track>,
    artists: Table,
    albums: Table,
    platforms: Table,
    countries: Table,
}

/// Text from a column, borrowed from SQLite.
fn text<'r>(row: &'r rusqlite::Row, i: usize) -> rusqlite::Result<&'r str> {
    Ok(row.get_ref(i)?.as_str()?)
}

/// Text or NULL from a column, borrowed from SQLite.
fn text_or_null<'r>(row: &'r rusqlite::Row, i: usize) -> rusqlite::Result<Option<&'r str>> {
    Ok(row.get_ref(i)?.as_str_or_null()?)
}

/// Read an account's plays, oldest first.
fn read_plays(conn: &Connection, owner: &str) -> rusqlite::Result<Columns> {
    let n: i64 = conn.query_row(
        "SELECT COUNT(*) FROM plays WHERE owner = ?1",
        [owner],
        |r| r.get(0),
    )?;
    let n = n as usize;
    let mut c = Columns {
        ts: Vec::with_capacity(n),
        ms: Vec::with_capacity(n),
        track: Vec::with_capacity(n),
        flags: Vec::with_capacity(n),
        platform: Vec::with_capacity(n),
        country: Vec::with_capacity(n),
        ..Columns::default()
    };
    // Each song is read once, the first time a play of it comes up, rather than joined to
    // every play.
    let mut track_of_song: HashMap<i64, u32> = HashMap::new();
    let mut song = conn
        .prepare("SELECT name, artist, album, uri, image, duration_ms FROM songs WHERE id = ?1")?;
    let mut plays = conn.prepare(
        "SELECT ended_at, ms_played, song_id, flags, platform, country
         FROM plays WHERE owner = ?1 ORDER BY ended_at, id",
    )?;
    let mut rows = plays.query([owner])?;
    while let Some(r) = rows.next()? {
        let song_id: i64 = r.get(2)?;
        let track = match track_of_song.get(&song_id) {
            Some(&t) => t,
            None => {
                let found = song
                    .query_row([song_id], |s| {
                        let uri: String = s.get(3)?;
                        Ok(Track(
                            s.get(0)?,
                            c.artists.intern(text(s, 1)?),
                            c.albums.intern(text(s, 2)?),
                            (!uri.is_empty()).then_some(uri),
                            s.get(4)?,
                            s.get(5)?,
                        ))
                    })
                    .optional()?;
                // A play of a song that isn't there (the file was edited by hand) is left out.
                let Some(found) = found else { continue };
                let t = c.tracks.len() as u32;
                c.tracks.push(found);
                track_of_song.insert(song_id, t);
                t
            }
        };
        c.ts.push(r.get::<_, i64>(0)? as f64);
        c.ms.push(r.get::<_, i64>(1)?.clamp(0, u32::MAX as i64) as u32);
        c.track.push(track);
        c.flags.push(r.get::<_, i64>(3)?.clamp(0, 255) as u8);
        c.platform
            .push(c.platforms.intern_byte(text_or_null(r, 4)?));
        c.country.push(c.countries.intern_byte(text_or_null(r, 5)?));
    }
    Ok(c)
}

/// Lay out `load`'s answer (see `load`).
fn encode(account: &Account, c: &Columns) -> Result<Vec<u8>, String> {
    let n = c.ts.len();
    let header = Header {
        n,
        tracks: &c.tracks,
        artists: &c.artists.names,
        albums: &c.albums.names,
        platforms: &c.platforms.names,
        countries: &c.countries.names,
        sources: stored_json(&account.sources, "[]"),
        podcast_ms: account.podcast_ms,
        podcast_plays: account.podcast_plays,
        updated_at: account.updated_at,
        extras: stored_json(&account.extras, "{}"),
    };
    let mut out = Vec::new();
    out.extend_from_slice(MAGIC);
    out.extend_from_slice(&[0; 4]);
    serde_json::to_writer(&mut out, &header).map_err(|e| e.to_string())?;
    // Spaces after the JSON, so the columns start 8-byte aligned for the UI's typed arrays.
    out.resize(out.len().next_multiple_of(8), b' ');
    let header_len = u32::try_from(out.len() - 8).map_err(|_| "This history is too large.")?;
    out[4..8].copy_from_slice(&header_len.to_le_bytes());
    out.reserve_exact(n * BYTES_PER_PLAY);
    for v in &c.ts {
        out.extend_from_slice(&v.to_le_bytes());
    }
    for v in c.ms.iter().chain(&c.track) {
        out.extend_from_slice(&v.to_le_bytes());
    }
    out.extend_from_slice(&c.flags);
    out.extend_from_slice(&c.platform);
    out.extend_from_slice(&c.country);
    Ok(out)
}

/// An account's history as one binary blob for the UI, or an empty blob when there is none.
///
/// Layout (also in docs/DATABASE.md): "SSH1", the header's length as a u32, the JSON header
/// padded with spaces to a multiple of 8 bytes, then the columns, `n` values each: f64
/// ended_at, u32 ms_played, u32 track, u8 flags, u8 platform, u8 country. Numbers are
/// little-endian.
fn load(conn: &Connection, owner: &str) -> Result<Vec<u8>, Failure> {
    check_owner(owner)?;
    let account = conn
        .query_row(
            "SELECT sources, podcast_ms, podcast_plays, updated_at, extras FROM accounts WHERE owner = ?1",
            [owner],
            |r| {
                Ok(Account {
                    sources: r.get(0)?,
                    podcast_ms: r.get(1)?,
                    podcast_plays: r.get(2)?,
                    updated_at: r.get(3)?,
                    extras: r.get(4)?,
                })
            },
        )
        .optional()?;
    let Some(account) = account else {
        return Ok(Vec::new());
    };
    let columns = read_plays(conn, owner)?;
    Ok(encode(&account, &columns)?)
}

/// Remove songs no play refers to any more (the schema promises every song has a play).
fn drop_unused_songs(tx: &Transaction) -> rusqlite::Result<()> {
    tx.execute(
        "DELETE FROM songs WHERE id NOT IN (SELECT song_id FROM plays)",
        [],
    )?;
    Ok(())
}

/// Remove an account and its plays; whether there was anything to remove.
fn erase(conn: &mut Connection, owner: &str) -> rusqlite::Result<bool> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let plays = tx.execute("DELETE FROM plays WHERE owner = ?1", [owner])?;
    let accounts = tx.execute("DELETE FROM accounts WHERE owner = ?1", [owner])?;
    drop_unused_songs(&tx)?;
    tx.commit()?;
    Ok(plays + accounts > 0)
}

fn delete(conn: &mut Connection, owner: &str) -> Result<(), Failure> {
    check_owner(owner)?;
    // A rewrite still being staged holds plays too; it can only be of the history erased now.
    conn.execute_batch(UNSTAGE)?;
    erase(conn, owner)?;
    // Give the space back and leave nothing of the erased history in the files: VACUUM
    // rewrites the database without its free pages, and the checkpoint copies that into the
    // file and empties the write-ahead log, which still holds the erased plays' pages. Even
    // when there was nothing left to erase: an earlier erase may have deleted the plays and
    // then failed here (a full disk, another program writing), and trying again is how the
    // UI finishes it.
    Ok(conn.execute_batch("VACUUM; PRAGMA wal_checkpoint(TRUNCATE);")?)
}

fn counts(conn: &Connection) -> rusqlite::Result<(u64, u64)> {
    let count = |table: &str| {
        conn.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| {
            r.get::<_, i64>(0)
        })
    };
    Ok((count("plays")? as u64, count("songs")? as u64))
}

/// Which file a path names right now. On Linux and macOS a file can be deleted, moved or
/// replaced while the database has it open, and the connection goes on reading and writing the
/// file it opened, which nothing can find any more once the app quits. Windows refuses all
/// three while SQLite has the file open, so existence is enough there.
#[derive(Clone, Copy, Debug, PartialEq)]
struct FileId(u64, u64);

fn file_id(path: &Path) -> std::io::Result<Option<FileId>> {
    let meta = std::fs::metadata(path)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        Ok(Some(FileId(meta.dev(), meta.ino())))
    }
    #[cfg(not(unix))]
    {
        let _ = meta;
        Ok(None)
    }
}

/// The open database and the files it opened.
struct Session {
    conn: Connection,
    file: Option<FileId>,
    /// The write-ahead log, once SQLite has created it.
    log: Option<FileId>,
}

/// What to do with a connection whose files may have been moved (`Session::check`).
enum Moved {
    /// Nothing moved: keep using it.
    No,
    /// Close it and open the file again.
    Reopen,
    /// Close it, delete the log and index it leaves beside a file that isn't its own any more,
    /// then open the file again.
    ReopenWithoutLog,
}

impl Session {
    /// Make the connection safe to keep using, or to close, now that its files may have been
    /// moved. A file that was deleted or moved away is first written out again where it was,
    /// from what the connection still has open; a log that is gone is folded into the file
    /// first, so what only it held isn't lost with it.
    fn check(&mut self, path: &Path) -> Result<Moved, String> {
        let log_path = sidecar(path, "-wal");
        let own_log = self.log.is_some() && file_id(&log_path).ok().flatten() == self.log;
        let file_moved = match file_id(path) {
            Ok(id) if id == self.file => {
                if own_log || self.log.is_none() {
                    return Ok(Moved::No);
                }
                self.conn
                    .execute_batch("PRAGMA wal_checkpoint(TRUNCATE);")
                    .map_err(|e| db_error(&e))?;
                false
            }
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
                if let Some(dir) = path.parent() {
                    std::fs::create_dir_all(dir)
                        .map_err(|e| format!("Couldn't create the history folder: {e}"))?;
                }
                self.conn
                    .execute("VACUUM INTO ?1", [FileName(path)])
                    .map_err(|e| {
                        format!(
                            "The history database file was deleted while Statsify was running, and couldn't be written again: {}",
                            db_error(&e)
                        )
                    })?;
                true
            }
            // Another file in its place (a backup put back): that one is used from now on.
            _ => true,
        };
        // Everything the connection holds is in a file now. Closing must not touch a log that
        // has its log's name but isn't its own.
        let _ = self
            .conn
            .set_db_config(DbConfig::SQLITE_DBCONFIG_NO_CKPT_ON_CLOSE, true);
        // SQLite never folds a log into a file that was moved, nor deletes it then: left where
        // it is, it would be read as the new file's log.
        Ok(if file_moved && own_log {
            Moved::ReopenWithoutLog
        } else {
            Moved::Reopen
        })
    }
}

/// A path as SQLite takes a file name in SQL: text, made of the path's bytes (Linux and macOS
/// paths needn't be UTF-8, and SQLite doesn't need them to be).
struct FileName<'a>(&'a Path);

impl rusqlite::ToSql for FileName<'_> {
    fn to_sql(&self) -> rusqlite::Result<rusqlite::types::ToSqlOutput<'_>> {
        #[cfg(unix)]
        let bytes = {
            use std::os::unix::ffi::OsStrExt;
            self.0.as_os_str().as_bytes()
        };
        #[cfg(not(unix))]
        let bytes = self
            .0
            .to_str()
            .ok_or_else(|| rusqlite::Error::InvalidPath(self.0.to_path_buf()))?
            .as_bytes();
        Ok(rusqlite::types::ToSqlOutput::Borrowed(
            rusqlite::types::ValueRef::Text(bytes),
        ))
    }
}

#[derive(Default)]
struct DbState {
    path: Mutex<Option<PathBuf>>,
    session: Mutex<Option<Session>>,
}

/// What these locks guard is whole at every step (the connection rolls back a transaction
/// that didn't finish), so a panic elsewhere while one was held is no reason to stop.
fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// The open database, created on first use in the app's data folder. Cheap to clone (a shared
/// handle), so a command can hand it to a worker thread.
#[derive(Clone, Default)]
pub struct HistoryDb(Arc<DbState>);

impl HistoryDb {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn set_path(&self, path: PathBuf) {
        *lock(&self.0.path) = Some(path);
    }

    /// Close the database (the app is quitting), after any command still running. SQLite then
    /// folds the write-ahead log into the file and removes it, so the file alone is the whole
    /// history: a backup that copies only it misses nothing. A later command opens it again.
    pub fn close(&self) {
        drop(lock(&self.0.session).take());
    }

    /// Run `f` with the connection, opening the database first if it isn't open yet (if that
    /// fails, the next call tries again). One call at a time. After a failure that opening the
    /// file again could cure, the next call does.
    fn with<T>(&self, f: impl FnOnce(&mut Connection) -> Result<T, Failure>) -> Result<T, String> {
        let mut guard = lock(&self.0.session);
        let path = self.file().ok_or("History storage isn't ready.")?;
        if let Some(session) = guard.as_mut() {
            match session.check(&path)? {
                Moved::No => {}
                Moved::Reopen => *guard = None,
                Moved::ReopenWithoutLog => {
                    *guard = None;
                    for suffix in ["-wal", "-shm"] {
                        let _ = std::fs::remove_file(sidecar(&path, suffix));
                    }
                }
            }
        }
        let session = match &mut *guard {
            Some(session) => session,
            empty => {
                if let Some(dir) = path.parent() {
                    std::fs::create_dir_all(dir)
                        .map_err(|e| format!("Couldn't create the history folder: {e}"))?;
                }
                let conn = open(&path).map_err(|e| e.to_string())?;
                let file = file_id(&path).ok().flatten();
                empty.insert(Session {
                    conn,
                    file,
                    log: None,
                })
            }
        };
        let result = f(&mut session.conn);
        if session.log.is_none() {
            session.log = file_id(&sidecar(&path, "-wal")).ok().flatten();
        }
        match result {
            Ok(value) => Ok(value),
            Err(failure) => {
                if failure.reopen() {
                    *guard = None;
                }
                Err(failure.to_string())
            }
        }
    }

    fn file(&self) -> Option<PathBuf> {
        lock(&self.0.path).clone()
    }

    /// Run `f` on a blocking worker thread with the open connection.
    async fn run<T: Send + 'static>(
        &self,
        f: impl FnOnce(&mut Connection) -> Result<T, Failure> + Send + 'static,
    ) -> Result<T, String> {
        let db = self.clone();
        tauri::async_runtime::spawn_blocking(move || db.with(f))
            .await
            .map_err(|e| format!("The history task failed: {e}"))?
    }
}

#[tauri::command]
pub async fn history_load(
    db: tauri::State<'_, HistoryDb>,
    owner: String,
) -> Result<tauri::ipc::Response, String> {
    db.run(move |conn| load(conn, &owner))
        .await
        .map(tauri::ipc::Response::new)
}

#[tauri::command]
pub async fn history_apply(
    db: tauri::State<'_, HistoryDb>,
    owner: String,
    change: Change,
) -> Result<u64, String> {
    db.run(move |conn| apply(conn, &owner, &change)).await
}

/// Part of a full rewrite too large for one message; `history_apply` with `staged` finishes it.
#[tauri::command]
pub async fn history_stage(
    db: tauri::State<'_, HistoryDb>,
    owner: String,
    stage: Stage,
) -> Result<u64, String> {
    db.run(move |conn| self::stage(conn, &owner, &stage)).await
}

#[tauri::command]
pub async fn history_delete(db: tauri::State<'_, HistoryDb>, owner: String) -> Result<(), String> {
    db.run(move |conn| delete(conn, &owner)).await
}

#[tauri::command]
pub async fn history_info(db: tauri::State<'_, HistoryDb>) -> Result<Info, String> {
    let path = db.file().unwrap_or_default();
    db.run(move |conn| {
        let (plays, songs) = counts(conn)?;
        let bytes = [path.clone(), sidecar(&path, "-wal")]
            .iter()
            .filter_map(|p| std::fs::metadata(p).ok())
            .map(|m| m.len())
            .sum();
        Ok(Info {
            path: path.display().to_string(),
            bytes,
            plays,
            songs,
        })
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn db() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        migrate(&conn).unwrap();
        conn
    }

    fn row(ts: i64, name: &str, flags: u8) -> Play {
        Play(
            ts as f64,
            180_000.0,
            name.into(),
            "Artist".into(),
            "Album".into(),
            Some(format!("spotify:track:{name}")),
            flags,
            Some("windows".into()),
            Some("GB".into()),
            None,
            None,
        )
    }

    fn meta() -> Meta {
        Meta {
            sources: serde_json::json!([{ "kind": "api", "label": "Tracked by this app", "plays": 1, "importedAt": 1 }]),
            podcast_ms: 5.0,
            podcast_plays: 1.0,
            updated_at: 7.0,
            extras: Some(
                serde_json::json!({ "podcasts": { "shows": [{ "n": "Show", "k": "podcast" }], "plays": [[28000000, 5, 0]] } }),
            ),
        }
    }

    fn change(replace: bool, insert: Vec<Play>, delete: Vec<Play>) -> Change {
        Change {
            replace,
            insert,
            delete,
            meta: meta(),
            staged: None,
            expect: None,
        }
    }

    type Decoded = (
        serde_json::Value,
        Vec<f64>,
        Vec<u32>,
        Vec<u32>,
        Vec<u8>,
        Vec<u8>,
        Vec<u8>,
    );

    /// Decode the binary blob the way the UI does.
    fn decode(blob: &[u8]) -> Decoded {
        assert_eq!(&blob[0..4], MAGIC);
        let len = u32::from_le_bytes(blob[4..8].try_into().unwrap()) as usize;
        let header: serde_json::Value = serde_json::from_slice(&blob[8..8 + len]).unwrap();
        let n = header["n"].as_u64().unwrap() as usize;
        let mut off = 8 + len;
        assert_eq!(off % 8, 0, "columns must be 8-byte aligned");
        let ts = (0..n)
            .map(|i| f64::from_le_bytes(blob[off + i * 8..off + i * 8 + 8].try_into().unwrap()))
            .collect();
        off += n * 8;
        let ms = (0..n)
            .map(|i| u32::from_le_bytes(blob[off + i * 4..off + i * 4 + 4].try_into().unwrap()))
            .collect();
        off += n * 4;
        let tr = (0..n)
            .map(|i| u32::from_le_bytes(blob[off + i * 4..off + i * 4 + 4].try_into().unwrap()))
            .collect();
        off += n * 4;
        let flags = blob[off..off + n].to_vec();
        let platform = blob[off + n..off + 2 * n].to_vec();
        let country = blob[off + 2 * n..off + 3 * n].to_vec();
        assert_eq!(blob.len(), off + 3 * n);
        (header, ts, ms, tr, flags, platform, country)
    }

    const T0: i64 = 1_700_000_000_000;

    #[test]
    fn no_history_is_an_empty_blob() {
        assert!(load(&db(), "me").unwrap().is_empty());
    }

    #[test]
    fn saves_and_loads_sorted_with_shared_tables() {
        let mut conn = db();
        let plays = apply(
            &mut conn,
            "me",
            &change(
                true,
                vec![
                    row(T0 + 2_000, "b", 1),
                    row(T0, "a", 0),
                    row(T0 + 1_000, "a", 32),
                ],
                vec![],
            ),
        )
        .unwrap();
        assert_eq!(plays, 3);
        let (header, ts, ms, tr, flags, platform, country) = decode(&load(&conn, "me").unwrap());
        assert_eq!(
            ts,
            vec![T0 as f64, (T0 + 1_000) as f64, (T0 + 2_000) as f64]
        );
        assert_eq!(ms, vec![180_000; 3]);
        assert_eq!(tr, vec![0, 0, 1], "the same song shares one track entry");
        assert_eq!(flags, vec![0, 32, 1]);
        assert_eq!(platform, vec![0, 0, 0]);
        assert_eq!(country, vec![0, 0, 0]);
        assert_eq!(header["tracks"][0][0], "a");
        assert_eq!(header["tracks"][0][3], "spotify:track:a");
        assert_eq!(header["artists"], serde_json::json!(["Artist"]));
        assert_eq!(header["countries"], serde_json::json!(["GB"]));
        assert_eq!(header["sources"][0]["kind"], "api");
        assert_eq!(header["podcastMs"], 5);
        assert_eq!(header["extras"]["podcasts"]["shows"][0]["n"], "Show");
        assert_eq!(header["extras"]["podcasts"]["plays"][0][1], 5);
    }

    #[test]
    fn keeps_extras_optional_and_objects_only() {
        let mut conn = db();
        let mut c = change(true, vec![row(T0, "a", 0)], vec![]);
        c.meta.extras = None;
        apply(&mut conn, "new", &c).unwrap();
        let (header, ..) = decode(&load(&conn, "new").unwrap());
        assert_eq!(header["extras"], serde_json::json!({}));
        // Saved once, then left out of later saves: kept.
        apply(
            &mut conn,
            "me",
            &change(true, vec![row(T0, "a", 0)], vec![]),
        )
        .unwrap();
        apply(&mut conn, "me", &c).unwrap();
        let (header, ..) = decode(&load(&conn, "me").unwrap());
        assert_eq!(header["extras"]["podcasts"]["shows"][0]["n"], "Show");
        c.meta.extras = Some(serde_json::json!([1, 2]));
        assert!(apply(&mut conn, "me", &c).is_err());
        c.meta.extras = Some(serde_json::json!({ "big": "x".repeat(MAX_EXTRAS) }));
        assert!(apply(&mut conn, "me", &c).is_err());
    }

    /// The schema before version 3: no index of plays by song.
    fn schema_v2() -> String {
        let index = SCHEMA.find("-- Removing a song").unwrap();
        let v2 = &SCHEMA[..index];
        assert!(!v2.contains("plays_song"));
        v2.to_string()
    }

    fn has_index(conn: &Connection, name: &str) -> bool {
        conn.query_row(
            "SELECT COUNT(*) FROM sqlite_master WHERE type = 'index' AND name = ?1",
            [name],
            |r| r.get::<_, i64>(0),
        )
        .unwrap()
            == 1
    }

    #[test]
    fn upgrades_a_version_1_file_in_place() {
        let conn = Connection::open_in_memory().unwrap();
        // The v1 accounts table had no extras column.
        let v1 = schema_v2()
            .replace("NOT NULL,            -- unix ms", "NOT NULL             -- unix ms")
            .replace("\n    extras        TEXT NOT NULL DEFAULT '{}'   -- JSON: podcast and audiobook plays per show (v2)", "");
        assert!(!v1.contains("extras"));
        conn.execute_batch(&v1).unwrap();
        conn.pragma_update(None, "user_version", 1).unwrap();
        conn.execute(
            "INSERT INTO accounts (owner, sources, podcast_ms, podcast_plays, updated_at) VALUES ('me', '[]', 9, 2, 1)",
            [],
        )
        .unwrap();
        assert!(
            conn.prepare("SELECT extras FROM accounts").is_err(),
            "the test starts from a v1 file"
        );
        migrate(&conn).unwrap();
        let version: i32 = conn
            .pragma_query_value(None, "user_version", |r| r.get(0))
            .unwrap();
        assert_eq!(version, SCHEMA_VERSION);
        assert!(has_index(&conn, "plays_song"));
        let (header, ..) = decode(&load(&conn, "me").unwrap());
        assert_eq!(header["podcastMs"], 9);
        assert_eq!(header["extras"], serde_json::json!({}));
        // Migrating again is a no-op.
        migrate(&conn).unwrap();
    }

    #[test]
    fn upgrades_a_version_2_file_in_place() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(&schema_v2()).unwrap();
        conn.pragma_update(None, "user_version", 2).unwrap();
        assert!(
            !has_index(&conn, "plays_song"),
            "the test starts from a v2 file"
        );
        let plays = vec![row(T0, "a", 0), row(T0 + 1, "b", 0)];
        apply(&mut conn, "me", &change(true, plays, vec![])).unwrap();
        migrate(&conn).unwrap();
        let version: i32 = conn
            .pragma_query_value(None, "user_version", |r| r.get(0))
            .unwrap();
        assert_eq!(version, SCHEMA_VERSION);
        assert!(has_index(&conn, "plays_song"));
        let (_, ts, ..) = decode(&load(&conn, "me").unwrap());
        assert_eq!(ts.len(), 2);
    }

    /// Removing a song makes SQLite look for plays of it (the foreign key). Without an index
    /// that read every play for each song removed: a full rewrite of a 200k-play history that
    /// dropped 20k songs took most of a minute.
    #[test]
    fn plays_of_a_song_are_found_through_an_index() {
        let conn = db();
        let plan: String = conn
            .query_row(
                "EXPLAIN QUERY PLAN SELECT 1 FROM plays WHERE song_id = ?1",
                [1],
                |r| r.get(3),
            )
            .unwrap();
        assert!(plan.contains("plays_song"), "{plan}");
    }

    /// Loading walks the (owner, time) index in order: no sorting of a whole history.
    #[test]
    fn plays_load_in_index_order_without_sorting() {
        let conn = db();
        let mut stmt = conn
            .prepare(
                "EXPLAIN QUERY PLAN SELECT ended_at, ms_played, song_id, flags, platform, country
                 FROM plays WHERE owner = ?1 ORDER BY ended_at, id",
            )
            .unwrap();
        let plan: Vec<String> = stmt
            .query_map(["me"], |r| r.get(3))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        assert!(
            plan.iter().any(|p| p.contains("plays_owner_time")),
            "{plan:?}"
        );
        assert!(!plan.iter().any(|p| p.contains("TEMP B-TREE")), "{plan:?}");
    }

    /// A file from a newer Statsify is refused before anything is written to it, its journal
    /// mode included.
    #[test]
    fn a_newer_file_is_left_untouched() {
        let dir = std::env::temp_dir().join(format!("ss-newer-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join(FILE_NAME);
        {
            let conn = Connection::open(&path).unwrap();
            conn.execute_batch(SCHEMA).unwrap();
            conn.pragma_update(None, "user_version", SCHEMA_VERSION + 1)
                .unwrap();
        }
        let before = std::fs::read(&path).unwrap();
        let err = open(&path).unwrap_err().to_string();
        assert!(err.contains("newer version of Statsify"), "{err}");
        assert!(
            std::fs::read(&path).unwrap() == before,
            "the file was changed"
        );
        assert!(!path.with_extension("sqlite3-wal").exists());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn database_errors_are_sentences() {
        let error = |code| {
            db_error(&rusqlite::Error::SqliteFailure(
                rusqlite::ffi::Error::new(code),
                None,
            ))
        };
        assert!(error(rusqlite::ffi::SQLITE_BUSY).starts_with("The history database is in use"));
        assert!(error(rusqlite::ffi::SQLITE_CORRUPT)
            .starts_with("The history database file is damaged"));
        assert!(
            error(rusqlite::ffi::SQLITE_NOTADB).starts_with("The history database file is damaged")
        );
        assert!(error(rusqlite::ffi::SQLITE_FULL).starts_with("The disk is full"));
        assert!(error(rusqlite::ffi::SQLITE_READONLY)
            .starts_with("The history database file can't be written to"));
        assert!(error(rusqlite::ffi::SQLITE_IOERR).ends_with(")."));
    }

    #[test]
    fn finishes_an_upgrade_that_was_interrupted() {
        // A version 1 file that already has the extras column: an upgrade that stopped between
        // adding the column and recording the new version.
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(SCHEMA).unwrap();
        conn.pragma_update(None, "user_version", 1).unwrap();
        migrate(&conn).unwrap();
        let version: i32 = conn
            .pragma_query_value(None, "user_version", |r| r.get(0))
            .unwrap();
        assert_eq!(version, SCHEMA_VERSION);
        assert!(has_column(&conn, "accounts", "extras").unwrap());
    }

    #[test]
    fn refuses_a_file_from_a_newer_version() {
        let conn = db();
        conn.pragma_update(None, "user_version", SCHEMA_VERSION + 1)
            .unwrap();
        let err = migrate(&conn).unwrap_err().to_string();
        assert!(err.contains("newer version of Statsify"), "{err}");
        let version: i32 = conn
            .pragma_query_value(None, "user_version", |r| r.get(0))
            .unwrap();
        assert_eq!(version, SCHEMA_VERSION + 1, "the file is left alone");
    }

    #[test]
    fn saves_that_remove_plays_also_remove_unused_songs() {
        let mut conn = db();
        apply(
            &mut conn,
            "me",
            &change(true, vec![row(T0, "a", 0), row(T0 + 1, "b", 0)], vec![]),
        )
        .unwrap();
        // A full rewrite without "a".
        apply(
            &mut conn,
            "me",
            &change(true, vec![row(T0 + 1, "b", 0), row(T0 + 2, "c", 0)], vec![]),
        )
        .unwrap();
        assert_eq!(counts(&conn).unwrap(), (2, 2));
        // An incremental save deleting the last play of "c".
        apply(
            &mut conn,
            "me",
            &change(false, vec![], vec![row(T0 + 2, "c", 0)]),
        )
        .unwrap();
        assert_eq!(counts(&conn).unwrap(), (1, 1));
        let (header, ..) = decode(&load(&conn, "me").unwrap());
        assert_eq!(header["tracks"][0][0], "b");
    }

    #[test]
    fn applies_inserts_and_deletes_incrementally() {
        let mut conn = db();
        apply(
            &mut conn,
            "me",
            &change(
                true,
                vec![row(T0, "a", 0), row(T0, "a", 0), row(T0 + 1, "b", 0)],
                vec![],
            ),
        )
        .unwrap();
        // Delete one of two identical plays, add a new one.
        let plays = apply(
            &mut conn,
            "me",
            &change(false, vec![row(T0 + 5, "c", 0)], vec![row(T0, "a", 0)]),
        )
        .unwrap();
        assert_eq!(plays, 3);
        let (header, ts, ..) = decode(&load(&conn, "me").unwrap());
        assert_eq!(ts, vec![T0 as f64, (T0 + 1) as f64, (T0 + 5) as f64]);
        assert_eq!(header["tracks"].as_array().unwrap().len(), 3);
        // Deleting something that isn't there is a no-op.
        assert_eq!(
            apply(
                &mut conn,
                "me",
                &change(false, vec![], vec![row(T0 + 99, "zzz", 0)])
            )
            .unwrap(),
            3
        );
    }

    #[test]
    fn replace_drops_old_plays_but_keeps_other_accounts() {
        let mut conn = db();
        apply(
            &mut conn,
            "me",
            &change(true, vec![row(T0, "a", 0)], vec![]),
        )
        .unwrap();
        apply(
            &mut conn,
            "you",
            &change(true, vec![row(T0, "a", 0)], vec![]),
        )
        .unwrap();
        assert_eq!(
            apply(
                &mut conn,
                "me",
                &change(true, vec![row(T0 + 1, "b", 0)], vec![])
            )
            .unwrap(),
            1
        );
        let (_, ts, ..) = decode(&load(&conn, "you").unwrap());
        assert_eq!(ts.len(), 1);
    }

    #[test]
    fn fills_in_artwork_and_length_later() {
        let mut conn = db();
        apply(
            &mut conn,
            "me",
            &change(true, vec![row(T0, "a", 0)], vec![]),
        )
        .unwrap();
        let mut with_art = row(T0 + 1, "a", 16);
        with_art.9 = Some("https://i.scdn.co/image/x".into());
        with_art.10 = Some(201_000.0);
        apply(&mut conn, "me", &change(false, vec![with_art], vec![])).unwrap();
        let (header, ..) = decode(&load(&conn, "me").unwrap());
        assert_eq!(header["tracks"].as_array().unwrap().len(), 1);
        assert_eq!(header["tracks"][0][4], "https://i.scdn.co/image/x");
        assert_eq!(header["tracks"][0][5], 201_000);
    }

    #[test]
    fn delete_removes_an_account_and_orphaned_songs() {
        let mut conn = db();
        apply(
            &mut conn,
            "me",
            &change(true, vec![row(T0, "mine", 0)], vec![]),
        )
        .unwrap();
        apply(
            &mut conn,
            "you",
            &change(true, vec![row(T0, "yours", 0)], vec![]),
        )
        .unwrap();
        delete(&mut conn, "me").unwrap();
        assert!(load(&conn, "me").unwrap().is_empty());
        assert_eq!(counts(&conn).unwrap(), (1, 1));
    }

    #[test]
    fn rejects_bad_input_without_partial_writes() {
        let mut conn = db();
        apply(
            &mut conn,
            "me",
            &change(true, vec![row(T0, "a", 0)], vec![]),
        )
        .unwrap();
        assert!(apply(&mut conn, "", &change(false, vec![], vec![])).is_err());
        assert!(apply(&mut conn, "me\n", &change(false, vec![], vec![])).is_err());
        let mut bad = row(T0, "b", 0);
        bad.0 = f64::NAN;
        assert!(apply(
            &mut conn,
            "me",
            &change(false, vec![row(T0 + 1, "ok", 0), bad], vec![])
        )
        .is_err());
        let mut old = row(T0, "b", 0);
        old.0 = 0.0;
        assert!(apply(&mut conn, "me", &change(false, vec![old], vec![])).is_err());
        let (_, ts, ..) = decode(&load(&conn, "me").unwrap());
        assert_eq!(ts.len(), 1, "a rejected save changes nothing");
    }

    #[test]
    fn clips_long_text_on_a_char_boundary() {
        let mut conn = db();
        let mut long = row(T0, "x", 0);
        long.2 = "é".repeat(400);
        apply(&mut conn, "me", &change(true, vec![long], vec![])).unwrap();
        let (header, ..) = decode(&load(&conn, "me").unwrap());
        assert!(header["tracks"][0][0].as_str().unwrap().len() <= MAX_TEXT);
    }

    /// A first import lands in one transaction, which grows the log to about the history's
    /// size: once it is in the file, the next save cuts the log back rather than leaving it that
    /// size on disk until the app quits.
    #[test]
    fn the_log_is_cut_back_after_a_large_save() {
        let folder = Folder::new("log-limit");
        let mut conn = open(&folder.db()).unwrap();
        let big: Vec<Play> = (0..20_000)
            .map(|i| {
                let mut play = row(T0 + i, &format!("{} {i}", "n".repeat(280)), 0);
                play.4 = format!("{} {i}", "b".repeat(280));
                play
            })
            .collect();
        rewrite(&mut conn, "me", &big, 5_000, "r").unwrap();
        let log = sidecar(&folder.db(), "-wal");
        let peak = std::fs::metadata(&log).unwrap().len();
        assert!(
            peak > LOG_LIMIT as u64,
            "the test starts with a large log ({peak})"
        );
        apply(
            &mut conn,
            "me",
            &change(false, vec![row(T0 + 50_000, "small", 0)], vec![]),
        )
        .unwrap();
        let after = std::fs::metadata(&log).unwrap().len();
        assert!(after <= LOG_LIMIT as u64, "the log is still {after} bytes");
        assert_eq!(loaded(&conn).len(), 20_001);
    }

    #[test]
    fn survives_reopening_a_file() {
        let dir = std::env::temp_dir().join(format!("ss-history-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join(FILE_NAME);
        {
            let mut conn = open(&path).unwrap();
            apply(
                &mut conn,
                "me",
                &change(true, vec![row(T0, "a", 0)], vec![]),
            )
            .unwrap();
        }
        let conn = open(&path).unwrap();
        let (_, ts, ..) = decode(&load(&conn, "me").unwrap());
        assert_eq!(ts.len(), 1);
        drop(conn);
        std::fs::remove_dir_all(&dir).ok();
    }

    /// A home folder named in another encoding still holds a working database.
    #[cfg(target_os = "linux")]
    #[test]
    fn opens_a_file_in_a_folder_whose_name_is_not_unicode() {
        use std::os::unix::ffi::OsStrExt;
        let name = [b"ss-caf\xe9-", std::process::id().to_string().as_bytes()].concat();
        let dir = std::env::temp_dir().join(std::ffi::OsStr::from_bytes(&name));
        let db = HistoryDb::new();
        db.set_path(dir.join(FILE_NAME));
        let saved = db.with(|conn| apply(conn, "me", &change(true, vec![row(T0, "a", 0)], vec![])));
        assert_eq!(saved, Ok(1));
        let (_, ts, ..) = decode(&db.with(|conn| load(conn, "me")).unwrap());
        assert_eq!(ts.len(), 1);
        db.close();
        std::fs::remove_dir_all(&dir).ok();
    }

    /// The database file or its write-ahead log that still holds `secret`, if either does.
    fn file_holding(path: &Path, secret: &str) -> Option<PathBuf> {
        [path.to_path_buf(), path.with_extension("sqlite3-wal")]
            .into_iter()
            .find(|file| {
                let bytes = std::fs::read(file).unwrap_or_default();
                bytes.windows(secret.len()).any(|w| w == secret.as_bytes())
            })
    }

    /// Erasing an account leaves none of its history in the database's files, the
    /// write-ahead log included, while the app keeps the database open.
    #[test]
    fn erasing_leaves_no_trace_in_the_files() {
        let dir = std::env::temp_dir().join(format!("ss-erase-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join(FILE_NAME);
        let mut conn = open(&path).unwrap();
        let secret = "Erase me completely";
        let plays = (0..2_000)
            .map(|i| row(T0 + i, &format!("{secret} {i}"), 0))
            .collect();
        apply(&mut conn, "me", &change(true, plays, vec![])).unwrap();
        delete(&mut conn, "me").unwrap();
        assert_eq!(file_holding(&path, secret), None, "erased plays are left");
        drop(conn);
        std::fs::remove_dir_all(&dir).ok();
    }

    /// An erase whose clean-up failed after the plays were deleted (the disk full, another
    /// program writing) reports the failure, and the UI offers to try again. The retry finds
    /// nothing left to delete, but must still clean up what the first one left in the files.
    #[test]
    fn erasing_again_cleans_up_what_a_failed_erase_left() {
        let dir = std::env::temp_dir().join(format!("ss-erase-retry-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join(FILE_NAME);
        let mut conn = open(&path).unwrap();
        let secret = "Erase me on the second try";
        let plays = (0..2_000)
            .map(|i| row(T0 + i, &format!("{secret} {i}"), 0))
            .collect();
        apply(&mut conn, "me", &change(true, plays, vec![])).unwrap();
        // The first attempt: its plays are gone, its clean-up never ran.
        assert!(erase(&mut conn, "me").unwrap());
        assert!(load(&conn, "me").unwrap().is_empty());
        assert!(
            file_holding(&path, secret).is_some(),
            "the test starts with erased plays left in the files"
        );
        delete(&mut conn, "me").unwrap();
        assert_eq!(file_holding(&path, secret), None, "erased plays are left");
        drop(conn);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn an_account_without_plays_loads_as_an_empty_history() {
        let mut conn = db();
        apply(&mut conn, "me", &change(true, vec![], vec![])).unwrap();
        let blob = load(&conn, "me").unwrap();
        let (header, ts, ..) = decode(&blob);
        assert_eq!((header["n"].as_u64(), ts.len()), (Some(0), 0));
        assert_eq!(header["tracks"], serde_json::json!([]));
    }

    #[test]
    fn columns_start_aligned_whatever_the_header_length() {
        let mut lengths = std::collections::HashSet::new();
        for pad in 0..16 {
            let mut conn = db();
            let mut c = change(true, vec![row(T0, "a", 0), row(T0 + 1, "b", 3)], vec![]);
            c.meta.sources = serde_json::json!([{ "label": "x".repeat(pad) }]);
            apply(&mut conn, "me", &c).unwrap();
            let blob = load(&conn, "me").unwrap();
            // decode checks the alignment and every length.
            let (header, ts, _, tr, flags, ..) = decode(&blob);
            assert_eq!(header["sources"][0]["label"], "x".repeat(pad));
            assert_eq!((ts.len(), tr, flags), (2, vec![0, 1], vec![0, 3]));
            let header_len = u32::from_le_bytes(blob[4..8].try_into().unwrap()) as usize;
            let json = &blob[8..8 + header_len];
            lengths.insert((json.iter().rposition(|&b| b != b' ').unwrap() + 1) % 8);
        }
        assert_eq!(lengths.len(), 8, "every amount of padding was tried");
    }

    #[test]
    fn platform_and_country_tables_hold_at_most_255_names() {
        let mut conn = db();
        let plays = (0..300)
            .map(|i| {
                let mut play = row(T0 + i, "a", 0);
                play.7 = Some(format!("platform {i}"));
                if i % 2 == 0 {
                    play.8 = Some(String::new());
                }
                play
            })
            .collect();
        apply(&mut conn, "me", &change(true, plays, vec![])).unwrap();
        let (header, _, _, _, _, platform, country) = decode(&load(&conn, "me").unwrap());
        assert_eq!(header["platforms"].as_array().unwrap().len(), 255);
        assert_eq!(header["platforms"][254], "platform 254");
        assert_eq!(&platform[..3], &[0, 1, 2]);
        assert!(platform[255..].iter().all(|&p| p == UNKNOWN));
        // An empty country is no country.
        assert_eq!(country[0], UNKNOWN);
        assert_eq!(header["countries"][country[1] as usize], "GB");
    }

    #[test]
    fn json_edited_by_hand_falls_back_to_empty_values() {
        let mut conn = db();
        apply(
            &mut conn,
            "me",
            &change(true, vec![row(T0, "a", 0)], vec![]),
        )
        .unwrap();
        conn.execute(
            "UPDATE accounts SET sources = 'not json', extras = '{\"podcasts\":'",
            [],
        )
        .unwrap();
        let (header, ts, ..) = decode(&load(&conn, "me").unwrap());
        assert_eq!(header["sources"], serde_json::json!([]));
        assert_eq!(header["extras"], serde_json::json!({}));
        assert_eq!(ts.len(), 1);
    }

    #[test]
    fn plays_of_songs_that_are_gone_are_left_out() {
        let mut conn = db();
        apply(
            &mut conn,
            "me",
            &change(true, vec![row(T0, "a", 0)], vec![]),
        )
        .unwrap();
        // As a database browser with foreign keys off could leave it.
        conn.execute_batch(
            "PRAGMA foreign_keys = OFF;
             INSERT INTO plays (owner, ended_at, ms_played, song_id) VALUES ('me', 1700000000001, 5, 999);",
        )
        .unwrap();
        let (header, ts, ..) = decode(&load(&conn, "me").unwrap());
        assert_eq!(ts, vec![T0 as f64]);
        assert_eq!(header["n"], 1);
    }

    #[test]
    fn the_latest_artwork_and_length_in_a_save_win() {
        let mut conn = db();
        let mut plays: Vec<Play> = (0..4).map(|i| row(T0 + i, "a", 0)).collect();
        plays[0].9 = Some("https://i.scdn.co/image/old".into());
        plays[1].10 = Some(200_000.0);
        plays[2].9 = Some("https://i.scdn.co/image/new".into());
        // Unknown again, or impossible: what is known is kept.
        plays[3].10 = Some(1e300);
        apply(&mut conn, "me", &change(true, plays, vec![])).unwrap();
        let (header, ..) = decode(&load(&conn, "me").unwrap());
        assert_eq!(header["tracks"][0][4], "https://i.scdn.co/image/new");
        assert_eq!(header["tracks"][0][5], 200_000);
    }

    /// A small deterministic random number generator (xorshift), for the round-trip test.
    struct Random(u64);

    impl Random {
        fn next(&mut self) -> u64 {
            self.0 ^= self.0 << 13;
            self.0 ^= self.0 >> 7;
            self.0 ^= self.0 << 17;
            self.0
        }

        fn below(&mut self, n: u64) -> u64 {
            self.next() % n
        }
    }

    /// A play as `load` gives it back: (ended_at, ms, name, artist, album, uri, flags,
    /// platform, country).
    type Seen = (
        i64,
        u32,
        String,
        String,
        String,
        Option<String>,
        u8,
        Option<String>,
        Option<String>,
    );

    fn seen(play: &Play) -> Seen {
        let (uri, name, artist, album) = play.song();
        (
            play.ended_at(),
            play.ms_played() as u32,
            name.into(),
            artist.into(),
            album.into(),
            (!uri.is_empty()).then(|| uri.into()),
            play.flags(),
            play.platform().map(Into::into),
            play.country().map(Into::into),
        )
    }

    fn loaded(conn: &Connection) -> Vec<Seen> {
        let (header, ts, ms, tr, flags, platform, country) = decode(&load(conn, "me").unwrap());
        let text = |v: &serde_json::Value| v.as_str().map(String::from);
        let name = |table: &str, i: u8| text(&header[table][i as usize]);
        (0..ts.len())
            .map(|i| {
                let track = &header["tracks"][tr[i] as usize];
                (
                    ts[i] as i64,
                    ms[i],
                    text(&track[0]).unwrap(),
                    text(&header["artists"][track[1].as_u64().unwrap() as usize]).unwrap(),
                    text(&header["albums"][track[2].as_u64().unwrap() as usize]).unwrap(),
                    text(&track[3]),
                    flags[i],
                    name("platforms", platform[i]),
                    name("countries", country[i]),
                )
            })
            .collect()
    }

    /// Random saves, as the UI makes them (a first save in chunks, then inserts and deletes,
    /// sometimes a full rewrite), checked against a plain list of the plays that should be
    /// stored. Names include long, multi-byte and empty ones; plays repeat.
    #[test]
    fn random_saves_load_back_exactly() {
        let mut random = Random(0x5EED_CAFE_F00D);
        let names = [
            "a",
            "Ünïcödé",
            "🎵 emoji 🎶",
            "",
            &"é".repeat(200),
            &"x".repeat(299),
            "same",
        ];
        let make = |random: &mut Random| {
            let pick = |random: &mut Random, list: &[&str]| {
                list[random.below(list.len() as u64) as usize].to_string()
            };
            let uri = match random.below(3) {
                0 => None,
                1 => Some(String::new()),
                _ => Some(format!("spotify:track:{}", random.below(5))),
            };
            let platform = ["windows", "", "ios"][random.below(3) as usize];
            Play(
                (T0 + random.below(50) as i64 * 1000) as f64,
                random.below(400_000) as f64,
                pick(random, &names),
                pick(random, &names[..3]),
                pick(random, &names[3..]),
                uri,
                random.below(64) as u8,
                (random.below(4) > 0).then(|| platform.to_string()),
                (random.below(2) == 0).then(|| "SE".to_string()),
                (random.below(2) == 0)
                    .then(|| format!("https://i.scdn.co/image/{}", random.below(3))),
                (random.below(2) == 0).then(|| 1000.0 + random.below(3) as f64),
            )
        };
        let mut conn = db();
        let mut model: Vec<Seen> = Vec::new();
        for round in 0..40 {
            if round == 0 || random.below(10) == 0 {
                let plays: Vec<Play> = (0..random.below(120)).map(|_| make(&mut random)).collect();
                model = plays.iter().map(seen).collect();
                if random.below(4) > 0 {
                    // A full rewrite as the UI sends it: parts staged, then the last one.
                    rewrite(&mut conn, "me", &plays, 25, &format!("round {round}")).unwrap();
                } else {
                    // The older way, still accepted: a first chunk replacing, the rest added.
                    let mut chunks = plays.chunks(25).peekable();
                    if chunks.peek().is_none() {
                        apply(&mut conn, "me", &change(true, vec![], vec![])).unwrap();
                    }
                    let mut first = true;
                    for chunk in chunks {
                        apply(&mut conn, "me", &change(first, chunk.to_vec(), vec![])).unwrap();
                        first = false;
                    }
                }
            } else {
                let insert: Vec<Play> = (0..random.below(20)).map(|_| make(&mut random)).collect();
                // Delete some stored plays, and some that were never stored.
                let mut delete = Vec::new();
                for _ in 0..random.below(15) {
                    if !model.is_empty() && random.below(4) > 0 {
                        let s = model.swap_remove(random.below(model.len() as u64) as usize);
                        delete.push(Play(
                            s.0 as f64, s.1 as f64, s.2, s.3, s.4, s.5, s.6, s.7, s.8, None, None,
                        ));
                    } else {
                        let mut gone = make(&mut random);
                        gone.0 = (T0 - 1) as f64;
                        delete.push(gone);
                    }
                }
                model.extend(insert.iter().map(seen));
                let stored = apply(&mut conn, "me", &change(false, insert, delete)).unwrap();
                assert_eq!(stored, model.len() as u64, "round {round}");
            }
            let mut expected = model.clone();
            expected.sort();
            let got = loaded(&conn);
            assert!(got.windows(2).all(|w| w[0].0 <= w[1].0), "sorted by time");
            let mut got_sorted = got.clone();
            got_sorted.sort();
            assert_eq!(got_sorted, expected, "round {round}");
            // Every stored song is a song some play refers to.
            assert_eq!(
                counts(&conn).unwrap().1 as usize,
                got.iter()
                    .map(|s| (&s.5, &s.2, &s.3, &s.4))
                    .collect::<std::collections::HashSet<_>>()
                    .len(),
                "round {round}"
            );
        }
    }

    /// Quitting closes the database, which folds the write-ahead log into the file: a backup
    /// of the file alone then has every play.
    #[test]
    fn closing_folds_the_log_into_the_file() {
        let dir = std::env::temp_dir().join(format!("ss-close-test-{}", std::process::id()));
        let db = HistoryDb::new();
        db.set_path(dir.join(FILE_NAME));
        let saved = db.with(|conn| apply(conn, "me", &change(true, vec![row(T0, "a", 0)], vec![])));
        assert_eq!(saved, Ok(1));
        let log = dir.join(FILE_NAME).with_extension("sqlite3-wal");
        assert!(log.exists());
        db.close();
        assert!(!log.exists(), "the log is still there");
        // The next command opens it again.
        let (_, ts, ..) = decode(&db.with(|conn| load(conn, "me")).unwrap());
        assert_eq!(ts.len(), 1);
        db.close();
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn handles_a_large_history_quickly() {
        let mut conn = db();
        let rows: Vec<Play> = (0..200_000)
            .map(|i| {
                row(
                    T0 + i * 60_000,
                    &format!("song{}", i % 5_000),
                    (i % 64) as u8,
                )
            })
            .collect();
        let started = std::time::Instant::now();
        apply(&mut conn, "me", &change(true, rows, vec![])).unwrap();
        let saved = started.elapsed();
        let started = std::time::Instant::now();
        let blob = load(&conn, "me").unwrap();
        let loaded = started.elapsed();
        let (header, ts, ..) = decode(&blob);
        assert_eq!(ts.len(), 200_000);
        assert_eq!(header["tracks"].as_array().unwrap().len(), 5_000);
        println!(
            "200k plays: save {saved:?}, load {loaded:?}, {} KB",
            blob.len() / 1024
        );
    }

    /// A fresh folder for one test's files, removed afterwards.
    struct Folder(PathBuf);

    impl Folder {
        fn new(tag: &str) -> Self {
            let dir = std::env::temp_dir().join(format!("ss-unit-{tag}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            Folder(dir)
        }

        fn db(&self) -> PathBuf {
            self.0.join(FILE_NAME)
        }
    }

    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    /// A full rewrite the way `sqliteSave` sends one: every part but the last staged, then the
    /// last with the save that swaps them all in.
    fn rewrite(
        conn: &mut Connection,
        owner: &str,
        plays: &[Play],
        size: usize,
        id: &str,
    ) -> Result<u64, Failure> {
        let parts: Vec<&[Play]> = plays.chunks(size).collect();
        let Some((last, staged)) = parts.split_last() else {
            return apply(conn, owner, &change(true, vec![], vec![]));
        };
        for (k, part) in staged.iter().enumerate() {
            let part = Stage {
                id: id.into(),
                first: k == 0,
                insert: part.to_vec(),
            };
            stage(conn, owner, &part)?;
        }
        let mut finish = change(true, last.to_vec(), vec![]);
        if !staged.is_empty() {
            finish.staged = Some(Staged {
                id: id.into(),
                plays: (plays.len() - last.len()) as u64,
            });
        }
        apply(conn, owner, &finish)
    }

    fn part(id: &str, first: bool, insert: Vec<Play>) -> Stage {
        Stage {
            id: id.into(),
            first,
            insert,
        }
    }

    fn finish(id: &str, plays: u64, insert: Vec<Play>) -> Change {
        let mut c = change(true, insert, vec![]);
        c.staged = Some(Staged {
            id: id.into(),
            plays,
        });
        c
    }

    fn many(from: i64, n: i64, prefix: &str) -> Vec<Play> {
        (0..n)
            .map(|i| row(T0 + from + i, &format!("{prefix} {}", i % 7), 0))
            .collect()
    }

    /// A rewrite sent in parts reaches the history only with its last part, all of it at
    /// once: a crash or a kill between parts (the connection closed) leaves the history as it
    /// was, and finishing then is refused rather than storing the parts that arrived as all of
    /// it.
    #[test]
    fn a_rewrite_in_parts_lands_whole_or_not_at_all() {
        let folder = Folder::new("staged");
        let mut conn = open(&folder.db()).unwrap();
        apply(&mut conn, "me", &change(true, many(0, 10, "old"), vec![])).unwrap();
        let before = loaded(&conn);

        assert_eq!(
            stage(&mut conn, "me", &part("r1", true, many(100, 30, "new"))).unwrap(),
            30
        );
        assert_eq!(
            stage(&mut conn, "me", &part("r1", false, many(200, 30, "new"))).unwrap(),
            60
        );
        assert_eq!(
            loaded(&conn),
            before,
            "staged plays aren't in the history yet"
        );
        // The app is killed here: the next start finds the history as it was.
        drop(conn);
        let mut conn = open(&folder.db()).unwrap();
        assert_eq!(loaded(&conn), before);
        let refused = apply(&mut conn, "me", &finish("r1", 60, many(300, 5, "new")));
        assert_eq!(refused.unwrap_err().to_string(), INTERRUPTED);
        assert_eq!(
            loaded(&conn),
            before,
            "nothing of a refused finish is written"
        );

        // Done properly, every play lands, in order, and the old ones are gone.
        let plays = [
            many(100, 30, "new"),
            many(200, 30, "new"),
            many(300, 5, "new"),
        ]
        .concat();
        assert_eq!(rewrite(&mut conn, "me", &plays, 30, "r2").unwrap(), 65);
        let mut expected: Vec<Seen> = plays.iter().map(seen).collect();
        expected.sort();
        assert_eq!(loaded(&conn), expected);
        assert_eq!(counts(&conn).unwrap(), (65, 7), "the old songs are dropped");
        // Nothing is left staged.
        let staged: i64 = conn
            .query_row("SELECT COUNT(*) FROM temp.sqlite_master", [], |r| r.get(0))
            .unwrap();
        assert_eq!(staged, 0);
    }

    #[test]
    fn a_rewrite_whose_parts_went_astray_is_refused() {
        let mut conn = db();
        apply(&mut conn, "me", &change(true, many(0, 3, "old"), vec![])).unwrap();
        let before = loaded(&conn);
        // A part that continues no rewrite (the first went to an earlier connection).
        let err = stage(&mut conn, "me", &part("r1", false, many(10, 2, "x"))).unwrap_err();
        assert_eq!(err.to_string(), INTERRUPTED);
        stage(&mut conn, "me", &part("r1", true, many(10, 2, "x"))).unwrap();
        // Another account's part, or another rewrite's, doesn't join this one.
        assert!(stage(&mut conn, "you", &part("r1", false, many(20, 2, "x"))).is_err());
        assert!(stage(&mut conn, "me", &part("r0", false, many(20, 2, "x"))).is_err());
        // A count that doesn't match what arrived, another id, or another account.
        for (owner, c) in [
            ("me", finish("r1", 3, vec![])),
            ("me", finish("r9", 2, vec![])),
            ("you", finish("r1", 2, vec![])),
        ] {
            assert_eq!(
                apply(&mut conn, owner, &c).unwrap_err().to_string(),
                INTERRUPTED
            );
            assert_eq!(loaded(&conn), before);
            // A refused finish drops what was staged: the UI starts again from the first part.
            stage(&mut conn, "me", &part("r1", true, many(10, 2, "x"))).unwrap();
        }
        // A new first part starts over: what an unfinished rewrite staged is dropped.
        stage(&mut conn, "me", &part("r2", true, many(30, 4, "y"))).unwrap();
        assert_eq!(apply(&mut conn, "me", &finish("r2", 4, vec![])).unwrap(), 4);
        assert_eq!(loaded(&conn).len(), 4);
        // Staged plays only finish a full rewrite.
        let mut not_replacing = finish("r3", 0, vec![]);
        not_replacing.replace = false;
        assert!(apply(&mut conn, "me", &not_replacing).is_err());
    }

    #[test]
    fn staged_plays_are_checked_like_saved_ones() {
        let mut conn = db();
        let mut bad = row(T0, "b", 0);
        bad.0 = f64::NAN;
        assert!(stage(
            &mut conn,
            "me",
            &part("r", true, vec![row(T0, "a", 0), bad])
        )
        .is_err());
        assert!(stage(&mut conn, "", &part("r", true, vec![])).is_err());
        assert!(stage(&mut conn, "me", &part("", true, vec![])).is_err());
        assert!(stage(&mut conn, "me", &part(&"x".repeat(65), true, vec![])).is_err());
        assert!(stage(&mut conn, "me", &part("a\nb", true, vec![])).is_err());
        // Text is clipped the same way.
        let mut long = row(T0, "x", 0);
        long.2 = "é".repeat(400);
        stage(&mut conn, "me", &part("r", true, vec![long])).unwrap();
        apply(&mut conn, "me", &finish("r", 1, vec![])).unwrap();
        let (header, ..) = decode(&load(&conn, "me").unwrap());
        assert_eq!(header["tracks"][0][0].as_str().unwrap().len(), 300);
    }

    /// The artwork and length a rewrite ends with are those of its latest plays that have them,
    /// whichever part they came in, as in one save.
    #[test]
    fn a_rewrite_in_parts_keeps_the_latest_artwork_and_length() {
        let mut conn = db();
        let mut plays: Vec<Play> = (0..6).map(|i| row(T0 + i, "a", 0)).collect();
        plays[0].9 = Some("https://i.scdn.co/image/old".into());
        plays[1].10 = Some(200_000.0);
        plays[3].9 = Some("https://i.scdn.co/image/new".into());
        plays[5].10 = Some(1e300);
        rewrite(&mut conn, "me", &plays, 2, "r").unwrap();
        let (header, ..) = decode(&load(&conn, "me").unwrap());
        assert_eq!(header["tracks"][0][4], "https://i.scdn.co/image/new");
        assert_eq!(header["tracks"][0][5], 200_000);
        // A song the history already has keeps what a rewrite doesn't know.
        let plain: Vec<Play> = (0..4).map(|i| row(T0 + i, "a", 0)).collect();
        rewrite(&mut conn, "me", &plain, 2, "r2").unwrap();
        let (header, ..) = decode(&load(&conn, "me").unwrap());
        assert_eq!(header["tracks"][0][4], "https://i.scdn.co/image/new");
    }

    /// Staging writes only the connection's own TEMP database: another program writing the
    /// history meanwhile is neither blocked nor in the way.
    #[test]
    fn staging_takes_no_lock_on_the_history_file() {
        let folder = Folder::new("staged-lock");
        let mut conn = open(&folder.db()).unwrap();
        apply(&mut conn, "me", &change(true, many(0, 3, "old"), vec![])).unwrap();
        let other = Connection::open(folder.db()).unwrap();
        other.execute_batch("BEGIN IMMEDIATE;").unwrap();
        conn.busy_timeout(Duration::from_millis(50)).unwrap();
        stage(&mut conn, "me", &part("r", true, many(10, 5, "new"))).unwrap();
        stage(&mut conn, "me", &part("r", false, many(20, 5, "new"))).unwrap();
        // Finishing needs the history file, and waits for it like any save.
        let err = apply(&mut conn, "me", &finish("r", 10, vec![])).unwrap_err();
        assert!(
            err.to_string()
                .starts_with("The history database is in use"),
            "{err}"
        );
        assert!(!err.reopen(), "another program's lock keeps the connection");
        other.execute_batch("COMMIT;").unwrap();
        assert_eq!(loaded(&conn).len(), 3);
        // The UI starts the rewrite again.
        let plays = [many(10, 5, "new"), many(20, 5, "new")].concat();
        assert_eq!(rewrite(&mut conn, "me", &plays, 5, "r2").unwrap(), 10);
    }

    fn expecting(insert: Vec<Play>, plays: u64, updated_at: f64) -> Change {
        let mut c = change(false, insert, vec![]);
        c.expect = Some(Expect { plays, updated_at });
        c
    }

    /// A difference only applies to the history it was computed from. Anything else (the file
    /// replaced, edited, or a save the UI took for failed that went through) is refused with
    /// CHANGED, and the UI reads the history again and redoes its change on top of it.
    #[test]
    fn a_difference_applies_only_to_the_history_it_was_computed_from() {
        let mut conn = db();
        let updated = meta().updated_at;
        // No history at all: nothing to apply a difference to.
        let err = apply(
            &mut conn,
            "me",
            &expecting(vec![row(T0, "a", 0)], 0, updated),
        );
        assert_eq!(err.unwrap_err().to_string(), CHANGED);
        assert!(load(&conn, "me").unwrap().is_empty());
        apply(&mut conn, "me", &change(true, many(0, 3, "a"), vec![])).unwrap();
        for (plays, at) in [(2, updated), (4, updated), (3, updated + 1.0)] {
            let err = apply(
                &mut conn,
                "me",
                &expecting(vec![row(T0 + 50, "b", 0)], plays, at),
            );
            assert_eq!(
                err.unwrap_err().to_string(),
                CHANGED,
                "{plays} plays at {at}"
            );
            assert_eq!(loaded(&conn).len(), 3, "nothing written");
        }
        assert_eq!(
            apply(
                &mut conn,
                "me",
                &expecting(vec![row(T0 + 50, "b", 0)], 3, updated)
            )
            .unwrap(),
            4
        );
        // A time the UI can't have read (an edited file) leaves the count to decide.
        conn.execute("UPDATE accounts SET updated_at = 0", [])
            .unwrap();
        assert_eq!(
            apply(
                &mut conn,
                "me",
                &expecting(vec![row(T0 + 60, "c", 0)], 4, 12345.0)
            )
            .unwrap(),
            5
        );
    }

    /// A write-ahead log whose database file is missing or empty: SQLite would take that for a
    /// new database and delete the log, the latest plays with it.
    #[test]
    fn a_log_without_its_file_is_left_alone() {
        for empty_file in [false, true] {
            let folder = Folder::new(&format!("orphan-{empty_file}"));
            let path = folder.db();
            let log = sidecar(&path, "-wal");
            {
                let mut conn = open(&path).unwrap();
                apply(&mut conn, "me", &change(true, many(0, 50, "kept"), vec![])).unwrap();
                // As after a crash: the log still holds the plays.
                conn.set_db_config(DbConfig::SQLITE_DBCONFIG_NO_CKPT_ON_CLOSE, true)
                    .unwrap();
            }
            let file = std::fs::read(&path).unwrap();
            let wal = std::fs::read(&log).unwrap();
            assert!(!wal.is_empty(), "the test starts with plays in the log");
            if empty_file {
                std::fs::write(&path, b"").unwrap();
            } else {
                std::fs::remove_file(&path).unwrap();
            }
            let db = HistoryDb::new();
            db.set_path(path.clone());
            let err = db.with(|conn| load(conn, "me")).unwrap_err();
            assert!(err.contains("missing or empty, but its log"), "{err}");
            assert!(db
                .with(|conn| apply(conn, "me", &change(true, vec![], vec![])))
                .is_err());
            assert_eq!(std::fs::read(&log).unwrap(), wal, "the log is untouched");
            // Once the file is back, everything is there.
            std::fs::write(&path, &file).unwrap();
            let (_, ts, ..) = decode(&db.with(|conn| load(conn, "me")).unwrap());
            assert_eq!(ts.len(), 50, "empty file: {empty_file}");
            db.close();
        }
    }

    /// A file from a newer Statsify that still has its write-ahead log (it was ended abruptly)
    /// is refused with the log untouched: closing the connection folds a log into the file and
    /// deletes it, which this version mustn't do to a file it doesn't know.
    #[test]
    fn a_newer_file_and_its_log_are_left_untouched() {
        let folder = Folder::new("newer-wal");
        let path = folder.db();
        let log = sidecar(&path, "-wal");
        {
            let mut conn = open(&path).unwrap();
            apply(&mut conn, "me", &change(true, many(0, 20, "a"), vec![])).unwrap();
            conn.pragma_update(None, "user_version", SCHEMA_VERSION + 1)
                .unwrap();
            conn.set_db_config(DbConfig::SQLITE_DBCONFIG_NO_CKPT_ON_CLOSE, true)
                .unwrap();
        }
        let file = std::fs::read(&path).unwrap();
        let wal = std::fs::read(&log).unwrap();
        assert!(!wal.is_empty());
        for _ in 0..2 {
            let db = HistoryDb::new();
            db.set_path(path.clone());
            let err = db.with(|conn| load(conn, "me")).unwrap_err();
            assert!(err.contains("newer version of Statsify"), "{err}");
            let save = db.with(|conn| apply(conn, "me", &change(false, many(99, 1, "b"), vec![])));
            assert!(save.is_err());
            db.close();
            assert_eq!(std::fs::read(&path).unwrap(), file, "the file was changed");
            assert_eq!(std::fs::read(&log).unwrap(), wal, "the log was changed");
        }
    }

    /// On Linux and macOS a file deleted while open goes on taking writes that nothing finds
    /// after the app quits. The history is written out again where it was, and saving goes on.
    #[cfg(unix)]
    #[test]
    fn a_file_deleted_while_open_is_written_again() {
        for with_log in [true, false] {
            let folder = Folder::new(&format!("deleted-{with_log}"));
            let path = folder.db();
            let db = HistoryDb::new();
            db.set_path(path.clone());
            db.with(|conn| apply(conn, "me", &change(true, many(0, 40, "a"), vec![])))
                .unwrap();
            std::fs::remove_file(&path).unwrap();
            if with_log {
                let _ = std::fs::remove_file(sidecar(&path, "-wal"));
                let _ = std::fs::remove_file(sidecar(&path, "-shm"));
            }
            db.with(|conn| apply(conn, "me", &change(false, many(100, 2, "b"), vec![])))
                .unwrap();
            db.close();
            // A restart finds both saves.
            let again = HistoryDb::new();
            again.set_path(path.clone());
            let (_, ts, ..) = decode(&again.with(|conn| load(conn, "me")).unwrap());
            assert_eq!(ts.len(), 42, "log deleted too: {with_log}");
            let integrity: String = again
                .with(|conn| Ok(conn.query_row("PRAGMA integrity_check", [], |r| r.get(0))?))
                .unwrap();
            assert_eq!(integrity, "ok");
            again.close();
        }
    }

    /// A file replaced while open (a backup put back) is the one used from then on: no more
    /// writes to the replaced one, which nothing would find after the app quits, and its log is
    /// never applied to the new file.
    #[cfg(unix)]
    #[test]
    fn a_file_replaced_while_open_is_the_one_used() {
        let folder = Folder::new("replaced");
        let path = folder.db();
        let backup = folder.0.join("backup.sqlite3");
        let db = HistoryDb::new();
        db.set_path(path.clone());
        db.with(|conn| apply(conn, "me", &change(true, many(0, 30, "a"), vec![])))
            .unwrap();
        db.close();
        std::fs::copy(&path, &backup).unwrap();
        db.with(|conn| apply(conn, "me", &change(false, many(100, 5, "b"), vec![])))
            .unwrap();
        // The backup goes back in place of the file, its log left where it was.
        std::fs::rename(&backup, &path).unwrap();
        let (_, ts, ..) = decode(&db.with(|conn| load(conn, "me")).unwrap());
        assert_eq!(ts.len(), 30, "the history of the file now in place");
        db.with(|conn| apply(conn, "me", &change(false, many(200, 1, "c"), vec![])))
            .unwrap();
        db.close();
        let again = HistoryDb::new();
        again.set_path(path.clone());
        let (_, ts, ..) = decode(&again.with(|conn| load(conn, "me")).unwrap());
        assert_eq!(ts.len(), 31);
        let integrity: String = again
            .with(|conn| Ok(conn.query_row("PRAGMA integrity_check", [], |r| r.get(0))?))
            .unwrap();
        assert_eq!(integrity, "ok");
        again.close();
    }

    /// The log deleted while the database is open: what it held is folded into the file first,
    /// so a crash afterwards can't lose it.
    #[cfg(unix)]
    #[test]
    fn a_log_deleted_while_open_is_folded_in_first() {
        let folder = Folder::new("log-deleted");
        let path = folder.db();
        let db = HistoryDb::new();
        db.set_path(path.clone());
        db.with(|conn| apply(conn, "me", &change(true, many(0, 25, "a"), vec![])))
            .unwrap();
        std::fs::remove_file(sidecar(&path, "-wal")).unwrap();
        db.with(|conn| apply(conn, "me", &change(false, many(100, 1, "b"), vec![])))
            .unwrap();
        // Killed now: the file and the new log must hold all 26.
        let file = std::fs::read(&path).unwrap();
        let wal = std::fs::read(sidecar(&path, "-wal")).unwrap_or_default();
        db.close();
        let copy = Folder::new("log-deleted-copy");
        std::fs::write(copy.db(), file).unwrap();
        std::fs::write(sidecar(&copy.db(), "-wal"), wal).unwrap();
        let conn = open(&copy.db()).unwrap();
        assert_eq!(loaded(&conn).len(), 26);
    }

    /// A full disk (here a database not allowed to grow) refuses the save in words, keeps the
    /// history as it was, and the next save works once there is room.
    #[test]
    fn a_full_disk_refuses_a_save_and_keeps_the_history() {
        let folder = Folder::new("full");
        let mut conn = open(&folder.db()).unwrap();
        apply(&mut conn, "me", &change(true, many(0, 100, "a"), vec![])).unwrap();
        let before = loaded(&conn);
        let pages: i64 = conn
            .query_row("PRAGMA page_count", [], |r| r.get(0))
            .unwrap();
        conn.pragma_update(None, "max_page_count", pages).unwrap();
        let big: Vec<Play> = (0..5_000)
            .map(|i| {
                row(
                    T0 + 1_000 + i,
                    &format!("{} {i}", "long name ".repeat(20)),
                    0,
                )
            })
            .collect();
        let err = apply(&mut conn, "me", &change(false, big.clone(), vec![])).unwrap_err();
        assert!(err.to_string().starts_with("The disk is full"), "{err}");
        assert_eq!(loaded(&conn), before);
        // A rewrite in parts stages fine and is refused as a whole when it is finished.
        let all = [many(0, 100, "a"), big.clone()].concat();
        let err = rewrite(&mut conn, "me", &all, 1_000, "r").unwrap_err();
        assert!(err.to_string().starts_with("The disk is full"), "{err}");
        assert_eq!(loaded(&conn), before);
        conn.pragma_update(None, "max_page_count", 1_000_000)
            .unwrap();
        assert_eq!(rewrite(&mut conn, "me", &all, 1_000, "r").unwrap(), 5_100);
        let integrity: String = conn
            .query_row("PRAGMA integrity_check", [], |r| r.get(0))
            .unwrap();
        assert_eq!(integrity, "ok");
    }

    /// Another program holding the write lock longer than the wait: the save is refused in
    /// words, loading still works (WAL readers don't wait for writers), and the save works once
    /// the lock is gone.
    #[test]
    fn a_long_lock_by_another_program_refuses_saves_until_it_ends() {
        let folder = Folder::new("locked");
        let mut conn = open(&folder.db()).unwrap();
        apply(&mut conn, "me", &change(true, many(0, 10, "a"), vec![])).unwrap();
        conn.busy_timeout(Duration::from_millis(100)).unwrap();
        let other = Connection::open(folder.db()).unwrap();
        other
            .execute_batch("BEGIN IMMEDIATE; DELETE FROM plays;")
            .unwrap();
        let err = apply(&mut conn, "me", &change(false, many(50, 1, "b"), vec![])).unwrap_err();
        assert!(
            err.to_string()
                .starts_with("The history database is in use by another program"),
            "{err}"
        );
        assert_eq!(loaded(&conn).len(), 10, "readers see the last commit");
        assert!(delete(&mut conn, "me").is_err());
        other.execute_batch("ROLLBACK;").unwrap();
        assert_eq!(
            apply(&mut conn, "me", &change(false, many(50, 1, "b"), vec![])).unwrap(),
            11
        );
    }

    #[test]
    fn opens_a_file_in_a_folder_with_a_unicode_name() {
        let folder = Folder::new("Música 音楽 🎵 Ünïcödé");
        let db = HistoryDb::new();
        db.set_path(folder.db());
        let saved = db.with(|conn| apply(conn, "me", &change(true, many(0, 3, "a"), vec![])));
        assert_eq!(saved, Ok(3));
        db.close();
        let (_, ts, ..) = decode(&db.with(|conn| load(conn, "me")).unwrap());
        assert_eq!(ts.len(), 3);
        db.close();
    }

    /// Root writes to read-only files, so these mean something only for a normal user (CI).
    #[cfg(unix)]
    fn writes_ignore_permissions(folder: &Folder) -> bool {
        use std::os::unix::fs::PermissionsExt;
        let probe = folder.0.join("probe");
        std::fs::write(&probe, b"x").unwrap();
        std::fs::set_permissions(&probe, std::fs::Permissions::from_mode(0o444)).unwrap();
        let ignored = std::fs::OpenOptions::new().write(true).open(&probe).is_ok();
        std::fs::remove_file(&probe).unwrap();
        ignored
    }

    /// A database opened while its file was read-only stays read-only: once the file is
    /// writable again, saving works without a restart, and nothing was lost meanwhile.
    #[cfg(unix)]
    #[test]
    fn a_read_only_file_is_saved_to_once_it_is_writable_again() {
        use std::os::unix::fs::PermissionsExt;
        let folder = Folder::new("read-only");
        if writes_ignore_permissions(&folder) {
            return;
        }
        let path = folder.db();
        let db = HistoryDb::new();
        db.set_path(path.clone());
        db.with(|conn| apply(conn, "me", &change(true, many(0, 10, "a"), vec![])))
            .unwrap();
        db.close();
        let mode = |m| std::fs::set_permissions(&path, std::fs::Permissions::from_mode(m)).unwrap();
        mode(0o444);
        let (_, ts, ..) = decode(&db.with(|conn| load(conn, "me")).unwrap());
        assert_eq!(ts.len(), 10, "a read-only file still shows its history");
        let err = db
            .with(|conn| apply(conn, "me", &change(false, many(50, 1, "b"), vec![])))
            .unwrap_err();
        assert!(
            err.starts_with("The history database file can't be written to"),
            "{err}"
        );
        mode(0o644);
        let saved = db.with(|conn| apply(conn, "me", &change(false, many(50, 1, "b"), vec![])));
        assert_eq!(saved, Ok(11));
        db.close();
    }

    /// A folder that can't be written to (the log can't be created) or that is missing: the
    /// error says so, and the next try works once it is put right.
    #[cfg(unix)]
    #[test]
    fn a_read_only_or_missing_folder_is_retried_once_it_is_fixed() {
        use std::os::unix::fs::PermissionsExt;
        let folder = Folder::new("read-only-folder");
        if writes_ignore_permissions(&folder) {
            return;
        }
        let dir = folder.0.join("data");
        let path = dir.join(FILE_NAME);
        let db = HistoryDb::new();
        db.set_path(path.clone());
        db.with(|conn| apply(conn, "me", &change(true, many(0, 10, "a"), vec![])))
            .unwrap();
        db.close();
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o555)).unwrap();
        let err = db.with(|conn| load(conn, "me"));
        std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o755)).unwrap();
        let err = err.unwrap_err();
        assert!(err.starts_with("The history database"), "{err}");
        let (_, ts, ..) = decode(&db.with(|conn| load(conn, "me")).unwrap());
        assert_eq!(ts.len(), 10);
        db.close();
        // The parent can't be written to: the folder can't be created.
        std::fs::remove_dir_all(&dir).unwrap();
        std::fs::set_permissions(&folder.0, std::fs::Permissions::from_mode(0o555)).unwrap();
        let err = db.with(|conn| load(conn, "me"));
        std::fs::set_permissions(&folder.0, std::fs::Permissions::from_mode(0o755)).unwrap();
        assert!(err
            .unwrap_err()
            .starts_with("Couldn't create the history folder"));
        assert!(db.with(|conn| load(conn, "me")).unwrap().is_empty());
        db.close();
    }

    /// The schema exactly as Statsify 1.0.0 to 1.1.1 created it (version 2).
    const SHIPPED_V2: &str = r#"
CREATE TABLE IF NOT EXISTS accounts (
    owner         TEXT PRIMARY KEY NOT NULL,   -- Spotify user id
    sources       TEXT NOT NULL DEFAULT '[]',  -- JSON: where this history came from
    podcast_ms    INTEGER NOT NULL DEFAULT 0,  -- podcast listening (not stored per play)
    podcast_plays INTEGER NOT NULL DEFAULT 0,
    updated_at    INTEGER NOT NULL,            -- unix ms
    extras        TEXT NOT NULL DEFAULT '{}'   -- JSON: podcast and audiobook plays per show (v2)
);
CREATE TABLE IF NOT EXISTS songs (
    id          INTEGER PRIMARY KEY,
    uri         TEXT NOT NULL DEFAULT '',      -- spotify:track:..., '' when unknown
    name        TEXT NOT NULL,
    artist      TEXT NOT NULL,
    album       TEXT NOT NULL,
    image       TEXT,                          -- album artwork URL, when known
    duration_ms INTEGER                        -- track length, when known
);
CREATE UNIQUE INDEX IF NOT EXISTS songs_identity ON songs (uri, name, artist, album);
CREATE TABLE IF NOT EXISTS plays (
    id        INTEGER PRIMARY KEY,
    owner     TEXT NOT NULL REFERENCES accounts (owner) ON DELETE CASCADE,
    ended_at  INTEGER NOT NULL,                -- unix ms when the play ended
    ms_played INTEGER NOT NULL,
    song_id   INTEGER NOT NULL REFERENCES songs (id),
    flags     INTEGER NOT NULL DEFAULT 0,      -- 1 skipped, 2 shuffle, 4 offline, 8 incognito,
                                               -- 16 estimated length, 32 played to the end
    platform  TEXT,
    country   TEXT
);
CREATE INDEX IF NOT EXISTS plays_owner_time ON plays (owner, ended_at);
"#;
    /// The schema exactly as Statsify 1.2.0 to 1.2.2 created it (version 3).
    const SHIPPED_V3: &str = r#"
CREATE TABLE IF NOT EXISTS accounts (
    owner         TEXT PRIMARY KEY NOT NULL,   -- Spotify user id
    sources       TEXT NOT NULL DEFAULT '[]',  -- JSON: where this history came from
    podcast_ms    INTEGER NOT NULL DEFAULT 0,  -- podcast listening (not stored per play)
    podcast_plays INTEGER NOT NULL DEFAULT 0,
    updated_at    INTEGER NOT NULL,            -- unix ms
    extras        TEXT NOT NULL DEFAULT '{}'   -- JSON: podcast and audiobook plays per show (v2)
);
CREATE TABLE IF NOT EXISTS songs (
    id          INTEGER PRIMARY KEY,
    uri         TEXT NOT NULL DEFAULT '',      -- spotify:track:..., '' when unknown
    name        TEXT NOT NULL,
    artist      TEXT NOT NULL,
    album       TEXT NOT NULL,
    image       TEXT,                          -- album artwork URL, when known
    duration_ms INTEGER                        -- track length, when known
);
CREATE UNIQUE INDEX IF NOT EXISTS songs_identity ON songs (uri, name, artist, album);
CREATE TABLE IF NOT EXISTS plays (
    id        INTEGER PRIMARY KEY,
    owner     TEXT NOT NULL REFERENCES accounts (owner) ON DELETE CASCADE,
    ended_at  INTEGER NOT NULL,                -- unix ms when the play ended
    ms_played INTEGER NOT NULL,
    song_id   INTEGER NOT NULL REFERENCES songs (id),
    flags     INTEGER NOT NULL DEFAULT 0,      -- 1 skipped, 2 shuffle, 4 offline, 8 incognito,
                                               -- 16 estimated length, 32 played to the end
    platform  TEXT,
    country   TEXT
);
CREATE INDEX IF NOT EXISTS plays_owner_time ON plays (owner, ended_at);
-- Removing a song makes SQLite check that no play refers to it (the foreign key): without this
-- index, by reading every play (v3).
CREATE INDEX IF NOT EXISTS plays_song ON plays (song_id);
"#;

    /// A song as the shipped versions stored it: (uri, name, artist, album, image, duration).
    type StoredSong = (String, String, String, String, Option<String>, Option<i64>);
    /// A play: (owner, ended_at, ms_played, index into the songs, flags, platform, country).
    type StoredPlay = (
        &'static str,
        i64,
        i64,
        usize,
        i64,
        Option<&'static str>,
        Option<&'static str>,
    );
    /// One owner's row of the accounts table: (owner, sources, podcast_ms, podcast_plays,
    /// updated_at, extras).
    type StoredOwner = (&'static str, &'static str, i64, i64, i64, &'static str);

    struct Shipped {
        owners: Vec<StoredOwner>,
        songs: Vec<StoredSong>,
        plays: Vec<StoredPlay>,
    }

    /// Several accounts' histories, with what real ones hold: songs without a URI, artwork or
    /// length, a length only 1.0 to 1.1 could store (they kept any positive one), names of
    /// every kind and the longest kept, plays repeated, podcasts, sources from each kind of
    /// import, and an account whose plays were all removed.
    fn shipped() -> Shipped {
        let uris = [
            "spotify:track:4uLU6hMCjMI75M1A2tKUQC",
            "",
            "spotify:track:0000000000000000000002",
        ];
        let names = [
            "Song",
            "Ünïcödé 曲",
            "🎵 emoji 🎶",
            "\"quoted\" & <b>tags</b>",
            "O'Brien; DROP TABLE plays;--",
        ];
        let songs: Vec<StoredSong> = (0..240)
            .map(|i| {
                let name = if i == 7 {
                    "é".repeat(150)
                } else {
                    format!("{} {i}", names[i % names.len()])
                };
                let image = (i % 3 != 0)
                    .then(|| format!("https://i.scdn.co/image/ab67616d0000b273{i:024}"));
                let duration = match i % 5 {
                    0 => None,
                    4 if i == 9 => Some(i64::MAX),
                    _ => Some(120_000 + i as i64 * 997),
                };
                // Spotify's URIs, and none for local files and some exports.
                let uri = match uris[i % uris.len()] {
                    _ if i % 4 == 1 => String::new(),
                    "" => String::new(),
                    uri => format!("{uri}{i}"),
                };
                (
                    uri,
                    name,
                    format!("Artist {}", i % 37),
                    format!("Album {}", i % 61),
                    image,
                    duration,
                )
            })
            .collect();
        let mut random = Random(0xF17E_5EED);
        let mut plays: Vec<StoredPlay> = Vec::new();
        for (owner, n, used) in [("alice", 3_000, 240), ("bob", 600, 120)] {
            for _ in 0..n {
                let at = 1_420_070_400_000 + random.below(300_000_000_000) as i64;
                let platform = [
                    None,
                    Some("windows"),
                    Some("Android OS 14 API 34"),
                    Some("iOS 17.4 (iPhone15,2)"),
                ][random.below(4) as usize];
                let country = [None, Some("GB"), Some("SE")][random.below(3) as usize];
                let play = (
                    owner,
                    at,
                    random.below(400_000) as i64,
                    random.below(used) as usize,
                    random.below(64) as i64,
                    platform,
                    country,
                );
                plays.push(play);
                // Now and then the same play twice (two exports, or one listed twice).
                if random.below(50) == 0 {
                    plays.push(play);
                }
            }
        }
        // Every song has a play: the shipped versions removed songs nothing played.
        for i in 0..songs.len() {
            plays.push((
                "alice",
                1_600_000_000_000 + i as i64,
                31_000,
                i,
                16,
                None,
                None,
            ));
        }
        let owners = vec![
            (
                "alice",
                r#"[{"kind":"extended","label":"Extended streaming history","plays":3000,"importedAt":1700000000000},{"kind":"api","label":"Tracked by this app","plays":240,"importedAt":1700000500000}]"#,
                7_200_000,
                3,
                1_700_000_500_000,
                r#"{"podcasts":{"shows":[{"n":"The Daily","k":"podcast"},{"n":"A Book","k":"audiobook"}],"plays":[[28333333,1800000,0],[28333400,3600000,1]]}}"#,
            ),
            (
                "bob",
                r#"[{"kind":"account","label":"Account data","plays":600,"importedAt":1690000000000}]"#,
                0,
                0,
                1_690_000_000_000,
                "{}",
            ),
            ("carol", "[]", 0, 0, 1_680_000_000_000, "{}"),
        ];
        Shipped {
            owners,
            songs,
            plays,
        }
    }

    /// Make a history file the way a shipped version (`version` 2: 1.0.0 to 1.1.1, 3: 1.2.0 to
    /// 1.2.2) did: its steps to open the file, its schema, its rows. With `log`, the app ended
    /// without closing the database (1.0 to 1.1 never closed it; any version is ended abruptly
    /// when Windows shuts down or updates it): the later plays are only in the write-ahead log.
    fn shipped_file(path: &Path, version: i32, data: &Shipped, log: bool) {
        let conn = Connection::open(path).unwrap();
        conn.busy_timeout(Duration::from_secs(5)).unwrap();
        // 1.0 to 1.1 switched to WAL before creating the schema, 1.2 after.
        if version == 2 {
            conn.pragma_update(None, "journal_mode", "WAL").unwrap();
            conn.pragma_update(None, "synchronous", "NORMAL").unwrap();
        }
        conn.pragma_update(None, "foreign_keys", "ON").unwrap();
        let tx = Transaction::new_unchecked(&conn, TransactionBehavior::Immediate).unwrap();
        tx.execute_batch(if version == 2 { SHIPPED_V2 } else { SHIPPED_V3 })
            .unwrap();
        tx.pragma_update(None, "user_version", version).unwrap();
        tx.commit().unwrap();
        if version == 3 {
            conn.pragma_update(None, "journal_mode", "WAL").unwrap();
            conn.pragma_update(None, "synchronous", "NORMAL").unwrap();
        }
        for a in &data.owners {
            conn.execute(
                "INSERT INTO accounts (owner, sources, podcast_ms, podcast_plays, updated_at, extras) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![a.0, a.1, a.2, a.3, a.4, a.5],
            )
            .unwrap();
        }
        let mut ids = Vec::new();
        for s in &data.songs {
            ids.push(
                conn.query_row(
                    "INSERT INTO songs (uri, name, artist, album, image, duration_ms) VALUES (?1, ?2, ?3, ?4, ?5, ?6) RETURNING id",
                    params![s.0, s.1, s.2, s.3, s.4, s.5],
                    |r| r.get::<_, i64>(0),
                )
                .unwrap(),
            );
        }
        let half = data.plays.len() / 2;
        for (k, p) in data.plays.iter().enumerate() {
            if log && k == half {
                // What came before is in the file; what follows stays in the log.
                conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);")
                    .unwrap();
            }
            conn.execute(
                "INSERT INTO plays (owner, ended_at, ms_played, song_id, flags, platform, country) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![p.0, p.1, p.2, ids[p.3], p.4, p.5, p.6],
            )
            .unwrap();
        }
        if log {
            conn.set_db_config(DbConfig::SQLITE_DBCONFIG_NO_CKPT_ON_CLOSE, true)
                .unwrap();
        }
    }

    /// A play as it should load: the play's fields and its song's.
    type Loaded = (
        i64,
        u32,
        String,
        String,
        String,
        Option<String>,
        Option<String>,
        Option<i64>,
        u8,
        Option<String>,
        Option<String>,
    );

    fn expected(data: &Shipped, owner: &str) -> Vec<Loaded> {
        let mut plays: Vec<Loaded> = data
            .plays
            .iter()
            .filter(|p| p.0 == owner)
            .map(|p| {
                let s = &data.songs[p.3];
                (
                    p.1,
                    p.2 as u32,
                    s.1.clone(),
                    s.2.clone(),
                    s.3.clone(),
                    (!s.0.is_empty()).then(|| s.0.clone()),
                    s.4.clone(),
                    s.5,
                    p.4 as u8,
                    p.5.map(Into::into),
                    p.6.map(Into::into),
                )
            })
            .collect();
        // Oldest first; plays at the same moment in the order they were saved.
        plays.sort_by_key(|p| p.0);
        plays
    }

    fn loaded_from(blob: &[u8]) -> Vec<Loaded> {
        let (header, ts, ms, tr, flags, platform, country) = decode(blob);
        let text = |v: &serde_json::Value| v.as_str().map(String::from);
        (0..ts.len())
            .map(|i| {
                let t = &header["tracks"][tr[i] as usize];
                (
                    ts[i] as i64,
                    ms[i],
                    text(&t[0]).unwrap(),
                    text(&header["artists"][t[1].as_u64().unwrap() as usize]).unwrap(),
                    text(&header["albums"][t[2].as_u64().unwrap() as usize]).unwrap(),
                    text(&t[3]),
                    text(&t[4]),
                    t[5].as_i64(),
                    flags[i],
                    text(&header["platforms"][platform[i] as usize]),
                    text(&header["countries"][country[i] as usize]),
                )
            })
            .collect()
    }

    /// A file from every version of Statsify that shipped, closed properly or left with its
    /// write-ahead log, opens with this version with every play, song, account and setting
    /// kept, is upgraded once, and takes saves afterwards.
    #[test]
    fn files_from_every_shipped_version_open_with_everything_kept() {
        let data = shipped();
        for (version, log) in [(2, false), (2, true), (3, false), (3, true)] {
            let folder = Folder::new(&format!("shipped-{version}-{log}"));
            shipped_file(&folder.db(), version, &data, log);
            assert_eq!(sidecar(&folder.db(), "-wal").exists(), log);
            let db = HistoryDb::new();
            db.set_path(folder.db());
            for stored in &data.owners {
                let owner = stored.0;
                let blob = db.with(|conn| load(conn, owner)).unwrap();
                let (header, ..) = decode(&blob);
                assert_eq!(
                    loaded_from(&blob),
                    expected(&data, owner),
                    "{owner}, version {version}, log {log}"
                );
                let sources: serde_json::Value = serde_json::from_str(stored.1).unwrap();
                let extras: serde_json::Value = serde_json::from_str(stored.5).unwrap();
                assert_eq!(header["sources"], sources);
                assert_eq!(header["extras"], extras);
                assert_eq!(
                    (
                        header["podcastMs"].as_i64(),
                        header["podcastPlays"].as_i64(),
                        header["updatedAt"].as_i64()
                    ),
                    (Some(stored.2), Some(stored.3), Some(stored.4))
                );
            }
            let (version_now, integrity): (i32, String) = db
                .with(|conn| {
                    let v = conn.pragma_query_value(None, "user_version", |r| r.get(0))?;
                    let i = conn.query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
                    Ok((v, i))
                })
                .unwrap();
            assert_eq!((version_now, integrity.as_str()), (SCHEMA_VERSION, "ok"));
            assert_eq!(
                db.with(|conn| Ok(counts(conn)?)).unwrap(),
                (data.plays.len() as u64, data.songs.len() as u64)
            );
            // The UI's next save, computed from what it loaded.
            let bob = expected(&data, "bob").len() as u64;
            let mut next = change(false, vec![row(1_700_000_600_000, "new", 0)], vec![]);
            next.expect = Some(Expect {
                plays: bob,
                updated_at: 1_690_000_000_000.0,
            });
            assert_eq!(db.with(|conn| apply(conn, "bob", &next)), Ok(bob + 1));
            db.close();
            // Opened again: upgraded once, everything still there.
            assert!(!sidecar(&folder.db(), "-wal").exists());
            let again = HistoryDb::new();
            again.set_path(folder.db());
            assert_eq!(
                loaded_from(&again.with(|conn| load(conn, "alice")).unwrap()),
                expected(&data, "alice")
            );
            again.close();
        }
    }
}
