//! Listening history database: one SQLite file in the app's data folder.
//!
//! The desktop app keeps every play here (imported history and plays recorded while it runs).
//! The schema is documented in `docs/DATABASE.md`; the file can be opened with any SQLite tool.
//!
//! The UI holds history in memory as typed arrays for fast analytics. It loads them from here
//! in one binary response, and saves by sending only the plays that changed.
//!
//! The commands run on a blocking worker thread, never the main thread: a first import of a
//! few hundred thousand plays, or the VACUUM after erasing, would otherwise freeze the window.

use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

pub const FILE_NAME: &str = "listening-history.sqlite3";
/// Bumped when the schema changes; `migrate` upgrades older files in place.
const SCHEMA_VERSION: i32 = 3;
/// Largest `extras` JSON accepted (a heavy podcast listener's log is well under this).
const MAX_EXTRAS: usize = 16 * 1024 * 1024;
/// Platform/country indexes are bytes in the UI; 255 means "unknown".
const UNKNOWN: u8 = 255;
const MAX_TEXT: usize = 300;
const MAX_OWNER: usize = 128;
const MAX_ROWS: usize = 5_000_000;
/// Plays must fall between 2006 and a little past now (same rule as the importer).
const MIN_TS: i64 = 1_136_073_600_000;
const MAGIC: &[u8; 4] = b"SSH1";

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

/// One play: [endedAt, msPlayed, name, artist, album, uri, flags, platform, country, image, durationMs].
#[derive(Debug, Deserialize)]
struct Row(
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
    insert: Vec<Row>,
    delete: Vec<Row>,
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

fn open(path: &Path) -> Result<Connection, String> {
    let conn = Connection::open(path).map_err(|e| e.to_string())?;
    conn.busy_timeout(std::time::Duration::from_secs(5))
        .map_err(|e| e.to_string())?;
    // Before anything else: a file from a newer Statsify is refused untouched.
    migrate(&conn)?;
    // WAL: fast appends, and a crash mid-write can't corrupt earlier history. NORMAL is as
    // safe with WAL (a power cut can lose only the last save) and syncs far less often.
    conn.pragma_update(None, "journal_mode", "WAL")
        .map_err(|e| e.to_string())?;
    conn.pragma_update(None, "synchronous", "NORMAL")
        .map_err(|e| e.to_string())?;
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
        .map_err(|e| e.to_string())?;
    let version: i32 = conn
        .pragma_query_value(None, "user_version", |r| r.get(0))
        .map_err(|e| e.to_string())?;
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
    step().map_err(|e| e.to_string())
}

fn text(s: &str) -> String {
    if s.len() <= MAX_TEXT {
        return s.to_string();
    }
    let mut end = MAX_TEXT;
    while !s.is_char_boundary(end) {
        end -= 1;
    }
    s[..end].to_string()
}

fn opt_text(s: &Option<String>) -> Option<String> {
    s.as_deref().filter(|v| !v.is_empty()).map(text)
}

fn check_owner(owner: &str) -> Result<(), String> {
    if owner.is_empty() || owner.len() > MAX_OWNER || owner.chars().any(char::is_control) {
        return Err("Invalid account id.".into());
    }
    Ok(())
}

/// `max_ts`: the latest plausible end time (a little past now, for clock differences).
fn check_row(row: &Row, max_ts: f64) -> Result<(), String> {
    if !row.0.is_finite() || row.0 < MIN_TS as f64 || row.0 > max_ts {
        return Err("A play has an impossible date.".into());
    }
    if !row.1.is_finite() || row.1 < 0.0 || row.1 > u32::MAX as f64 {
        return Err("A play has an impossible length.".into());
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

struct SongCache<'a> {
    tx: &'a Transaction<'a>,
    ids: HashMap<(String, String, String, String), i64>,
}

impl SongCache<'_> {
    fn key(row: &Row) -> (String, String, String, String) {
        (
            opt_text(&row.5).unwrap_or_default(),
            text(&row.2),
            text(&row.3),
            text(&row.4),
        )
    }

    /// Existing song id, without creating one.
    fn find(&mut self, row: &Row) -> rusqlite::Result<Option<i64>> {
        let key = Self::key(row);
        if let Some(id) = self.ids.get(&key) {
            return Ok(Some(*id));
        }
        let id = self
            .tx
            .prepare_cached(
                "SELECT id FROM songs WHERE uri = ?1 AND name = ?2 AND artist = ?3 AND album = ?4",
            )?
            .query_row(params![key.0, key.1, key.2, key.3], |r| r.get(0))
            .optional()?;
        if let Some(id) = id {
            self.ids.insert(key, id);
        }
        Ok(id)
    }

    /// Song id, creating the song (or filling in its artwork/length) as needed.
    fn upsert(&mut self, row: &Row) -> rusqlite::Result<i64> {
        let key = Self::key(row);
        let image = opt_text(&row.9);
        let duration = row
            .10
            .filter(|d| d.is_finite() && *d > 0.0)
            .map(|d| d as i64);
        if let Some(id) = self.ids.get(&key) {
            if image.is_some() || duration.is_some() {
                self.tx
                    .prepare_cached("UPDATE songs SET image = COALESCE(?2, image), duration_ms = COALESCE(?3, duration_ms) WHERE id = ?1")?
                    .execute(params![id, image, duration])?;
            }
            return Ok(*id);
        }
        let id = self
            .tx
            .prepare_cached(
                "INSERT INTO songs (uri, name, artist, album, image, duration_ms) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                 ON CONFLICT (uri, name, artist, album) DO UPDATE SET
                   image = COALESCE(excluded.image, songs.image),
                   duration_ms = COALESCE(excluded.duration_ms, songs.duration_ms)
                 RETURNING id",
            )?
            .query_row(params![key.0, key.1, key.2, key.3, image, duration], |r| r.get(0))?;
        self.ids.insert(key, id);
        Ok(id)
    }
}

/// Apply a change set in one transaction: all of it lands, or none of it.
fn apply(conn: &mut Connection, owner: &str, change: &Change) -> Result<u64, String> {
    check_owner(owner)?;
    if change.insert.len() + change.delete.len() > MAX_ROWS {
        return Err("Too many plays in one save.".into());
    }
    let max_ts = (now_ms() + 2 * 86_400_000) as f64;
    for row in change.insert.iter() {
        check_row(row, max_ts)?;
    }
    let sources = serde_json::to_string(&change.meta.sources).map_err(|e| e.to_string())?;
    if sources.len() > 100_000 {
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
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    tx.execute(
        "INSERT INTO accounts (owner, sources, podcast_ms, podcast_plays, updated_at, extras) VALUES (?1, ?2, ?3, ?4, ?5, COALESCE(?6, '{}'))
         ON CONFLICT (owner) DO UPDATE SET sources = excluded.sources, podcast_ms = excluded.podcast_ms,
           podcast_plays = excluded.podcast_plays, updated_at = excluded.updated_at,
           extras = COALESCE(?6, accounts.extras)",
        params![
            owner,
            sources,
            change.meta.podcast_ms.max(0.0) as i64,
            change.meta.podcast_plays.max(0.0) as i64,
            change.meta.updated_at as i64,
            extras
        ],
    )
    .map_err(|e| e.to_string())?;
    if change.replace {
        tx.execute("DELETE FROM plays WHERE owner = ?1", params![owner])
            .map_err(|e| e.to_string())?;
    }
    {
        let mut songs = SongCache {
            tx: &tx,
            ids: HashMap::new(),
        };
        let mut delete = tx
            .prepare_cached(
                "DELETE FROM plays WHERE id = (SELECT id FROM plays WHERE owner = ?1 AND ended_at = ?2 AND ms_played = ?3
                 AND song_id = ?4 AND flags = ?5 AND platform IS ?6 AND country IS ?7 LIMIT 1)",
            )
            .map_err(|e| e.to_string())?;
        if !change.replace {
            for row in change.delete.iter() {
                if let Some(song) = songs.find(row).map_err(|e| e.to_string())? {
                    delete
                        .execute(params![
                            owner,
                            row.0 as i64,
                            row.1 as i64,
                            song,
                            row.6,
                            opt_text(&row.7),
                            opt_text(&row.8)
                        ])
                        .map_err(|e| e.to_string())?;
                }
            }
        }
        let mut insert = tx
            .prepare_cached(
                "INSERT INTO plays (owner, ended_at, ms_played, song_id, flags, platform, country) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            )
            .map_err(|e| e.to_string())?;
        for row in change.insert.iter() {
            let song = songs.upsert(row).map_err(|e| e.to_string())?;
            insert
                .execute(params![
                    owner,
                    row.0 as i64,
                    row.1 as i64,
                    song,
                    row.6,
                    opt_text(&row.7),
                    opt_text(&row.8)
                ])
                .map_err(|e| e.to_string())?;
        }
    }
    if change.replace || !change.delete.is_empty() {
        drop_unused_songs(&tx)?;
    }
    let plays: u64 = tx
        .query_row(
            "SELECT COUNT(*) FROM plays WHERE owner = ?1",
            params![owner],
            |r| r.get::<_, i64>(0),
        )
        .map_err(|e| e.to_string())? as u64;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(plays)
}

fn intern(map: &mut HashMap<String, u32>, list: &mut Vec<String>, value: String) -> u32 {
    if let Some(i) = map.get(&value) {
        return *i;
    }
    let i = list.len() as u32;
    map.insert(value.clone(), i);
    list.push(value);
    i
}

fn intern_byte(map: &mut HashMap<String, u8>, list: &mut Vec<String>, value: Option<String>) -> u8 {
    let Some(value) = value else { return UNKNOWN };
    if let Some(i) = map.get(&value) {
        return *i;
    }
    if list.len() >= UNKNOWN as usize {
        return UNKNOWN;
    }
    let i = list.len() as u8;
    map.insert(value.clone(), i);
    list.push(value);
    i
}

/// An account's history as one binary blob for the UI, or an empty blob when there is none.
///
/// Layout: "SSH1", u32 header length (LE), JSON header, padding to 8 bytes, then the columns:
/// f64 ended_at[n], u32 ms_played[n], u32 track[n], u8 flags[n], u8 platform[n], u8 country[n].
fn load(conn: &Connection, owner: &str) -> Result<Vec<u8>, String> {
    check_owner(owner)?;
    let account = conn
        .query_row(
            "SELECT sources, podcast_ms, podcast_plays, updated_at, extras FROM accounts WHERE owner = ?1",
            params![owner],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, i64>(1)?,
                    r.get::<_, i64>(2)?,
                    r.get::<_, i64>(3)?,
                    r.get::<_, String>(4)?,
                ))
            },
        )
        .optional()
        .map_err(|e| e.to_string())?;
    let Some((sources, podcast_ms, podcast_plays, updated_at, extras)) = account else {
        return Ok(Vec::new());
    };

    let mut ts: Vec<f64> = Vec::new();
    let mut ms: Vec<u32> = Vec::new();
    let mut track: Vec<u32> = Vec::new();
    let mut flags: Vec<u8> = Vec::new();
    let mut platform: Vec<u8> = Vec::new();
    let mut country: Vec<u8> = Vec::new();
    let mut tracks: Vec<serde_json::Value> = Vec::new();
    let mut track_of_song: HashMap<i64, u32> = HashMap::new();
    let (mut artists, mut artist_map) = (Vec::new(), HashMap::new());
    let (mut albums, mut album_map) = (Vec::new(), HashMap::new());
    let (mut platforms, mut platform_map) = (Vec::new(), HashMap::new());
    let (mut countries, mut country_map) = (Vec::new(), HashMap::new());

    let mut stmt = conn
        .prepare(
            "SELECT p.ended_at, p.ms_played, p.song_id, p.flags, p.platform, p.country,
                    s.name, s.artist, s.album, s.uri, s.image, s.duration_ms
             FROM plays p JOIN songs s ON s.id = p.song_id
             WHERE p.owner = ?1 ORDER BY p.ended_at, p.id",
        )
        .map_err(|e| e.to_string())?;
    let mut rows = stmt.query(params![owner]).map_err(|e| e.to_string())?;
    while let Some(r) = rows.next().map_err(|e| e.to_string())? {
        let song: i64 = r.get(2).map_err(|e| e.to_string())?;
        let t = match track_of_song.get(&song) {
            Some(t) => *t,
            None => {
                let artist = intern(
                    &mut artist_map,
                    &mut artists,
                    r.get(7).map_err(|e| e.to_string())?,
                );
                let album = intern(
                    &mut album_map,
                    &mut albums,
                    r.get(8).map_err(|e| e.to_string())?,
                );
                let uri: String = r.get(9).map_err(|e| e.to_string())?;
                let image: Option<String> = r.get(10).map_err(|e| e.to_string())?;
                let duration: Option<i64> = r.get(11).map_err(|e| e.to_string())?;
                let name: String = r.get(6).map_err(|e| e.to_string())?;
                let t = tracks.len() as u32;
                tracks.push(serde_json::json!([
                    name,
                    artist,
                    album,
                    if uri.is_empty() { None } else { Some(uri) },
                    image,
                    duration
                ]));
                track_of_song.insert(song, t);
                t
            }
        };
        ts.push(r.get::<_, i64>(0).map_err(|e| e.to_string())? as f64);
        ms.push(
            r.get::<_, i64>(1)
                .map_err(|e| e.to_string())?
                .clamp(0, u32::MAX as i64) as u32,
        );
        track.push(t);
        flags.push(r.get::<_, i64>(3).map_err(|e| e.to_string())?.clamp(0, 255) as u8);
        platform.push(intern_byte(
            &mut platform_map,
            &mut platforms,
            r.get(4).map_err(|e| e.to_string())?,
        ));
        country.push(intern_byte(
            &mut country_map,
            &mut countries,
            r.get(5).map_err(|e| e.to_string())?,
        ));
    }

    let header = serde_json::json!({
        "n": ts.len(),
        "tracks": tracks,
        "artists": artists,
        "albums": albums,
        "platforms": platforms,
        "countries": countries,
        "sources": serde_json::from_str::<serde_json::Value>(&sources).unwrap_or(serde_json::json!([])),
        "podcastMs": podcast_ms,
        "podcastPlays": podcast_plays,
        "updatedAt": updated_at,
        "extras": serde_json::from_str::<serde_json::Value>(&extras).unwrap_or(serde_json::json!({})),
    });
    let mut header = serde_json::to_vec(&header).map_err(|e| e.to_string())?;
    while (8 + header.len()) % 8 != 0 {
        header.push(b' ');
    }
    let n = ts.len();
    let mut out = Vec::with_capacity(8 + header.len() + n * 19);
    out.extend_from_slice(MAGIC);
    out.extend_from_slice(&(header.len() as u32).to_le_bytes());
    out.extend_from_slice(&header);
    for v in &ts {
        out.extend_from_slice(&v.to_le_bytes());
    }
    for v in &ms {
        out.extend_from_slice(&v.to_le_bytes());
    }
    for v in &track {
        out.extend_from_slice(&v.to_le_bytes());
    }
    out.extend_from_slice(&flags);
    out.extend_from_slice(&platform);
    out.extend_from_slice(&country);
    Ok(out)
}

/// Remove songs no play refers to any more (the schema promises every song has a play).
fn drop_unused_songs(tx: &Transaction) -> Result<(), String> {
    tx.execute(
        "DELETE FROM songs WHERE id NOT IN (SELECT DISTINCT song_id FROM plays)",
        [],
    )
    .map(|_| ())
    .map_err(|e| e.to_string())
}

fn delete(conn: &mut Connection, owner: &str) -> Result<(), String> {
    check_owner(owner)?;
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    tx.execute("DELETE FROM plays WHERE owner = ?1", params![owner])
        .map_err(|e| e.to_string())?;
    tx.execute("DELETE FROM accounts WHERE owner = ?1", params![owner])
        .map_err(|e| e.to_string())?;
    drop_unused_songs(&tx)?;
    tx.commit().map_err(|e| e.to_string())?;
    // Give the space back and leave nothing of the erased history in the files: VACUUM
    // rewrites the database without its free pages, and the checkpoint copies that into the
    // file and empties the write-ahead log, which still holds the erased plays' pages.
    conn.execute_batch("VACUUM; PRAGMA wal_checkpoint(TRUNCATE);")
        .map_err(|e| e.to_string())?;
    Ok(())
}

fn counts(conn: &Connection) -> Result<(u64, u64), String> {
    let plays = conn
        .query_row("SELECT COUNT(*) FROM plays", [], |r| r.get::<_, i64>(0))
        .map_err(|e| e.to_string())?;
    let songs = conn
        .query_row("SELECT COUNT(*) FROM songs", [], |r| r.get::<_, i64>(0))
        .map_err(|e| e.to_string())?;
    Ok((plays as u64, songs as u64))
}

#[derive(Default)]
struct DbState {
    path: Mutex<Option<PathBuf>>,
    conn: Mutex<Option<Connection>>,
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
        *self.0.path.lock().unwrap_or_else(|e| e.into_inner()) = Some(path);
    }

    /// Close the database (the app is quitting), after any command still running. SQLite then
    /// folds the write-ahead log into the file and removes it, so the file alone is the whole
    /// history: a backup that copies only it misses nothing. A later command opens it again.
    pub fn close(&self) {
        drop(self.0.conn.lock().unwrap_or_else(|e| e.into_inner()).take());
    }

    fn with<T>(&self, f: impl FnOnce(&mut Connection) -> Result<T, String>) -> Result<T, String> {
        let mut guard = self.0.conn.lock().unwrap_or_else(|e| e.into_inner());
        if guard.is_none() {
            let path = self.file().ok_or("History storage isn't ready.")?;
            if let Some(dir) = path.parent() {
                std::fs::create_dir_all(dir)
                    .map_err(|e| format!("Couldn't create the history folder: {e}"))?;
            }
            *guard =
                Some(open(&path).map_err(|e| format!("Couldn't open the history database: {e}"))?);
        }
        f(guard.as_mut().expect("connection was just opened"))
    }

    fn file(&self) -> Option<PathBuf> {
        self.0
            .path
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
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
        let (plays, songs) = counts(conn)?;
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

    fn row(ts: i64, name: &str, flags: u8) -> Row {
        Row(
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

    fn change(replace: bool, insert: Vec<Row>, delete: Vec<Row>) -> Change {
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
        for file in [path.clone(), path.with_extension("sqlite3-wal")] {
            let bytes = std::fs::read(&file).unwrap_or_default();
            assert!(
                !bytes.windows(secret.len()).any(|w| w == secret.as_bytes()),
                "{} still holds erased plays",
                file.display()
            );
        }
        drop(conn);
        std::fs::remove_dir_all(&dir).ok();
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
        let rows: Vec<Row> = (0..200_000)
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
