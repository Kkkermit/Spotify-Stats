# Listening history database

The desktop app keeps every play in one SQLite file on your PC. Nothing is uploaded anywhere.
The file belongs to you: open it with any SQLite tool (for example
[DB Browser for SQLite](https://sqlitebrowser.org)), back it up, or query it yourself.

## Where it is

| OS      | Path                                                                        |
| ------- | --------------------------------------------------------------------------- |
| Windows | `%APPDATA%\com.kkkermit.spotifystats\listening-history.sqlite3`             |
| macOS   | `~/Library/Application Support/com.kkkermit.spotifystats/listening-history.sqlite3` |
| Linux   | `~/.local/share/com.kkkermit.spotifystats/listening-history.sqlite3`         |

The Streams and Import pages show the file name, play count and size. The folder name is the
app's bundle identifier from `src-tauri/tauri.conf.json`.

`app-state.json` keeps a copy of everything else Statsify remembers: settings and the Client ID,
the Spotify sign-in, playlist folders and pins, lyrics timing, where songs stopped. It sits in the
same folder on macOS and Linux; on Windows it is in `%LOCALAPPDATA%\com.kkkermit.spotifystats\`,
which, unlike `%APPDATA%`, never follows you to another PC with a roaming profile (two PCs sharing
one sign-in's tokens would sign each other out). The app keeps these things in its WebView's
storage, which can lose recent changes, or everything, when Windows ends the app abruptly
(shutting down, or an installer updating it). Statsify writes the copy as soon as something
changes and puts back what the WebView lost when it starts. It holds your sign-in's tokens, so
treat it like a password: only your user account can read it. Deleting it is harmless; the app
writes it again. A copy written by a newer Statsify is left untouched (going back to that version
finds it as it was).

The browser build (and demo mode) can't write files, so it keeps history in the browser's
IndexedDB instead. History saved there by an earlier desktop version is moved into the database
automatically the first time an account loads.

## What goes in

- **Imported history:** your Spotify data export (Extended streaming history or Account data),
  from the Import page.
- **Recorded plays:** while the app is open or in the tray, it saves Spotify's "recently played"
  list on start-up, every 10 minutes and shortly after each song. Spotify only shares the last
  50 plays, so if the app is closed for a long listening session, the oldest of those plays can be
  missed; importing your export fills any gaps.

Plays are de-duplicated: the same play from two sources (or imported twice) is stored once, and
a play recorded live is replaced by the more detailed exported one when you import.

## Schema (version 3)

```sql
-- One row per Spotify account.
CREATE TABLE accounts (
    owner         TEXT PRIMARY KEY NOT NULL,   -- Spotify user id
    sources       TEXT NOT NULL DEFAULT '[]',  -- JSON: where this history came from
    podcast_ms    INTEGER NOT NULL DEFAULT 0,  -- podcast and audiobook listening in total
    podcast_plays INTEGER NOT NULL DEFAULT 0,
    updated_at    INTEGER NOT NULL,            -- unix ms
    extras        TEXT NOT NULL DEFAULT '{}'   -- JSON, see below (added in version 2)
);

-- Every song that appears in a play.
CREATE TABLE songs (
    id          INTEGER PRIMARY KEY,
    uri         TEXT NOT NULL DEFAULT '',      -- spotify:track:..., '' when unknown
    name        TEXT NOT NULL,
    artist      TEXT NOT NULL,
    album       TEXT NOT NULL,
    image       TEXT,                          -- album artwork URL, when known
    duration_ms INTEGER                        -- track length, when known
);
CREATE UNIQUE INDEX songs_identity ON songs (uri, name, artist, album);

-- Every play.
CREATE TABLE plays (
    id        INTEGER PRIMARY KEY,
    owner     TEXT NOT NULL REFERENCES accounts (owner) ON DELETE CASCADE,
    ended_at  INTEGER NOT NULL,                -- unix ms when the play ended
    ms_played INTEGER NOT NULL,
    song_id   INTEGER NOT NULL REFERENCES songs (id),
    flags     INTEGER NOT NULL DEFAULT 0,
    platform  TEXT,                            -- e.g. "windows", from exports
    country   TEXT                             -- two-letter code, from exports
);
CREATE INDEX plays_owner_time ON plays (owner, ended_at);
CREATE INDEX plays_song ON plays (song_id);    -- added in version 3
```

`flags` is a bit set: `1` skipped, `2` shuffle, `4` offline, `8` incognito, `16` the length is an
estimate (a recorded play: Spotify doesn't say how long it played, so it is the song's length),
`32` played to the end. `PRAGMA user_version` holds the schema version; newer versions of the app
upgrade older files in place, in one transaction (version 1 → 2 adds `accounts.extras`, 2 → 3 the
`plays_song` index, which keeps removing unused songs quick). An older version of the app won't
write to a file from a newer one: it stops saving and asks you to update.

Songs that no play refers to any more (after an import replaced plays, or you erased an account)
are removed, so `songs` only holds songs you have played.

`extras` holds podcast and audiobook plays, kept apart from music so they never change music stats:

```json
{ "podcasts": { "shows": [{ "n": "Show name", "k": "podcast" }, { "n": "Book title", "k": "audiobook" }],
                "plays": [[28401234, 1800000, 0]] } }
```

Each play is `[ended at in unix minutes, ms played, index into shows]`, sorted by time and
de-duplicated per show and minute, so importing the same export twice changes nothing.

A **stream** is a play of 30 seconds or more, the same threshold Spotify uses.

## Example queries

Streams in the last 7 days:

```sql
SELECT COUNT(*) FROM plays
WHERE ms_played >= 30000 AND ended_at >= (strftime('%s', 'now') - 7 * 86400) * 1000;
```

Top songs this year:

```sql
SELECT s.name, s.artist, COUNT(*) AS streams, SUM(p.ms_played) / 60000 AS minutes
FROM plays p JOIN songs s ON s.id = p.song_id
WHERE p.ms_played >= 30000 AND p.ended_at >= strftime('%s', date('now', 'start of year')) * 1000
GROUP BY s.id ORDER BY streams DESC LIMIT 20;
```

Streams per day:

```sql
SELECT date(ended_at / 1000, 'unixepoch', 'localtime') AS day, COUNT(*) AS streams
FROM plays WHERE ms_played >= 30000 GROUP BY day ORDER BY day;
```

## Backups and moving PCs

Quit Statsify (with **Keep running in the tray** on, closing the window only hides it: choose
**Quit** in the tray menu), then copy `listening-history.sqlite3`: as it quits, the app folds its
write-ahead log into that file. If `listening-history.sqlite3-wal` is there too (the app didn't get to quit
normally), copy it as well, and always keep the two together: an old `listening-history.sqlite3`
next to a newer `-wal` would mix two histories. To restore, put the files back in the same folder
before starting the app. (On macOS and Linux a file put back while the app runs is picked up;
Windows doesn't let anything replace it while the app has it open.) Copy `app-state.json` too ([where it is](#where-it-is)) to keep your settings and folders (it also signs you in, so keep the
copy somewhere private). You can also export a CSV of any period from the Streams page, or everything from the Import
page.

## Load format

The app doesn't query the file play by play: `history_load` answers with an account's whole
history as one binary blob, which the UI turns straight into typed arrays
(`decodeHistory` in `app/history/sqlite.ts`). An account with no history is an empty answer.

| Bytes    | What                                                                        |
| -------- | --------------------------------------------------------------------------- |
| 4        | `SSH1`                                                                      |
| 4        | The header's length in bytes                                                |
| (length) | The JSON header, padded with spaces so the columns start on a multiple of 8 |
| 8 × n    | `ended_at` of each play, as 64-bit floats                                   |
| 4 × n    | `ms_played`, unsigned 32-bit                                                |
| 4 × n    | Index into `tracks`, unsigned 32-bit                                        |
| n        | `flags`                                                                     |
| n        | Index into `platforms`, 255 when unknown                                    |
| n        | Index into `countries`, 255 when unknown                                    |

Numbers are little-endian, and plays come oldest first. The header is `{ n, tracks, artists,
albums, platforms, countries, sources, podcastMs, podcastPlays, updatedAt, extras }`: each track is
`[name, artist index, album index, uri, image, length in ms]` (the last three `null` when
unknown), `platforms` and `countries` hold at most 255 names, and `sources` and `extras` are the
account's JSON as stored.

## Design notes

- **Fast and small:** SQLite in write-ahead-log mode. The app reads an account's whole history
  into compact typed arrays once (200,000 plays of 20,000 songs load in about 0.15 s as a 7 MB
  binary transfer, see [Load format](#load-format)) and every chart is computed in memory from
  those. Saving new plays only writes the plays that changed, in a single transaction, so a crash
  can't leave a half-written history. A whole history (a first import of over 50,000 plays) is
  sent in parts that wait in a temporary area (`history_stage`) and land together in one
  transaction with the last part, so a crash halfway leaves the previous history as it was. A save
  says which history it was made from, and is refused if the file holds something else
  (`history_changed`): the app reads the file again and makes the change on what it holds, so a
  save is never stored twice. The write-ahead log is cut back to 16 MB after each checkpoint.
- **Safe:** writes are validated in Rust (dates, lengths, text limits), and if the file can't be
  opened (damaged, in use by another program, from a newer version) the app says why and stops
  saving rather than risk overwriting it. A file from a newer version is left exactly as it is,
  its write-ahead log included, and so is a `-wal` found without its database file (SQLite would
  otherwise delete it, with the plays only it held). Statsify 1.0–1.1.1 used schema version 2 and
  1.2 uses version 3; both open in this version with every play kept. Only the app's own window can call the history
  commands; content from anywhere else is rejected.
- **Erasing:** Settings → "Sign out and erase data" deletes the account's plays and any songs no
  longer used, then compacts the file and empties its write-ahead log, so nothing of the erased
  history is left in either file.
- Code: `src-tauri/src/history.rs` (database), `app/history/sqlite.ts` (UI side),
  `app/history/diff.ts` (what changed between saves).
