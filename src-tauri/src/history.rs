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
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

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

/// One save from the UI (`history_apply`).
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Change {
    /// Replace all of this account's plays (first save, or a save without a known previous state).
    replace: bool,
    insert: Vec<Play>,
    delete: Vec<Play>,
    meta: Meta,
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

/// A database error as a sentence the UI can show (it ends up in "Listening history can't be
/// saved right now: ..."), with SQLite's own words for the developer log.
fn db_error(err: rusqlite::Error) -> String {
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

fn open(path: &Path) -> Result<Connection, String> {
    let conn = Connection::open(path).map_err(db_error)?;
    conn.busy_timeout(BUSY_TIMEOUT).map_err(db_error)?;
    // Before anything else: a file from a newer Statsify is refused untouched.
    migrate(&conn)?;
    // WAL: fast appends, and a crash mid-write can't corrupt earlier history. NORMAL is as
    // safe with WAL (a power cut can lose only the last save) and syncs far less often.
    conn.pragma_update(None, "journal_mode", "WAL")
        .map_err(db_error)?;
    conn.pragma_update(None, "synchronous", "NORMAL")
        .map_err(db_error)?;
    Ok(conn)
}

fn has_column(conn: &Connection, table: &str, column: &str) -> rusqlite::Result<bool> {
    let mut stmt = conn.prepare(&format!("PRAGMA table_info({table})"))?;
    let mut names = stmt.query_map([], |r| r.get::<_, String>(1))?;
    names.try_fold(false, |found, name| Ok(found || name? == column))
}

/// Create or upgrade the schema. One transaction, so a crash mid-upgrade leaves the old
/// version intact; each step is also safe to repeat.
fn migrate(conn: &Connection) -> Result<(), String> {
    conn.pragma_update(None, "foreign_keys", "ON")
        .map_err(db_error)?;
    let version: i32 = conn
        .pragma_query_value(None, "user_version", |r| r.get(0))
        .map_err(db_error)?;
    if version > SCHEMA_VERSION {
        // Written by a newer Statsify: writing to a schema this version doesn't know could
        // damage it, so the UI is told and stops saving instead.
        return Err(format!(
            "This history file is from a newer version of Statsify (schema {version}). Update Statsify to use it."
        ));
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
    step().map_err(db_error)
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
    fn new(tx: &'c Transaction) -> rusqlite::Result<Self> {
        Ok(Self {
            find: tx.prepare(
                "SELECT id FROM songs WHERE uri = ?1 AND name = ?2 AND artist = ?3 AND album = ?4",
            )?,
            insert: tx.prepare(
                "INSERT INTO songs (uri, name, artist, album, image, duration_ms) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                 ON CONFLICT (uri, name, artist, album) DO UPDATE SET
                   image = COALESCE(excluded.image, songs.image),
                   duration_ms = COALESCE(excluded.duration_ms, songs.duration_ms)
                 RETURNING id",
            )?,
            fill_in: tx.prepare(
                "UPDATE songs SET image = COALESCE(?2, image), duration_ms = COALESCE(?3, duration_ms) WHERE id = ?1",
            )?,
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

/// Write a checked change set; returns the account's play count.
fn write(
    tx: &Transaction,
    owner: &str,
    change: &Change,
    sources: &str,
    extras: Option<&str>,
) -> rusqlite::Result<u64> {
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

/// Apply a change set in one transaction: all of it lands, or none of it.
fn apply(conn: &mut Connection, owner: &str, change: &Change) -> Result<u64, String> {
    check_owner(owner)?;
    if change.insert.len() + change.delete.len() > MAX_ROWS {
        return Err("Too many plays in one save.".into());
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
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(db_error)?;
    let plays = write(&tx, owner, change, &sources, extras.as_deref()).map_err(db_error)?;
    tx.commit().map_err(db_error)?;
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
fn load(conn: &Connection, owner: &str) -> Result<Vec<u8>, String> {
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
        .optional()
        .map_err(db_error)?;
    let Some(account) = account else {
        return Ok(Vec::new());
    };
    let columns = read_plays(conn, owner).map_err(db_error)?;
    encode(&account, &columns)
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

fn delete(conn: &mut Connection, owner: &str) -> Result<(), String> {
    check_owner(owner)?;
    erase(conn, owner).map_err(db_error)?;
    // Give the space back and leave nothing of the erased history in the files: VACUUM
    // rewrites the database without its free pages, and the checkpoint copies that into the
    // file and empties the write-ahead log, which still holds the erased plays' pages. Even
    // when there was nothing left to erase: an earlier erase may have deleted the plays and
    // then failed here (a full disk, another program writing), and trying again is how the
    // UI finishes it.
    conn.execute_batch("VACUUM; PRAGMA wal_checkpoint(TRUNCATE);")
        .map_err(db_error)
}

fn counts(conn: &Connection) -> rusqlite::Result<(u64, u64)> {
    let count = |table: &str| {
        conn.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| {
            r.get::<_, i64>(0)
        })
    };
    Ok((count("plays")? as u64, count("songs")? as u64))
}

#[derive(Default)]
struct DbState {
    path: Mutex<Option<PathBuf>>,
    conn: Mutex<Option<Connection>>,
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
        drop(lock(&self.0.conn).take());
    }

    /// Run `f` with the connection, opening the database first if it isn't open yet (if that
    /// fails, the next call tries again). One call at a time.
    fn with<T>(&self, f: impl FnOnce(&mut Connection) -> Result<T, String>) -> Result<T, String> {
        let mut guard = lock(&self.0.conn);
        let conn = match &mut *guard {
            Some(conn) => conn,
            empty => {
                let path = self.file().ok_or("History storage isn't ready.")?;
                if let Some(dir) = path.parent() {
                    std::fs::create_dir_all(dir)
                        .map_err(|e| format!("Couldn't create the history folder: {e}"))?;
                }
                empty.insert(open(&path)?)
            }
        };
        f(conn)
    }

    fn file(&self) -> Option<PathBuf> {
        lock(&self.0.path).clone()
    }

    /// Run `f` on a blocking worker thread with the open connection.
    async fn run<T: Send + 'static>(
        &self,
        f: impl FnOnce(&mut Connection) -> Result<T, String> + Send + 'static,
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

#[tauri::command]
pub async fn history_delete(db: tauri::State<'_, HistoryDb>, owner: String) -> Result<(), String> {
    db.run(move |conn| delete(conn, &owner)).await
}

#[tauri::command]
pub async fn history_info(db: tauri::State<'_, HistoryDb>) -> Result<Info, String> {
    let path = db.file().unwrap_or_default();
    db.run(move |conn| {
        let (plays, songs) = counts(conn).map_err(db_error)?;
        let bytes = [path.clone(), path.with_extension("sqlite3-wal")]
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
        let err = open(&path).unwrap_err();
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
            db_error(rusqlite::Error::SqliteFailure(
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
        let err = migrate(&conn).unwrap_err();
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
                // A full rewrite, in chunks like the UI's.
                let plays: Vec<Play> = (0..random.below(120)).map(|_| make(&mut random)).collect();
                model = plays.iter().map(seen).collect();
                let mut chunks = plays.chunks(25).peekable();
                if chunks.peek().is_none() {
                    apply(&mut conn, "me", &change(true, vec![], vec![])).unwrap();
                }
                let mut first = true;
                for chunk in chunks {
                    apply(&mut conn, "me", &change(first, chunk.to_vec(), vec![])).unwrap();
                    first = false;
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
}
