# AGENTS.md

A guide to the Statsify codebase for AI coding agents and new contributors: what the app is, where
things live, how data flows, the rules the code follows, and what "done" means. Read it before
changing code. Human-facing docs: [README.md](README.md) (features, install, Spotify setup, FAQ),
[docs/GUIDE.md](docs/GUIDE.md) (user guide and troubleshooting),
[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) (setting up, commands, testing, debugging), [docs/DATABASE.md](docs/DATABASE.md) (history file format),
[docs/RELEASING.md](docs/RELEASING.md) (versions and the release pipeline),
[CONTRIBUTING.md](CONTRIBUTING.md) (workflow), [SECURITY.md](SECURITY.md).

## What Statsify is

Statsify shows a Spotify user's listening stats, browses their library and remote-controls
playback. It is one React app that ships two ways:

- a **web app** (Vite build, any static host or `npm run dev`), and
- a **desktop app** for Windows, macOS and Linux: the same UI inside a Tauri 2 shell (Rust), which
  adds a tray icon, a loopback sign-in listener, a SQLite listening-history database and starting
  the Spotify app hidden.

There is **no backend**. The app talks directly to the Spotify Web API with the user's own
OAuth token (PKCE, no client secret) and to [LRCLIB](https://lrclib.net) for lyrics. Each user
brings their own Spotify **Client ID** (Spotify's Development Mode allows five users per app).
Lifetime stats come from the user's **Spotify data export**, imported locally, plus plays the app
records from "recently played" while it runs. **Demo mode** runs the whole app on fictional data
with no account and no network; the end-to-end tests use it.

## Tech stack

| Layer         | Choice                                                                                  |
| ------------- | --------------------------------------------------------------------------------------- |
| UI            | React 19, TypeScript 6 (strict), React Router 8 (lazy routes)                           |
| Build         | Vite 8 (Rolldown), Tailwind CSS 4 through `@tailwindcss/vite` (no Tailwind config file) |
| Server state  | TanStack Query 5                                                                        |
| Client state  | Zustand 5 (some stores persisted to `localStorage`)                                     |
| Lists, motion | TanStack Virtual; Framer Motion (`LazyMotion` + `domAnimation`) and CSS keyframes       |
| Storage (web) | `localStorage` (small state), IndexedDB via `idb` (history, lyrics cache)               |
| Imports       | `fflate` (zip) in a Web Worker                                                          |
| Icons, font   | `lucide-react`, Figtree (bundled via `@fontsource-variable`, no network fonts)          |
| Charts        | Hand-built SVG and a WebGL shader (album-colour waves)                                  |
| Desktop       | Tauri 2 (Rust 2021, MSRV 1.92), `rusqlite` (bundled SQLite)                             |
| Tauri plugins | `opener`, `single-instance`, `window-state`                                             |
| Tests         | Vitest + Testing Library (jsdom), Playwright + `@axe-core/playwright`, `cargo test`     |
| CI/CD         | GitHub Actions: CI, desktop installers, tagged releases, CodeQL, PR labels (see Testing) |

Node 26+ (`.nvmrc`; the long-term-support line until April 2029), npm with exact versions
(`.npmrc` `save-exact`).

## Commands

```bash
npm ci                    # install (exact versions from package-lock.json)
npm run dev               # web app on http://127.0.0.1:5173 (never "localhost": Spotify rejects it)
npm run desktop:dev       # desktop app with hot reload (runs the dev server itself)
npm run desktop:build     # desktop installers for this OS
npm run typecheck         # tsc -b (app + node configs)
npm run lint              # eslint .
npm test                  # vitest run (unit + component)
npm run build             # tsc -b && vite build -> dist/
npm run preview           # serve dist/ on http://127.0.0.1:4173
npm run e2e               # Playwright: builds, previews on :4173, runs desktop/tablet/phone
E2E_PORT=4801 npm run e2e # the same on another port (several runs on one machine)
npm run check             # typecheck + lint + test + build
npm run version:set -- 1.2.0  # set the version in all six places (--check 1.2.0, --print)
npm run site:dev          # the website (site/) on http://127.0.0.1:5174
npm run site:build        # the website -> site/dist/ (site:preview serves it on :4174)
npm run site:test         # the website's Playwright tests (builds it first)

# Rust (inside src-tauri/). The crate embeds dist/, so build the web app first or create a
# placeholder: mkdir -p dist && echo '<!doctype html><title>ci</title>' > dist/index.html
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test
```

Ports are fixed (`strictPort`): 5173 dev, 4173 preview/e2e, 43821 desktop sign-in listener,
5174 and 4174 the website's dev server and preview.

## Repository map

```
app/                 the React app (web and desktop UI)
src-tauri/           the desktop shell (Rust, Tauri 2)
e2e/                 Playwright specs and their fakes
site/                the website on GitHub Pages: downloads, changelog, set-up guide, troubleshooting, FAQ
scripts/             test set-up, repository-wide checks, the version script
docs/                user guide, development, database and release docs, README screenshots
public/              static files served as-is (icons, web manifest, logo)
.github/             workflows, release-notes and PR-label config, funding, CODEOWNERS, issue and PR templates, Dependabot
index.html           entry page; its inline script applies the saved theme before first paint
```

### `app/`

| Folder        | What lives there                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| (root)        | `main.tsx` (installs the developer log, mounts the app), `App.tsx` (router, providers, session boundary), `routes.ts` (the page loaders and prefetching), `vite-env.d.ts`                                                                                                                                                                                                                                                  |
| `spotify/`    | Sign-in (PKCE helpers, token lifecycle), the Web API client, one function per endpoint, normalisers from raw JSON to domain types, TanStack Query hooks, domain types; `demo/` holds the mock API and fictional catalogue for demo mode                                                                                                                                                                                    |
| `history/`    | The listening-history dataset (columnar typed arrays), export parsers and the import Web Worker, "recently played" sync, storage (IndexedDB on web, SQLite via Rust on desktop), save diffs, CSV export, the generated demo history                                                                                                                                                                                        |
| `analytics/`  | Pure functions over the dataset and top lists: totals, streaks, heatmaps, rankings, streams over a period, per-song/artist/album details                                                                                                                                                                                                                                                                                   |
| `player/`     | The playback store (Spotify Connect via the Web API), polling boost, starting Spotify hidden (desktop), resume-where-you-stopped, 30-second previews, the optional Web Playback SDK                                                                                                                                                                                                                                        |
| `lyrics/`     | LRCLIB lookup, IndexedDB cache, LRC and Lyricsfile parsers, the word/line timeline, the animation-frame clock, demo lyrics                                                                                                                                                                                                                                                                                                 |
| `visuals/`    | Album-colour palette extraction, the WebGL wave background, the app-wide backdrop, window full screen and the immersive player state, the Windows window material (policy and controller)                                                                                                                                                                                                                                 |
| `settings/`   | The persisted settings store (validated and migrated), applying settings to `<html>`, the accent-colour token engine, per-playlist sort preferences                                                                                                                                                                                                                                                                        |
| `library/`    | Your own playlist folders and sidebar pins (kept locally per account); liking songs (`liked.ts`) and adding them to playlists (`addToPlaylist.ts`) in your Spotify library                                                                                                                                                                                                                                                 |
| `media/`      | Artwork for history items (one track lookup at a time, cached)                                                                                                                                                                                                                                                                                                                                                             |
| `lib/`        | Small shared modules: runtime config (`env`), the Tauri bridge (`platform`), the developer log, safe `localStorage` wrappers (`storage`: `appStorage`, `writeJSON`; `webStorage` holds for the session what localStorage refused) and the desktop copy of what they hold (`keptState`), formatting, hooks, toasts and announcements, error messages, image sizing, search matching, the clipboard, `cn`                                                                                                                                                                              |
| `pages/`      | One lazy-loaded component per route (Overview, Top, Streams, Recent, Insights, Library, Playlist, Artist, Album, Search, Now playing, Lyrics, Import, Settings, Setup, Callback, Landing, errors)                                                                                                                                                                                                                          |
| `components/` | `ui/` (design-system primitives: buttons, controls, dialog, menu, tooltips, layout, loading/empty/error states), `layout/` (app shell, sidebar, top bar, title bar (its Mac form too), the Mac close button (`useMacWindowClose`), mobile nav, overlays, `nav.ts`), `charts/`, `media/` (artwork, cards, track lists), `player/`, `lyrics/`, `history/` (rankings, all time, detail sheet), `insights/` (the Insights page sections and their data), `library/` (folder dialogs, playlist card menu, instant playlists, the heart, "Add to playlist"), `immersive/`, `devlog/` (panel, right-click menu), `settings/` (setting groups, theme and accent pickers, account), `auth/` (signing in, the "sign in again" prompt), `brand/` |
| `styles/`     | `index.css`: Tailwind import, design tokens per theme, component classes, keyframes, reduced-motion rules                                                                                                                                                                                                                                                                                                                  |

Tests sit next to the code they test (`*.test.ts` / `*.test.tsx`).

### `src-tauri/`

| Path                        | What it is                                                                                                                       |
| --------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `src/main.rs`               | Entry point; hides the console window in Windows release builds                                                                  |
| `src/lib.rs`                | `run()`: plugins (window state without decorations), tray and history-path set-up, the Dock's reopen on macOS; `with_commands` (every command and its state); `app_info`, `open_devtools` |
| `src/oauth.rs`              | Loopback OAuth listener (`oauth_listen`, `oauth_cancel`)                                                                         |
| `src/history.rs`            | Listening-history SQLite database (`history_load/apply/delete/info`), schema and migrations, the binary load format              |
| `src/app_state.rs`          | A copy of the UI's saved state (`state_load/save`): `app-state.json` in the local data folder, written atomically with a generation, restored when the WebView's storage lost it; a newer format is refused untouched |
| `src/spotify_app.rs`        | Starting the Spotify app hidden (`spotify_launch_hidden`): a pure `plan()` per OS, process spawning, the "already running" check |
| `src/tray.rs`               | Tray icon and menu (`set_tray_tooltip`); forwards playback actions to the UI as `tray-action` events                             |
| `src/window_material.rs`    | Mica / Acrylic behind the window (`window_set_material`): a pure `plan()`, and on Windows the window subclass that keeps it drawn while inactive |
| `assets/oauth-done.html`    | The page the browser shows after a successful sign-in                                                                            |
| `capabilities/default.json` | Permissions for the main window (least privilege)                                                                                |
| `capabilities/macos.json`   | macOS only (`"platforms": ["macOS"]`): `core:window:allow-destroy`, for the window's own close button answered by the UI          |
| `icons/`                    | App icons: the round logo for Windows and Linux; `icon.icns`, a full square made from `macos.svg`, for macOS (docs/DEVELOPMENT.md) |
| `tauri.conf.json`           | Window, bundle targets, identifier (fixes the data folder; never change it), CSP                                                 |
| `tauri.macos.conf.json`     | macOS: the same main window with the system's frame (traffic lights over the title bar); merged over `tauri.conf.json` on a Mac  |
| `windows/installer-hooks.nsh` | NSIS hooks (`bundle > windows > nsis > installerHooks`): after installing, and after the finish page makes the desktop shortcut, tell Windows to redraw icons (an updated exe otherwise leaves a blank shortcut icon) |
| `tests/`                    | Integration tests through Tauri's IPC layer with the mock runtime: history commands, the sign-in listener, the launcher, launch-plan edge cases, the window material's arguments, the saved state across restarts, every command refusing remote origins, the app killed mid-save (`process_kill.rs`); a history benchmark |

### `e2e/`, `scripts/`, `docs/`

- `e2e/*.spec.ts`: Playwright specs (see [Testing](#testing)). `fake-history.ts` is the fake
  desktop's history database, kept in the test (outside the page) and answered in the SSH1 load
  format, so it survives reloads. `mock-spotify.ts` fakes the Web API,
  the accounts service, LRCLIB and image hosts with scriptable scenarios (`refresh: "rotating"`
  refuses a spent refresh token, as Spotify does); `fake-desktop.ts` fakes
  the Tauri bridge (full screen and maximised included; the Windows app, or a Mac with
  `os: "macos"`; the saved-state file; `setFault(cmd, { delayMs | error | hang | times })` makes
  any app command slow, fail or never answer, reloads included) and Spotify Connect devices; `helpers.ts` has the shared helpers, `pixels.ts` the
  pixel measurements of the background specs.
- `scripts/setupTests.ts`: Vitest set-up (jest-dom matchers, fake IndexedDB, jsdom polyfills for
  `matchMedia`, observers, `<dialog>`, scrolling). `scripts/filenames.test.ts`: fails if two paths
  differ only by case (they would clash on Windows and macOS). `scripts/tauri-config.test.ts`: the
  Mac window entry is the base one plus exactly the Mac keys, and its capability is macOS-only.
  `scripts/set-version.mjs`: sets or checks the version in `package.json`, `package-lock.json`,
  `tauri.conf.json`, `Cargo.toml` and `Cargo.lock` (`npm run version:set`).
- `site/`: the project's website, published by `pages.yml` at https://kkkermit.github.io/Statsify/.
  Plain TypeScript and CSS built by its own Vite config (`site/vite.config.ts`, with a `<meta>`
  CSP), no framework and no network calls. Its releases come from git while it builds: each
  `v*` tag is a release, and the commit subjects since the tag before it (squash-merged pull
  request titles) are its changes, bundled into the page as `virtual:releases`. Download links
  follow the file names `release.yml` gives; keep `downloadsFor` in `releases.ts` in step with
  it. `index.html` holds the content; `main.ts` adds the downloads, the changelog, install tabs,
  copy buttons, the help search and the menu; `releases.ts` is the pure part, tested in
  `releases.test.ts`; `e2e/` has its Playwright tests and the fixture release list they build
  with (`SITE_RELEASES`). It uses the app's colours and font and follows the system's light or
  dark mode. Keep its text in step with the README and the user guide.
- `docs/GUIDE.md` user guide, `docs/DEVELOPMENT.md` developer set-up and debugging,
  `docs/DATABASE.md` the SQLite schema and binary format, `docs/RELEASING.md` the release process,
  `docs/screenshots/` README images.

## Architecture and data flow

### Boot and the app shell

`main.tsx` installs the developer log first (so it sees everything), then renders `App` inside an
error boundary. `App.tsx` sets up TanStack Query, Framer Motion (globally reduced when the user
asks), the router, the tooltip layer, the right-click menu and the developer-log panel. Routes
other than `/setup` and `/callback` sit behind a session guard (signed-out users see the landing
page). A **session boundary** clears the query cache, history, sync status, player, web player
and artwork session whenever the session changes (status, or `session` in the auth store), so
one account's data never leaks into another's (or into the demo).

`AppShell` (in `components/layout/`) wires the long-running behaviour: playback polling, history
loading and syncing, the tray and tooltip (desktop), keyboard shortcuts, the detail sheet, the
"Add to playlist" and "Sign in again" dialogs, the immersive player and the album backdrop. Keyboard shortcuts live in `useShortcuts.ts` and focus
handling after navigation in `useRouteFocus.ts`, next to it. Pages are lazy-loaded, and a crash inside a page shows a
route-level error while navigation and the player keep working.

**Prefetching** (`routes.ts`): every page's loader is wrapped so the route (`React.lazy`), hovers
and the idle preload share one load per page (loaded code is never fetched again; a failed load is
tried again next time). Links in the sidebar, its pins, the phone tabs and the More sheet spread
`prefetchOnIntent(to)`: 60 ms of hover, or keyboard focus, starts loading that page. Two seconds
after the page on screen has its code and the window has loaded, the next idle moment fetches
`LIKELY_NEXT` (Top, Library, Search, Now playing, Streams, Insights) side by side, never with
Save-Data or on 2G. Nothing of this runs before the first paint. The full-screen player's code
(small, one key away anywhere) is fetched as soon as the window has loaded (`AppShell`): fetched
on the first F instead, the window would turn solid for full screen before the player could draw.

### Sign-in (OAuth Authorization Code + PKCE)

`spotify/auth.ts` owns the session in a Zustand store (`signed-out`, `signing-in`, `signed-in`,
`demo`).

- **Web:** a random `state` and PKCE verifier are saved (`ss.auth.pending`, expires after
  10 minutes), the browser goes to Spotify's authorize page, and `/callback` completes the login.
- **Desktop:** the WebView's origin can't be a redirect URI, so the UI asks Rust to listen on
  `127.0.0.1:43821` (`oauth_listen` with the expected `state`), opens the consent page in the
  user's normal browser, and waits for the `oauth-callback` event. The listener only accepts
  `GET /callback` with the matching `state` and a loopback `Host` header (anti DNS-rebinding),
  answers anything else with an error page and keeps waiting, closes after the first genuine
  callback, and times out after five minutes. It reads one request per connection, its headers
  capped at 8 KB and 10 s and never its body, so slow or oversized requests can't stall or
  crash it. A sign-in started while one is pending reuses the listener with the new `state` and
  five minutes from then. If no browser opens, the UI shows the link to copy.
- **A wrong Client ID** never comes back: Spotify shows *INVALID_CLIENT* on its own page. So the
  landing page shows the ID in use (masked, `maskClientId`) with **Change**, the desktop wait
  offers **Wrong Client ID?** (cancels and opens `/setup`) next to Cancel, and a failed sign-in
  (`signInFailed` in the store) or a browser sign-in still pending on return
  (`hasAbandonedSignIn`) offers **Check your Client ID** with the redirect URI to compare
  (`components/auth/`). `/setup` is public, so it is where the ID is fixed: it opens with the
  saved ID selected (`state.editClientId`) and can clear it. A failed or cancelled desktop sign-in
  removes its pending login.
- `completeLogin` trusts nothing in the callback URL until its `state` matches the pending login,
  maps OAuth error codes to fixed messages (attacker text is never shown), and exchanges the code
  with the verifier. There is no client secret anywhere.
- Tokens live in `localStorage` (`ss.auth`), with the Client ID that issued them: refreshes use
  that one, so saving another ID to sign in with leaves the current sign-in working until the new
  one completes. `getAccessToken` refreshes a minute before expiry,
  shares one refresh between concurrent callers, and a **session epoch** discards refreshes (and
  other async work, which reads it with `currentSession()`) that started before a sign-out or
  account switch. A rejected refresh (400/401) signs the user out with a message, unless another
  tab has already refreshed the same sign-in (Spotify rotates refresh tokens): then its tokens are
  used. A refresh that can't reach Spotify, or that Spotify fails (5xx), keeps the sign-in. On
  desktop the tokens are also kept outside the WebView (see **Saved state** under Desktop shell).
- **Tabs follow each other** (`followStoredSession`, on `storage` events for `ss.auth` and
  `ss.demo`): a sign-out, a sign-in as someone else or the demo in one tab becomes a new session in
  the others; the same sign-in refreshed elsewhere (same `login` id in the tokens) only swaps the
  tokens. Without this, a tab left open would write its tokens back after a sign-out elsewhere.

### Spotify API client and query layer

- `spotify/client.ts` is a small `fetch` wrapper: bearer token, one forced refresh on 401,
  `Retry-After` on 429 (capped at 30 s, up to three retries), retries for network errors and 5xx
  on GETs, a 20 s deadline per request (token requests too: one lost on a dropped connection would
  otherwise stall every request waiting for it), and typed error codes (`premium_required`,
  `no_active_device`, `rate_limited`, `restricted`, ...). `collectPages` follows `next` links and reports progress so long playlists
  render progressively. In demo mode every call is answered by `spotify/demo/api.ts` instead.
- `spotify/endpoints.ts` has one function per endpoint and returns **domain types** via
  `spotify/normalize.ts`, which tolerates missing fields and both pre- and post-2026 response
  shapes. Components never read raw Spotify JSON.
- `spotify/queries.ts` wraps endpoints in TanStack Query hooks. Keys are scoped by session
  (`demo` / `user`), queries are enabled only with a session, data is fresh for 5 minutes, there is
  no refetch on focus, and 401/403/404 aren't retried. Queries run even when the browser reports
  being offline (`networkMode: "always"`: the demo needs no network, and a real request fails as
  "You're offline" instead of waiting), and failed ones load again on reconnect. The online state
  starts from `navigator.onLine` (TanStack assumes online and only follows events afterwards, so
  a PC still connecting after boot never reloaded what failed).

### Demo mode

`enterDemo()` sets `ss.demo`. `spotify/demo/data.ts` is a deterministic fictional catalogue in raw
Spotify JSON with generated SVG artwork (no copyrighted content), and `spotify/demo/api.ts` answers
the same paths as the real API, including a simulated player, so the real normalisers and UI code
run unchanged. `history/demo.ts` generates about three years of realistic plays,
`lyrics/demo.ts` supplies original lyrics in every lyrics state. Demo data stays in IndexedDB even
on desktop and never touches the SQLite database. Any new endpoint the UI uses needs a demo answer.

### Listening history

- **Dataset** (`history/dataset.ts`): plays stored column-wise (`Float64Array` end times,
  `Uint32Array` ms played and track index, `Uint8Array` flags, platform and country) with interned
  string tables for tracks, artists, albums, platforms and countries, sorted by time. About
  19 bytes per play; 200k plays are a few MB and full-history analytics take milliseconds. Flags:
  skipped, shuffle, offline, incognito, estimated length (recorded plays), played to the end.
  Podcasts and audiobooks are kept apart (per show) so they never skew music stats.
- **Store** (`history/store.ts`): the active account's dataset. `load()` returns the in-flight load;
  every write goes through `mutate()`, which serialises writes, applies them to the latest dataset
  and refuses to commit if the session changed; `reset()` bumps an epoch and terminates a running
  import worker. If storage can't be read at all, saving stops rather than risk overwriting it. A
  save is refused if storage no longer holds what it was computed from (`HistoryChangedError`):
  on the web another tab saved since; on desktop the database answers `"history_changed"` (a save
  that went through but reported an error would otherwise be stored twice). `mutate()` then starts
  again from what storage holds, so a tab opened before an import can't undo it.
- **Storage** (`history/storage.ts`): on the web (and for the demo everywhere) one IndexedDB record per
  account. On desktop, the SQLite database owned by Rust (`history/sqlite.ts` ↔
  `src-tauri/src/history.rs`): `history_load` returns the whole history as one binary blob
  ("SSH1" header, JSON string tables, then 8-byte-aligned columns; see `docs/DATABASE.md`) that is
  decoded straight into typed arrays; saves send only the plays that changed (`history/diff.ts`),
  with `expect: { plays, updatedAt }` of the history they were computed from. A whole history (a
  first save, or after a failed one) goes in 50k-row parts: all but the last to `history_stage`,
  which writes only the connection's TEMP database, and the last `history_apply` with
  `staged: { id, plays }` swaps everything in one transaction, refused if a part is missing, so a
  kill between parts leaves the previous history whole. History left in IndexedDB by older desktop
  versions moves into the database on first load.
- **Rust side**: one connection behind a mutex, opened lazily in the app data folder, WAL mode,
  every save in one transaction, inputs validated (dates, lengths, text clipped to 300 bytes),
  schema migrations in a transaction, files from a newer schema refused untouched (their `-wal`
  too), a `-wal` beside a missing or empty database refused rather than deleted by SQLite, unused
  songs removed, and all work on a blocking worker thread so the window never freezes. A file
  deleted or replaced while open (macOS, Linux; Windows refuses both) is written back or picked
  up, a read-only file is reopened once it is writable again, and the log is cut back to 16 MB
  after checkpoints (`journal_size_limit`). Erasing compacts the file and empties the
  write-ahead log, and quitting closes the database, which folds the log into the file.
- **Import** (`history/parse.ts`, `history/import.worker.ts`): Spotify's Extended streaming
  history, Account data and video history, from JSON or zip, parsed in a Web Worker one zip entry
  at a time with size caps (zip-bomb safe) and count caps (a zip's directory can claim billions of
  entries; `LIMITS` in `parse.ts`), type-checked field by field, de-duplicated against existing
  plays (an exported play replaces the recorded one, and an extended-history play the same play
  from Account data, whichever was imported first; one import reads extended files first). One
  unreadable file never stops the others.
- **Sync** (`history/sync.ts`): Spotify only shares the last 50 plays, so `AppShell` saves
  "recently played" on start-up, when the window becomes visible, every 10 minutes (also hidden or
  in the tray) and 45 s after each song change.

### Analytics

`analytics/` is pure functions over a dataset or over top lists, with tests. A **stream** is a play
of 30 s or more (Spotify's threshold). Days and hours are bucketed in the user's local time zone,
DST-safe. `history.ts` (lifetime totals, streaks, heatmaps, sessions, discovery, records),
`streams.ts` (preset and custom periods with buckets that always cover the whole window),
`entities.ts` (song/artist/album rankings and detail numbers; albums keyed by album and artist),
`topLists.ts` (insights from Spotify's top lists that need no import; fields Spotify removed yield
`null` and the UI explains why). Heavy views compute in deferred renders and mark themselves
`aria-busy` meanwhile.

The pages that show the history (Streams, All time, Insights, Import) ask `useHistoryPhase()`
(`components/history/`) whether it is open yet: it is kept per account, so it opens once Spotify
has said who is signed in, or at once with the account this sign-in had last time
(`useAccountId()` in `spotify/queries.ts`: `/me` answered in the current session is saved with the
tokens as `account`), so a PC that starts before its network does still opens its history and
folders. When neither is known and that request fails, they show the error with a retry rather
than loading for ever. Until it has opened nothing claims there is no history (no "import your
history" yet). While it loads they show `HistorySkeleton`: the stat tiles and first chart they
open with, saying after 8 s that opening is taking longer than usual. When the database can't be
opened (locked, damaged, from a newer version) the phase is `unavailable` and they show
`HistoryUnavailable` (why, and Try again), never the import nudge; a save the database refused
says so ("Couldn't save new plays: …"), not that Spotify couldn't be reached.

**Charts** (`components/charts/`): `ChartFrame` is the card with the "Table" twin; `AreaChart`,
`ColumnChart`, `BarList`, `SplitBar`, `Meter` and the heatmaps (`Heatmaps.tsx`) draw in the theme's
chart and heat tokens. The area and column charts take focus and follow the arrow keys, and say
what they pick through `ChartStatus`, a live region beside the chart (an image's contents are never
read out). A column chart labels only as many columns as fit on one line each (`labelStep` in
`scale.ts`); axes over months label them `Oct ’23` (`monthTick`), because `Oct 23` is how a day
axis reads. `BarList` measures bars against the longest (`max` to set another scale) and takes
`ranked={false}` for lists that aren't rankings. The heatmaps keep the cell the arrow keys reach
in view, and the calendar opens on its latest weeks where it scrolls sideways.

### Player

- `player/store.ts` is the remote control: playback state, devices, queue and the actions (play,
  pause, next, previous, seek, shuffle, repeat, volume, transfer, play a list). Music always plays
  in a Spotify app (Spotify Connect), never in Statsify. State is polled every 5 s while visible,
  3 s while lyrics are on screen and playing (`player/polling.ts`), 30 s when hidden, plus a poll
  right when the song should end; progress is interpolated in between. After a local change,
  older polls are ignored, and after a seek, polls still reporting the old position are ignored
  for 3 s.
- `player/autostart.ts` (desktop): when a "play something" action finds no device, start Spotify
  hidden (`spotify_launch_hidden`), poll devices every second for up to 25 s (each request raced
  against the deadline), then move playback there. Presses during the wait share it; Spotify isn't
  started again within 30 s; a new session never joins an old wait. Pause, volume and seek never
  start Spotify. The Rust side never starts a second copy, takes no input from the UI and detaches
  the process (own process group, AppImage variables removed on Linux).
- `player/resume.ts`: positions of songs that stopped part-way (20 s from either end, kept two
  weeks) are restored with a "Start over" toast; Play with nothing loaded continues the last song.
- `player/preview.ts`: 30-second previews via `preview_url` when present, otherwise Spotify's
  embed player. `player/webPlayer.ts`: the optional Web Playback SDK (browser only in practice; it
  needs Widevine, which desktop WebViews lack).

### Lyrics

`lyrics/useLyrics.ts` looks up the playing track (when lyrics are on), caches the answer in
IndexedDB (found: 30 days, not found: 3 days) and lays it out on the track's timeline.
`hasWords` / `useShowWords` say whether a view has words to lay out; the full-screen player's
Lyrics and Both views show the cover with a `LyricsNotice` (why, and a way out) when it doesn't,
keeping the last answer while the next song's lyrics load so the layout doesn't jump.
`lrclib.ts` asks LRCLIB `/api/get` with title, artist, album and duration, then with a cleaned
title, then `/api/search` picking the closest length; only song metadata is sent (no cookies, no
Authorization header) and responses are size-capped and type-checked. `timeline.ts` and
`lyricsfile.ts` parse LRC (line timing, enhanced word tags) and LRCLIB's word-timed Lyricsfile
YAML with linear-time parsers and limits; without word timing, words are spread across the line.
`clock.ts` follows the player position every animation frame, eases out poll jitter and snaps on
seeks; the views touch only the current word per frame (a CSS variable and a data attribute).
Timing = the default for all songs (`lyricsOffsetMs` in settings) + the song's own nudge
(`lyrics/offsets.ts`, `ss.lyrics-offsets`, keyed by track id like the clock, 500 songs kept).

### Visuals

`visuals/palette.ts` draws the artwork into a tiny canvas, bins the pixels and picks prominent
distinct colours, toned for readable text (dark behind light text, pale behind dark).
`useArtworkPalette` is null while the artwork gives no colours (nothing playing, a first cover
still being read, one that can't be read) and keeps the previous cover's colours while the next
loads; a cover read before is known on the first render, and a failed read is tried again by the
next view that asks. `usePalette` / `useAlbumColors` put the logo greens in that gap, for the views
where colour is the point (full-screen player, opaque waves), except while a first cover is still
being read or the player hasn't answered yet (`waiting`): those views show no waves until the
colours are known and then fade them in, so the greens never glide into the cover's colours. `AlbumWaves.tsx` renders a domain-warped, lit
wave field in WebGL at a fraction of the resolution, at most 24 fps, paused when hidden, still for
reduced motion or performance mode, with a CSS gradient fallback; its canvas keeps an alpha
channel, so the compositor still draws the theme's canvas under it and a missing frame is never a
hole through a solid window to the desktop. `AlbumBackdrop.tsx` puts the
colours behind the app (full screen, always, or never; never in High contrast). Whether it shows is
`backdropShown` (`backdrop.ts`): see-through, "Album colours when see-through" decides; otherwise
the opaque choice does, whatever the transparency setting, so a full-screen desktop window (never
see-through, `useSeeThrough`) gets the user's album background rather than a bare theme canvas,
from the frame the page turns solid, before the window grows (`enteringFullscreen` counts). It
stays under the full-screen player, still when opaque (the player's waves cover it), so the
player never fades in over a bare canvas while the app behind it is hidden. See-through, it
is the theme's neutral canvas at the chosen transparency with the waves mixed in as a 40 % tint
(`backdrop.ts`), and only with real artwork colours: no stand-in greens there, so the glass stays
neutral without them (the tint fades in and out). Text sits straight on the opaque waves, whose lit
crests are far brighter than the canvas, so it keeps its contrast through veils measured in pixels
(`backgrounds.spec.ts`): the canvas keeps 55 % over the backdrop (the waves start from a random phase, so it holds for the brightest crests of any), the full-screen player has
`.immersive-veil`, and subtle text takes the muted colour on both, and on see-through glass, whose
tint and the window's material lighten it (`index.css`); a new view on the
waves needs the same. A see-through window is the same glass
everywhere: the backdrop stays under the immersive player, which then draws no background of its
own; the Lyrics page drops its blurred artwork and shade; pages outside the app shell (landing,
set-up, callback) use the body as their glass (`index.css`). It is glass from the first frame
(`index.html` sets the level before the app's code runs) and holds still: the attributes and
variables `settings/apply.ts` writes, and the backdrop's `data-backdrop`, are set in layout
effects, in the same commit as the views that read the same state, so no frame shows them
disagreeing (glass on glass, or a solid slab), and nothing in the page follows window focus, moves
or resizes (`window-states.spec.ts`). `fullscreen.ts` handles window
full screen (Tauri API on desktop, Fullscreen API on the web) and the immersive player (cover,
lyrics or both), a modal that keeps focus inside.

**Covers that lean toward the pointer** (`components/media/tilt.ts`, `TiltCover.tsx`): the main
covers (Now Playing page and card, the full-screen Cover and Both views, album, playlist and
artist headers) turn a few degrees to face a mouse or pen, slide a few pixels toward it and catch
a sheen (`--tilt-sheen`); cards in grids lean less, listening on the whole card because its link
covers the artwork. `usePointerTilt` writes `--tilt-*` variables at most once per animation frame
(no React render, no pointer capture), measured against a box that doesn't move; the `tilt:`
variant in `styles/index.css` applies the transform only while the pointer is there, for a
hover-capable fine pointer, without reduced motion (system or app) or performance mode. At rest
there's no transform at all, so grids cost no extra compositing layers. Wrap new covers in
`TiltCover` (its class carries the artwork's rounding, which the sheen follows).

### Artwork, library shelf

`media/art.ts` fills in covers and artist photos for history items: Development Mode has no batch
lookups, so it fetches one `/tracks/{id}` (then `/artists/{id}`) at a time, only for rows on
screen, three requests at once, cached in `ss.art` (capped; misses retried after a week).
`library/shelf.ts` stores the user's own playlist folders and up to four sidebar pins per account,
because the API doesn't expose Spotify's folders. Pins reorder by dragging (pointer events in
`components/layout/SidebarPins.tsx`, mouse and pen) or Alt + ↑ / ↓.

**Instant playlists** (`components/library/InstantPlaylist.tsx`): lists from the stats (Insights'
top tracks, forgotten favourites, most skipped; the song rankings on Streams and All time) can be
played (`playUris`, up to 100) or saved as a **private** playlist (`createPlaylist` +
`addPlaylistItems` in `spotify/endpoints.ts`, 100 per request, `/me/playlists` and `/items` with
legacy fallbacks). Saving needs the `playlist-modify-private` scope.

**Liking songs** (`library/liked.ts`, the heart in `components/library/LibraryActions.tsx`): a
heart in the player bar and on the Now Playing card and page, and "Save to / Remove from Liked
Songs" in every song's ⋯ menu (`components/media/useTrackMenuItems.tsx`). `saveToLibrary`,
`removeFromLibrary` and `libraryContains` in `spotify/endpoints.ts` use the February 2026 library
endpoint (`PUT` / `DELETE /me/library`, `GET /me/library/contains`; URIs in the query string, 40
per request). Whether a song is liked is a query per URI (`useIsLiked`, key
`[scope, "liked", uri]`), asked for the playing song and for a row only when its menu opens; idle
callers share one key, so a list makes no cache entry per row. A click shows the change at once;
one request at a time per song sends what's still wanted (like, unlike, like is one request), a
refusal rolls back with an error toast, and answers from an older session are dropped. The
Library's Liked songs list and count are updated in the cache rather than downloaded again.

**Adding to playlists** (`library/addToPlaylist.ts`, `components/library/AddToPlaylistDialog.tsx`,
one dialog in the app shell opened with `openAddToPlaylist`): "Add to playlist…" in the ⋯ menu
and next to the heart on Now Playing. It lists only the playlists Spotify accepts additions to
(your own and collaborative ones), with a filter past eight, and "New playlist" makes a private
one that starts with the song. Spotify keeps duplicates; when the playlist's songs are already
cached the dialog asks before adding again, and it never downloads a playlist just to check.
The cached playlist, its songs and the playlist list are updated in place.

**Permissions added later** (`spotify/consent.ts`, `components/auth/ConsentDialog.tsx`): sign-ins
from before a feature's scope was requested don't have it. `ensureScopes()` checks with
`hasScope()` before trying, and `isMissingScope()` recognises Spotify's 403 "Insufficient client
scope"; both open the one "Sign in again" prompt instead of an error (signing in again grants
every scope). Instant playlists, liking and adding all go through it; use it for any new scope.
Statsify only ever appends to existing playlists: it never removes, reorders or renames anything
in them, and never deletes a playlist.

### Settings and theming

- `settings/store.ts`: one persisted Zustand store (`ss.settings`, versioned). Every field is
  validated on load by `sanitizeSettings` (storage may hold anything), and `migrateSettings`
  upgrades older versions.
- `settings/apply.ts` writes settings onto `<html>` as data attributes (`data-theme`,
  `data-scheme`, `data-accent`, `data-motion`, `data-transparent`, `data-glass` (frosted panels),
  `data-perf`, ...) and CSS variables (surface opacities from the transparency slider), before the
  paint (layout effects), the desktop window material (through `useWindowMaterial`, below), and
  the WebView zoom for interface size (Ctrl + / − / 0).
- **Window material** (Windows only; `visuals/windowMaterial.ts`, `src-tauri/src/window_material.rs`):
  Clear, Acrylic or Mica behind the see-through window. `decideMaterial` is a pure function of
  the settings (material, see-through, performance mode) and the window's state: the material
  whenever the window is see-through and performance mode is off, and a solid page in full
  screen. Focus, maximising and minimising never change it, and there is no plain-blur stand-in:
  Windows draws Mica and Acrylic flat and dark while a window's frame is inactive, so the shell's
  window subclass passes `WM_NCACTIVATE(FALSE)` on to tao and then has the frame drawn active
  again; the blur-behind accent lagged and flickered while windows moved on Windows 11 22H2+, and
  Tauri's `set_effects` stacked it under Acrylic. The controller (`createMaterialController`)
  sends one `window_set_material` per change, holds changes while the window moves, resizes or
  is minimised, and after a move, resize, scale change or regained focus settles (250 ms; 150 ms
  for focus) re-asserts the material once: the shell compares what DWM reports
  (`DWMWA_SYSTEMBACKDROP_TYPE`) and applies it again only if it differs. Full screen leaves the
  material set behind the solid page; `setWindowFullscreen` makes the page solid and waits for it
  to paint before the window grows (`enteringFullscreen`). Windows tints the material light or
  dark by the window's theme, which would follow Windows' own setting, so `apply.ts` sets it to
  the app's (`setWindowTheme`; `null` for the System theme): a dark theme on light Windows gets
  dark glass behind its light text. macOS draws its window frame by the same theme, so the Mac
  build sets it too (Linux doesn't). The Settings control shows only in the Windows build
  (`windowMaterialsAvailable`, from `TAURI_ENV_PLATFORM`).
- **Themes** are sets of CSS custom properties per `[data-theme]` in `styles/index.css`
  (Midnight, OLED, Forest, Light, High contrast; "system" resolves to Midnight or Light). Tailwind
  maps them to colour roles: `canvas`, `surface`, `surface-2/3`, `line`, `line-strong`, `fg`,
  `muted`, `subtle`, `accent`, `accent-hover`, `accent-ink`, `accent-text`, `accent-soft`,
  `danger`, `warning`, `chart`, `chart-muted`, `grid`.
- **Accent token engine** (`settings/accent.ts`): any colour (nine presets or a custom one)
  becomes every accent token (button fill and ink, accent text, glows, chart and heatmap colours)
  for the active theme. Lightness is adjusted in OKLCH (hue kept) until each token meets its WCAG
  target against that theme's surfaces (text ≥ 4.5:1, ink on accent ≥ 4.5:1, charts ≥ 3:1). The
  result is cached in `ss.accentVars`, which `index.html`'s inline script applies before first
  paint, together with the theme and the see-through level (`--bg-alpha` / `--surface-alpha`, the
  same maths as `transparencyVars`), so there is no flash of the wrong colours or of a solid
  window. That script allow-lists theme and accent ids and the variable names and values it
  accepts: keep it in step when adding a theme or accent token, or changing `transparencyVars`.

### Developer log

`lib/devlog.ts` records errors (uncaught, rejections, `console.error/warn`), console output,
every `fetch` (method, endpoint, status, timing, bodies), desktop IPC calls (through
`lib/platform.ts`'s `invoke`, with big payloads summarised), navigation and app events. It lives in
memory only (capped at 1,500 entries and a size budget) and is exported only when the user
chooses. **Secrets are masked before recording**: access/refresh tokens, authorisation codes,
`state`, PKCE verifiers, client secrets, cookies and Authorization headers, in URLs, bodies and
nested data; the System tab masks the address the same way and shows the home folder as `~`.
A signed-in session ending (sign-out, expiry, demo) clears the log, since it holds that
account's API answers. Right-click (or Ctrl + Shift + L) opens it; on desktop, F12 opens the
WebView inspector (`open_devtools`).

### Desktop shell

`lib/platform.ts` is the only bridge to Tauri. Its functions degrade gracefully in the browser,
import Tauri modules lazily, and log every command. `IS_DESKTOP` and `IS_MAC` (`lib/env.ts`) are
read once at start-up. `desktopOs()` names the system from `TAURI_ENV_PLATFORM` (`"darwin"` is
macOS); only the e2e fake desktop has none, and there a Mac's user agent means macOS and anything
else Windows.

| Command                 | Purpose                                                     | Notes                                               |
| ----------------------- | ----------------------------------------------------------- | --------------------------------------------------- |
| `app_info`              | Version, OS, architecture                                   |                                                     |
| `open_devtools`         | WebView inspector (release builds too)                      | Only shows the user their own app                   |
| `oauth_listen`          | Start or retarget the loopback sign-in listener             | Async; binds 127.0.0.1 only; emits `oauth-callback` |
| `oauth_cancel`          | Stop a pending listener                                     | Async (waits for a sign-in still binding the port)  |
| `set_tray_tooltip`      | Current song in the tray tooltip                            | Clipped to 120 UTF-16 units (Windows holds 128)     |
| `history_load`          | Whole account history as a binary blob                      | Async, blocking worker; raw IPC response            |
| `history_apply`         | Insert/delete plays and account metadata in one transaction | Async; validates everything                         |
| `history_delete`        | Erase an account, drop unused songs, VACUUM, empty the log  | Async                                               |
| `history_stage`         | One part of a whole history, into the connection's TEMP database | Async; lands only with `history_apply`'s `staged` |
| `history_info`          | File path, size, play and song counts                       | Async                                               |
| `state_load`            | The saved copy of the UI's `ss.*` keys (`null`: removed)    | Async; a file it can't read is an error, never "empty" |
| `state_save`            | Save changed keys (`null` removes), atomically             | Async; only valid `ss.*` keys, values ≤ 1 MB, file ≤ 4 MB |
| `spotify_launch_hidden` | Start Spotify minimised; `"running"` if it already runs     | Async; `Err("not_installed")` or a readable message |
| `window_set_material`   | Mica, Acrylic or none behind the window (or `reassert` it)  | Windows only, no-op elsewhere; runs on main thread  |

Events from Rust: `oauth-callback` (`{ url }`) and `tray-action` (`play-pause`, `next`,
`previous`). The tray menu also has Open and Quit; left click shows the window. A second launch
focuses the running app (single-instance plugin), and window size, position, maximised, visible
and full-screen state are remembered (`window_state_flags()`: everything but decorations, which
come from the config alone; Mac installs from before the native frame saved `decorated: false`).
On Windows and Linux the window is frameless and transparent; `TitleBar` draws the controls and
drag region (its buttons touch the window's edges, so their focus rings are drawn inside them;
Close takes Windows' caption red, `--caption-close`, under the pointer or focus).

**macOS** keeps the system's frame (`tauri.macos.conf.json`: decorations, `titleBarStyle:
Overlay`, hidden title, the traffic lights placed in the app's 36 pt title bar,
`acceptFirstMouse`): native rounded corners, shadow and full screen in its own Space, and the
frame light or dark with the app's theme (`setWindowTheme`). `TitleBar` then has no buttons, only
a drag region (`data-tauri-drag-region="deep"`, so its centred title drags too; a double-click
zooms) with 80 pt clear each side for the lights. Those are window points: the interface size
zooms the WebView but not the lights, so `apply.ts` publishes the zoom as `--ui-zoom` and the bar
(and the full-screen player's top, `MAC_TITLE_BAR_HEIGHT`) divide by it. Full screen is the green
button or ⌃⌘F, which the default app menu's Toggle Full Screen answers (the page lets it through;
F11 is Show Desktop on a Mac); the window's resize brings the app's full-screen state along
(`useWindowFullscreenSync`, in `App` so the landing and set-up pages follow it too), and
`WINDOW_FULLSCREEN_KEYS` is what the app advertises. Esc doesn't leave full screen there (it
still closes the full-screen player, menus and dialogs). The Ctrl shortcuts take ⌘ too, and the
Mac build advertises ⌘ (`MOD_KEY` in `ui/tips.ts`, the shortcuts list, Settings, the right-click
menu, which also drops the keys WKWebView doesn't have). The red button and ⌘W ask the UI
(`useMacWindowClose` in `App`, through `onWindowCloseRequested`): with "Keep running in the menu
bar" the window hides, otherwise the API closes it (`destroy`) and the app quits. A full-screen
window leaves full screen first and hides once it is out (`leaveWindowFullscreen`: the resize
that finds it out, then 400 ms without another, 1.5 s at most), since tao reports it out at once
while macOS still animates, and a window hidden then leaves its Space behind, black; more close
requests meanwhile are ignored. A Dock click while it is hidden (`RunEvent::Reopen`) shows it
again. Window materials are Windows-only. `acceptFirstMouse` is a trade-off: an inactive window
drags by its title bar in one go (without it, the first click only activates it; tauri#4316),
but the first click on an inactive window also acts on the page, as on Windows.

**Saved state** (`lib/keptState.ts` ↔ `src-tauri/src/app_state.rs`): the WebView keeps
localStorage in its own database and writes it to disk a while after each change, and Windows ends
the app abruptly when it shuts down or the installer updates it (tao answers `WM_ENDSESSION` with
`process::exit`). The WebView could then lose its latest writes (a refresh token Spotify had
already replaced: signed out at the next start) or all of its storage (no settings, no Client ID,
no sign-in, while the history in SQLite was fine). So every write to a kept `ss.*` key
(everything but `NOT_KEPT`: the artwork and accent caches and a sign-in in progress) also goes to
the shell at once (`ss.resume` at most every 30 s; everything when the window hides), removals as
`null` (keys the shell would refuse, or values over 1 MB, stay in localStorage only), and Rust
writes `app-state.json` in the local data folder (`app_local_data_dir`: on Windows not the roaming
one, which could carry one sign-in's tokens to another PC): a new file, flushed, renamed over the
old one (0600 on macOS and Linux). A file from a newer format is refused and left as it is. Every write counts up the file's **generation**, which the UI
notes in localStorage (`ss.kept`) once the save has landed. Before the first render, `main.tsx`
asks for the file (`restoreKeptState`) and decides which side is right:
- localStorage behind the file (its note is older, or missing) lost writes: the file's values go
  back into it;
- localStorage level with it, but different, was changed without the file, by an older Statsify
  that doesn't keep it (switching versions back and forth): localStorage is copied to the file;
- a WebView holding none of the kept keys lost them, whatever its note says: it never erases the
  file.
Then it rehydrates the persisted stores and takes the session put back without starting a new one
when it continues the one read at start-up (`storedSessionContinues`, `takeStoredSession`:
nothing ran under the old one, and stores that clear themselves on a new session would lose what
was put back); another account's session starts a new one, then `putBackRestored`. Nothing is
saved before the file has been read: if it doesn't answer within 3 s the app shows without it,
keeps trying (backing off; a read with no answer after 10 s is asked again, two at most), and
when it answers takes what it holds (`onLateRestore`: a new session, `putBackRestored`,
rehydrate). Where the file is ahead, a change made meanwhile on a value the WebView had lost loses
to it (a sign-out after a refresh refused for a spent token); one made on the file's own value
(signing out or trying the demo while the file was slow) stands; and for a persisted store the
fields the change touched are laid over the file's value (`appStorage` notes each change, with
what the key held, before writing; stores register their defaults through `followOtherTabs`). A
token refresh waits for the file (`whenKeptRead`, up to 20 s), retries with a newer refresh token
of the same sign-in before signing out, and isn't sent at all for a sign-in the file says is over,
so a spent token never signs anyone out. A cancelled or failed desktop sign-in takes whatever
session storage then holds. Timing uses
`performance.now()` (the wall clock can be set back at boot), and a save the shell doesn't answer
in 15 s counts as failed. A file that can't be read is neither trusted nor overwritten. The
browser build has none of this.

**Capabilities** (`capabilities/default.json`) grant the main window only what the UI calls: event
listen/unlisten, a few window calls (minimise, maximise, close, hide, drag, full screen, the
window's light or dark theme, and reading whether it is maximised, minimised or full screen),
webview zoom, and opening `https://`
and `spotify:` links. `capabilities/macos.json` adds, on macOS only, `destroy` for the close
button the UI answers there, so Windows and Linux get nothing more. Window materials go through
the app's own `window_set_material`, not Tauri's `set_effects` (not granted). App commands need no entry (there is
no app manifest), but only the app's own origin can call them; `tests/remote_origins_ipc.rs` checks
that every registered command refuses remote origins under the shipped config. **CSP**: `tauri.conf.json` limits scripts to the app itself and network access to
Spotify's API and accounts hosts, LRCLIB and the IPC channel; images and media to Spotify's CDNs;
frames to `open.spotify.com` (preview embeds). The web build gets an equivalent CSP from
`vite.config.ts` (hash for the inline script, plus Spotify's SDK hosts). A `<meta>` CSP can't set
`frame-ancestors`, so `main.tsx` refuses to start inside any frame (clickjacking) and shows
`pages/Framed.tsx` instead; hosts that can send headers should add `frame-ancestors 'none'` too.

## Spotify Web API constraints

The code works around these; don't "fix" code that looks odd without checking this list.

- **Development Mode (February 2026 rules):** at most five users per Client ID (hence bring your
  own Client ID), the app owner needs Premium; `popularity`, `followers`, user `country`,
  `product` and `email` are gone; no batch lookups (`/tracks?ids=`, `/artists?ids=`), no artist
  top tracks, no other users' profiles or playlists. Every such field is nullable in
  `spotify/types.ts`, and the UI explains what's unavailable.
- **Playlist shape changed:** `playlist.tracks` → `playlist.items`, `item.track` → `item.item`,
  and `/playlists/{id}/items` replaces `/tracks` (with a fallback to the legacy path). Normalisers
  accept both shapes.
- **Library writes:** one endpoint for every kind of item, by URI: `PUT` / `DELETE /me/library`
  and `GET /me/library/contains` (one boolean per URI), with `uris` comma-separated in the query
  string and at most 40 per request. The per-type writes (`PUT /me/tracks` and the like) are gone
  for Development Mode apps (Statsify reads Liked Songs with `GET /me/tracks`). Saving needs
  `user-library-modify`; checking, `user-library-read`.
- **Smaller pages:** `/artists/{id}/albums` refuses `limit` above 10 (paged in tens, then fives);
  search returns at most 10 results per type.
- **History limits:** no total-listening-time endpoint, and "recently played" returns only the
  last 50 plays without play duration. Hence the export import, periodic sync, and the
  "estimated length" flag for recorded plays.
- **Genres** are per artist only; All time looks up the 50 most-played artists, a few at a time.
- **Folders** made in the Spotify app aren't exposed; Statsify has its own.
- **Redirect URIs** must be HTTPS or a loopback IP literal; `localhost` is rejected. Hence
  `127.0.0.1` everywhere.
- **Playback control needs Premium** (403 `PREMIUM_REQUIRED`); with no active device the API
  answers 404 `NO_ACTIVE_DEVICE`; restricted devices answer 403. Spotify reports the playback
  position only when polled, so the UI interpolates, and the lyrics clock smooths.
- **Rate limits:** 429 with `Retry-After`.
- **Previews:** `preview_url` was deprecated for new apps (November 2024); the embed player is
  the fallback.
- **No lyrics in the public API** (the private endpoint would need users' cookies): LRCLIB.
- **Audio:** Spotify's protected audio needs Widevine, which desktop WebViews lack, so the desktop
  app controls the Spotify app instead of playing itself.
- **Images** come as 640, 300 and 64 px variants; `lib/images.ts` picks the smallest sharp one.

## Conventions

### Naming and files

- React components: `PascalCase.tsx`, one main component per file (pages default-export). Hooks
  `useThing`. Other modules `camelCase.ts`. Tests beside the code as `*.test.ts(x)`; e2e specs
  `e2e/*.spec.ts`.
- Zustand stores are `useX` hooks created with `create`; persisted ones use a `name` starting with
  `ss.` (all `localStorage` keys do) and `storage: createJSONStorage(() => appStorage)`, and
  stores holding the user's data or choices call `followOtherTabs()` (`lib/storage.ts`) so two
  tabs never overwrite each other (and are rehydrated after a desktop restore). Other keys go
  through `appStorage`, `writeJSON` or `removeKey`, never `localStorage` directly, so the desktop
  app keeps its copy (`lib/keptState.ts`); a cache that is cheap to lose goes in `NOT_KEPT`. Never
  change a persisted store's `version`: Statsify 1.0.0 to 1.2.2 drop a store saved under another
  version, so going back to one would reset it (`lib/storeVersions.test.ts` pins them). Change
  shapes compatibly instead (the store's `merge` validates every field), and give every store
  `migrate: anyVersion`, so a store saved under any version is kept. What each release stored is
  in `lib/releases.testdata.ts`. IndexedDB:
  `spotify-stats` (history), `ss.lyrics` (lyrics).
- Rust: snake_case; commands named `<area>_<verb>` (`history_load`, `oauth_listen`).
- File names must not differ only by case (checked by `scripts/filenames.test.ts`).
- Use the product name **Statsify** in UI text. The repository is `Kkkermit/Statsify` (it was
  `Spotify-Stats`; GitHub redirects the old address). The crate (`spotify-stats`), the bundle
  identifier (`com.kkkermit.spotifystats`) and the web storage names (the `spotify-stats`
  IndexedDB database, the `ss.*` keys) keep the old name on purpose: the identifier decides the
  desktop data folder and the storage names hold web users' data, so changing either would lose
  everyone's history and settings.

### TypeScript and React

- Strict TypeScript, `import type` for types (`consistent-type-imports`), unused variables only
  with a leading `_`. Avoid `any`; raw Spotify JSON is the one place it is tolerated (with an
  eslint comment), and it is normalised immediately.
- Server data through TanStack Query hooks in `spotify/queries.ts`; client state in small Zustand
  stores; derived values with `useMemo`; heavy computations deferred (`useDeferredValue`) with
  `aria-busy` while stale.
- Async work that outlives a session must check the session epoch (or the history store's) before
  applying its result.
- Anything read from storage, the network, an import or the IPC bridge is untrusted: validate it
  (see `sanitizeSettings`, the normalisers, the export parsers) and never crash on bad data.
- Desktop features go through `lib/platform.ts` and must degrade in the browser.

### Styling and design tokens

- Tailwind utilities with the semantic colour roles above (`bg-surface`, `text-muted`,
  `border-line`, `text-accent-text`, `bg-accent text-accent-ink`, ...). **Never hard-code colours**
  in components; add or reuse a token in `styles/index.css` (and, for accent-derived colours,
  `settings/accent.ts`) so every theme and accent keeps its contrast.
- Shared component classes live in `styles/index.css` (`card`, `chrome`, `eyebrow`, `num`,
  `skeleton`, ...); `cn()` joins class names (clsx) but **doesn't merge Tailwind classes**: of two
  classes for the same property (`h-11` from a size, `h-12` passed in), the one the stylesheet
  lists last wins, whatever their order in `className`. A `className` can add to a primitive, not
  change what it already sets: give the override `!` (`!h-12`), use the primitive's own option
  (`Menu`'s `plain`), or make the alternatives exclusive (`open ? "text-fg" : "text-muted"`).
  Likewise `focus-visible:outline-*` after `focus:outline-none` draws nothing (that sets the
  outline style to none): text fields show focus with `focus:border-fg`.
- Layouts must work from 320 px phones to 4K, with no horizontal page scroll (the page or
  `<main>`, which is the scroll container); the e2e tests check this. Use container-friendly
  layouts and the `xs`/`3xl` breakpoints when needed. A component whose layout depends on its own
  room rather than the window's (the sidebar and page padding take a different share at each size)
  uses a container query: `@container` on it, `@3xl:`-style variants inside (the rankings' columns,
  song rows). A grid that gains columns at a breakpoint
  starts from `grid-cols-1`: an implicit column grows to fit unwrappable content (a long name, a
  row of buttons) and pushes the page sideways on phones. Short windows count too: the `short:`
  variant (480 px high or less: a phone on its side, 200 % zoom) slims the shell's bars to 48 px,
  and sheets and menus never grow past the window (they scroll inside).
- The top bar shares the page's gutters and maximum width (`Page` in `ui/Layout.tsx`), and both it
  and `<main>` keep a scrollbar's room (`scrollbar-gutter: stable`), so its controls line up with
  the page's edges at every width; keep them in step.
- Rows that scroll sideways with a hidden scrollbar (segmented controls, chip rows) use
  `useScrollMore` (`lib/hooks.ts`): it fades the edge that hides more and keeps the chosen
  option in view.
- Motion: Framer Motion through `LazyMotion` (use `m.` components) or CSS keyframes. Everything
  must respect reduced motion (system or the app setting, `data-motion="reduced"`) and
  performance mode (`data-perf`), which also removes blur, glow (`--accent-glow`) and decorative
  animation (the playing bars, the lyrics' breathing dots; `index.css`), keeping only spinners and
  loading shimmer. Shortcuts act on the first keydown only (`e.repeat` is ignored), so a held key
  never flips playback or full screen back and forth.

### Accessibility

WCAG 2.2 AA is a requirement, checked with axe in e2e (`WCAG_TAGS` in `e2e/helpers.ts`, which
includes 2.2's target size). Use semantic elements and the `ui/` primitives (they handle roles,
labels, focus and keyboard): every control has an accessible name that contains its visible
label, menus and dialogs trap and restore focus (Tab out of a menu moves on to the next control),
switches and radio groups use the right roles (one tab stop, arrow keys). Each page has one `h1`
(focus moves to it on navigation and screen readers read it; the page is announced instead only
when focus stays in a text field), charts have a data-table view and keyboard exploration,
icon-only buttons have labels and themed tooltips (`data-tip`, not `title`). Status changes go
through `announce()`; errors are `role="alert"`, progress is `role="status"`.

- **Focus is always visible.** The global ring is `--accent-text` (≥ 4.5:1 on every surface; the
  accent fill can be as pale as 1.6:1 on Light). Never `outline-none` without a replacement:
  cards ring themselves when their link has focus, menu items get an inset ring, text fields a
  strong border.
- **Toggles keep their name** and report on/off with `aria-pressed` ("Shuffle, pressed"), never a
  name that describes the next press. A button whose text says the action ("Pin" / "Unpin") has
  no `aria-pressed`.
- **Targets are at least 24 × 24 px**, or spaced so 24 px circles don't overlap (2.5.8).
- **Dragging always has a single-click alternative** (2.5.7): pins move with their ⋯ menu.
- **Single-key shortcuts** (Space, letters, `/ ? [`) can be turned off (`singleKeyShortcuts`,
  2.1.4); check the setting in any new one.
- **Content on hover** (tooltips) can be hovered and dismissed with Esc (1.4.13); toasts wait while
  hovered or focused, and sit in one polite live region (no live roles of their own).
- **Modal dialogs** (`ui/Dialog.tsx`, the only way to open one) sit in the browser's top layer and
  make the rest of the page inert: app-wide layers draw inside the open dialog meanwhile (toasts
  through `useTopDialog()` in `ui/openDialogs.ts`, tooltips inside their control's dialog, the
  right-click menu). Use the same for any new layer; a portal to `document.body` would be hidden
  under the dialog. A dialog's buttons go in `DialogActions` (they wrap on a 320 px phone, with
  the same space above them in every dialog); a field that should have focus when its dialog
  opens takes `data-autofocus` (React's `autoFocus` runs before the dialog opens, and opening
  focuses Close).
- **Tooltips** come from one layer (`components/ui/Tooltips.tsx`, helpers in `tips.ts`) reading
  `data-tip` (never `title`). Give every icon-only or ambiguous control one; don't add one that
  only repeats a visible label. `data-tip-state` adds a toggle's state ("Repeat: off": say it
  through `aria-pressed` too), `data-tip-side` a side (flips and shifts to stay on screen), and the
  key chips come from `aria-keyshortcuts` (first working combination) or `data-tip-keys` for
  sequences ("G I"; "" for none). Set shortcut attributes with `useKeyShortcuts()`
  (`keys("S")`), which drops single-key ones while they're off. A tip that repeats the name is
  `aria-hidden`; one that adds to it describes the control while it shows. Tooltips never show on
  touch, and their colours are the opaque `--tip-*` tokens.
- **Form errors** are shown next to the field (`aria-invalid`, `aria-describedby`) and focus
  returns to it, not only in a toast.

### Loading, empty and error states

Every data view handles all three, using `components/ui/Feedback.tsx`: `Skeleton*` or `Spinner`
while loading (song lists and card grids use `TrackListSkeleton` and `CardGridSkeleton` from
`components/media/`, stat tiles and chart cards `StatTileSkeleton` and `ChartFrameSkeleton` from
`components/charts/`, the same rows, grid and cards as what arrives, so nothing jumps; a page heading still
waiting for its name says what's coming to screen readers), `EmptyState` (what's missing and what to do: import history, play something...)
and `ErrorState` (friendly title and explanation from `lib/errors.ts`, a Retry button). Toasts
(`lib/notify.ts`) for transient results; error toasts link to the developer log. Features Spotify
no longer provides say so instead of showing zeros.

### Comments

Comments explain **why**: a Spotify API quirk, a platform difference (Windows, macOS, Linux,
WebView2, WebKitGTK), a security reason, a performance trade-off, a non-obvious invariant. Don't
narrate what the code does, don't leave commented-out code, and don't describe old bugs as if
they were current (say what the code guarantees). Doc comments on exported functions and on
modules that need context are welcome.

### Rust

- No `unwrap`/`expect` on user, IPC, file or OS input; `expect` only for invariants, with a
  message. Commands return `Result<T, String>` with a sentence the UI can show (or a stable code
  such as `"not_installed"` that the UI maps).
- Anything that does I/O or waits (database, processes, binding sockets) runs in an `async`
  command on `tauri::async_runtime::spawn_blocking`: plain (sync) commands run on the main thread
  and freeze the window.
- Never build a command line from UI input; programs and arguments are fixed in code, paths from
  the environment must be absolute.
- SQL uses parameters only. Schema changes bump `SCHEMA_VERSION`, add an idempotent step to
  `migrate`, and update `docs/DATABASE.md`.

## Testing

- **Vitest** (`npm test`): jsdom, `scripts/setupTests.ts`, mocks restored after each test.
  Analytics, parsers, the dataset, diffs and storage (with fake IndexedDB and a fake IPC bridge),
  auth, the client, normalisers, settings and accent maths, lyrics parsing and the clock, the
  player's autostart and resume logic (fake timers), the developer log's redaction, and key
  components. Prefer testing pure functions directly.
- **Playwright** (`npm run e2e`): builds the app and serves it on `127.0.0.1:4173`; three projects:
  `desktop` (1366 × 768), `tablet` (820 × 1180, touch) and `phone` (Pixel 7).
  `playwright.config.ts` gives tablet and phone `app.spec.ts` and, from the other specs, only the
  tests whose title contains `[all sizes]` (a `grep` per project, so the rest are never queued
  rather than skipped). Mark a test `[all sizes]` only when its layout or input differs at those
  sizes. Each test should earn its time: check a behaviour once, in the spec that owns it, and
  wait with web-first assertions or `expect.poll` (a fixed `waitForTimeout` only to prove that
  something does _not_ happen), or with `page.clock` for the app's own long timers. CI splits the
  tests between four jobs with `e2e/shard.ts` (below).
  - `app.spec.ts`: demo mode end to end: every route renders without errors, axe-clean, no
    horizontal scroll, at every size; player, library, import, settings and the skip link;
    memory and extreme sizes (desktop project only).
  - `real.spec.ts`: the signed-in code path against `mock-spotify.ts` (empty accounts, 5xx, 429,
    offline, expired and revoked tokens, no Premium, hostile names and links, callback replay,
    corrupt storage, 10,000-track playlists, fixing a wrong Client ID on the web and desktop).
  - `autostart.spec.ts`: starting Spotify hidden, with `fake-desktop.ts` (fake `__TAURI_INTERNALS__`
    bridge that records every command and rejects unknown ones) and `fakeConnect` (devices coming
    online).
  - `window-material.spec.ts`: every `window_set_material` request (`desktop.materials()`) while
    the fake window loses and regains focus, is dragged, maximised, made full screen (F11 and the
    full-screen player), moved to another scale and minimised: set once, never switched, one
    re-assert after each settles; the page solid before the window goes full screen; Settings,
    performance mode and see-through off.
  - `macos.spec.ts`: the Mac app (`fakeDesktop(page, { os: "macos" })`): no window buttons and
    nothing to click under the traffic lights, the drag region, the bar at 380 px and in window
    points at 75 % interface size, ⌃⌘F let through to the app menu, the bar gone in full screen
    (also on the landing and set-up pages), Esc leaving full screen alone, ⌘ shortcuts and their
    labels, the red button hiding (in full screen, once out of it) or closing the window by "Keep
    running in the menu bar", no window materials. How the real frame looks needs a Mac.
  - `library-actions.spec.ts`: liking from the player bar and from a song's menu, adding to an
    existing playlist and to a new one, the duplicate question, missing permissions (before
    trying and from Spotify's 403), and that list rows don't each ask Spotify; demo and fake.
  - `playlists.spec.ts`: instant playlists (demo, signed in, missing permission), per-song lyrics
    timing, dragging and keyboard-moving pins.
  - `regression.spec.ts`: races and bad networks: saves that outlive their page, two tabs sharing
    storage, going offline and back, requests that never answer, quick full-screen toggling,
    held shortcut keys, a seek set without pointer or keys (a screen reader), focus while a
    page's code is still downloading, page code prefetched once on hover and idle.
  - `a11y.spec.ts`: WCAG 2.2 AA beyond plain pages: every theme opaque and 90 % see-through,
    with the extreme accents (Mono, yellow, black; one test per theme and look) and the focus
    ring's contrast, open menus, dialogs, sheets, toasts and the full-screen player, the phone's
    More sheet, and what axe can't see: focus order out of menus,
    visible focus, truncated links, radio groups, single-key shortcuts, moving pins without
    dragging, hoverable tooltips (their state, key chips, contrast in every theme, no tips left
    behind by a tap), form errors.
  - `versions.spec.ts`: updating from v1.0.0 and v1.2.2 (their storage as recorded in
    `app/lib/releases.testdata.ts`), and switching to an older release and back: nothing reset,
    nobody signed out.
  - `database.spec.ts`: the history database slow, failing (locked, newer version) then retried,
    never answering, returning a corrupt blob; saves of new plays and imports failing or slow, an
    answer lost, reloads mid-sync and mid-import: history afterwards = history before + new plays.
  - `storage-faults.spec.ts`: the desktop app with a saved copy that is slow, fails or never
    answers (reads and saves), a slow, offline, flapping or refusing network and token endpoint,
    and races (restart storms, signing out, trying the demo or signing in while the copy is slow,
    account switches, hiding the window): no wrong sign-out, nothing reset, the UI usable.
  - `restart.spec.ts`: the desktop app after Windows restarts or the installer updates it: a
    WebView that lost all its storage, a rotated refresh token it never saved, a sign-out it never
    saved, starting offline, switching to an older version and back, and playlist folders, each
    put back from (or copied to) the shell's copy. `fake-desktop.ts` keeps its `savedState` and
    `savedGeneration` in the test, outside the page, so they outlast a reload and a wiped storage;
    `restartAfter` changes storage from a page of the same origin that runs no app code, as a real
    restart would (a page still running writes back as it unloads).
  - `lyrics.spec.ts`, `fullscreen.spec.ts`, `personalise.spec.ts`, `streams.spec.ts`,
    `devlog.spec.ts`, `uplift.spec.ts`: lyrics sync, full screen and album colours, accents and
    pins and the desktop window, streams and the database round trip, the developer log, and UI
    details.
  - `covers.spec.ts`: covers leaning toward the pointer, still with reduced motion and in
    performance mode, links under them still working, no sideways scroll.
  - `backgrounds.spec.ts`: a see-through window is the same glass everywhere (pages outside the
    shell, the Lyrics page, the full-screen player, measured in pixels: neutral with nothing
    playing, never the stand-in greens), text contrast over the album waves and the tinted glass
    measured against the real pixels behind it (axe can't see a canvas), frosted panels, and
    performance mode's missing glow, bars and blur.
  - `window-states.spec.ts`: the background in every window state (in a window, maximised, F11
    full screen, the full-screen player with and without it, focused or not, every theme and
    transparency level, window sizes up to 3840 px wide): glass from the first frame, the exact
    see-through level painted (screenshots with nothing behind the page), no change through bursts
    of move, resize and focus events, the same pixels with another window active, and a full-screen
    window that can't be see-through showing the chosen album background. Pixel helpers
    (`paintedAlpha`, `contrastBehind`, `recordBackground`) live in `e2e/pixels.ts`.
  - `security.spec.ts`: attacks from outside: another site framing the app, sign-in scopes and
    PKCE parameters (web and desktop), secrets in the developer log's system info, double
    submits, and hostile values in every `ss.*` storage key.
  - `ux.spec.ts`: what people notice in use: choices and new pins kept in view, whole values
    rather than clipped ones, loading states that don't claim "nothing", the import nudge while
    only synced plays exist, and the import summary's wording.
  - `music.spec.ts`: the music pages and the player as people see them: song titles given room
    on a phone, loading shapes where songs and covers arrive, the Now Playing song in view on a
    laptop, section buttons under their title on a phone, very long names, disabled sliders, and
    headers that read evenly.
  - `stats.spec.ts`: the stats and history pages at the sizes and in the states where their layout
    gave way: names and figures given room on tablets and 320 px phones (rankings, every play, the
    saved log, the detail sheet), chart labels on one line, month axes, the calendar on a phone,
    the top lists' grid, the import figures, and loading, failing and empty states that say what
    is happening (the listening clock, offline history pages, Insights before the history opens,
    Top genres), shaped like what arrives.
  - `shell.spec.ts`: the app shell, the pages outside it and shared overlays as laid out: the
    More sheet and menus on short screens, the top bar against the page's edges up to 2560 px,
    slimmer bars at 384 px high, long pin names, Settings rows spaced alike, field errors and
    focus, dialog buttons on a 320 px phone, the right-click menu over dialogs, toasts, the
    sign-in wait taking focus, and the desktop title bar's focus rings and Close.
  - Shared helpers: `trackErrors(page)` (assert no page or console errors), `noSeriousA11y(page,
label)` (axe WCAG 2.2 A/AA, no serious or critical violations), `enterDemo`, `seedDemo`,
    `settled` (wait for `aria-busy` to clear).
  - Tests assert what users see, using roles and accessible names, not CSS classes.
  - `e2e/shard.ts <n> <total> <file>` writes the `n`th of `total` lists of tests, dealt out in
    turn (Playwright's `--shard` cuts consecutive runs, which gave one job all the slowest specs),
    for `npx playwright test --test-list <file>`; it fails if Playwright doesn't pick every test
    it wrote. CI's jobs serve a build made once (`E2E_PREBUILT=1` skips the build in the
    config's web server) and run two workers each.
- **Rust** (`cargo test` in `src-tauri/`): unit tests in each module (schema, migrations,
  validation, the binary format, random saves checked against a model, a 200k-play history, the
  sign-in listener against raw, malformed, slow and oversized HTTP requests, launch plans,
  window-material plans) and integration tests through the IPC layer with Tauri's mock runtime
  (`tests/`), including hostile input, damaged database files, concurrent calls, rejecting remote
  origins and answering off the calling thread. `tests/process_kill.rs` re-runs the test binary as
  a writer and kills it between staged parts, inside saves, inside erasing and mid-write of
  `app-state.json`, then checks the files hold exactly one finished save; files as every shipped
  schema made them (with and without their `-wal`) open with every row kept. The read-only tests
  skip themselves as root. `tests/history_bench.rs` times the history
  commands and their heap on 200k plays; run it before and after touching that code:
  `cargo test --release --test history_bench -- --ignored --nocapture`. Launcher tests use a fake
  `spotify` script and skip themselves if a real Spotify is installed at a fixed path. Windows-only
  code (the window material's subclass) isn't compiled on the Linux CI runners: check it with
  `cargo check --target x86_64-pc-windows-msvc` where the Windows SDK is available, or rely on the
  Windows desktop build in `desktop.yml`.
- **Workflows** (`.github/workflows/`, every action pinned to a commit SHA, Dependabot keeps them
  current):
  - `ci.yml`: on pull requests and pushes to `main` (not pushes to other branches, which would
    run every pull request twice; start it by hand for a branch without one). Jobs side by side:
    **Build** (`vite build` once, uploaded as `statsify-web`), **Types, lint & unit tests**, four
    **End-to-end tests** jobs that download that build (`e2e/shard.ts`; screenshots of failures
    as `e2e-failures-<n>`), and the three cargo checks. The branch rules require two checks by
    name: **Lint, test & build**, a job that needs the others and fails unless each passed or
    wasn't needed, and **Desktop shell (Rust)**; keep both names when changing the jobs. A
    "What changed" job skips the end-to-end tests for changes to Markdown, `docs/` and
    `.github/` (other than `ci.yml`), and the Rust checks for changes outside `src-tauri/`;
    a skipped job counts as passed, so use a job-level `if`, never `on: paths`, in this
    workflow (a required check that never starts blocks merging). Also callable
    (`workflow_call`, `run: all` or `build`).
  - `desktop.yml`: installers on Windows, Linux and macOS (universal) when the app's code reaches
    `main`, and on pull requests that change `src-tauri/`, the dependencies, `vite.config.ts` or
    the workflow; also callable. Pre-release versions skip the MSI (WiX accepts numeric versions
    only).
  - `release-on-main.yml`: on every push to `main`, reads the version from `package.json` and,
    when `v<version>` has no tag yet, calls `release.yml` for that commit; otherwise it stops
    there. Releasing is setting the version (`npm run version:set`) and merging it.
  - `release.yml`: called by `release-on-main.yml`, or on a pushed `v*.*.*` tag. It checks the
    version (`scripts/set-version.mjs --check`, and that a full release is on `main`), calls
    `ci.yml` and `desktop.yml`, packages the files with `SHA256SUMS.txt` and publishes a GitHub
    Release with generated notes, creating the tag on the commit when it doesn't exist. The
    "release tags" ruleset must not restrict creating `v*` tags for that (RELEASING.md,
    One-time set-up: a personal repository's ruleset can't list GitHub Actions as a bypass
    actor); otherwise the release is left as a draft for an admin to publish. Pull requests
    that change it or the version script run a dry run, which calls `ci.yml` with `run: build`
    (the pull request's own CI run has the checks).
  - `pages.yml` (**Website**): builds `site/` from the full git history and tags, runs its tests
    (`npm run site:test`: axe in both colour schemes, no sideways scroll from 320 px to 4K, the
    downloads per system, the changelog, tabs, search and the menu) and publishes it to GitHub
    Pages, on pushes to `main` that change the site and when `release.yml` starts it after a
    release; pull requests that change the site run the build and tests only. CI's end-to-end
    tests skip changes that only touch `site/`.
  - `codeql.yml`: code scanning for TypeScript, Rust and the workflows, on pull requests,
    pushes to `main` and weekly.
  - `labeler.yml`: labels pull requests by files (`.github/labeler.yml`) and title type; the
    release notes group by those labels (`.github/release.yml`). Runs on `pull_request` (GitHub
    blocks `pull_request_target` on public repositories by default) and skips pull requests from
    forks, whose token can't add labels; it never checks out or runs the pull request's code.
  - Concurrency groups include `github.workflow`, so a called run and a push run of the same
    branch don't cancel each other; keep that when adding callable workflows.

## Security and privacy

- **No secrets in the repository**, ever: no tokens, keys, `.env` files or personal data. The
  Spotify Client ID is public by design but still belongs in `.env.local` (git-ignored) or the
  in-app setup, not in code. CI's optional `SPOTIFY_CLIENT_ID` is a repository variable, not a
  secret.
- **PKCE only, no client secret.** Never add a server, proxy or secret to the sign-in.
- **Least-privilege scopes:** `SCOPES` in `spotify/auth.ts` asks only for what a feature uses
  (`streaming` and `user-read-email` only in the browser build, because Spotify's Web Playback
  SDK refuses a token without them; Statsify never reads the address).
  `playlist-modify-private` saves instant playlists and adds to private and collaborative playlists, `playlist-modify-public` only adds
  songs to the user's own public playlists (Statsify never creates or publishes a public one),
  and `user-library-modify` likes and unlikes songs. Adding a scope needs a feature that uses it
  and the shared "sign in again" prompt for older sign-ins; `e2e/security.spec.ts` checks the
  list.
- **The user's data stays on their device.** No telemetry, analytics or crash reporting. Network
  traffic goes only to Spotify (API, accounts, CDNs, embeds) and, for lyrics, LRCLIB with song
  metadata only. Lyrics can be switched off. Don't add new hosts without updating both CSPs and
  explaining why.
- **Redaction:** anything that could carry a secret must pass through the developer log's
  sanitiser; new secret-bearing parameter or field names go into its lists (with a test in
  `lib/devlog.test.ts`).
- **Untrusted input** from Spotify, LRCLIB, imports, storage and IPC: render as text only (no
  `dangerouslySetInnerHTML`), validate types and sizes, open only `https:` and `spotify:` links
  (`isSafeExternalUrl`), neutralise CSV formulas, keep parsers linear-time with limits, and cap
  response bodies while they are read (not after). Lookups keyed by names from outside (artists,
  songs) use a `Map` or an `Object.create(null)` table, so "constructor" or "__proto__" is just a
  name.
- **Desktop:** least-privilege capabilities (add the narrowest permission for a new Tauri API,
  remove unused ones), commands validate all input, the loopback listener's checks stay intact.
  `app-state.json` holds the sign-in's tokens like localStorage does: only the user can read it,
  and the developer log records which keys were saved or read, never their values.
- Fixtures, tests and screenshots use the demo or the fake API, never real listening history.
- Report vulnerabilities privately ([SECURITY.md](SECURITY.md)).

## Recipes

### Add a page

1. Create `app/pages/<Name>.tsx` with a default export. Use `Page` (sets the document title, which
   is announced on navigation) / `PageHeader` (the page's one `h1`, focused on navigation) /
   `Section` from `components/ui/Layout.tsx`.
2. Get data through a hook in `spotify/queries.ts` (add an endpoint function in `endpoints.ts`
   returning normalised types, and a query with a session-scoped key), or from `useHistory` for
   history data. Handle loading, empty and error states.
3. If it calls a new Spotify endpoint, answer it in `spotify/demo/api.ts` (raw Spotify shape) and
   in `e2e/mock-spotify.ts`.
4. Add its loader to `pages` and its path to `BY_PATH` in `routes.ts` (and to `LIKELY_NEXT` if
   people often open it next), a `lazy(pages.<name>)` route in `App.tsx` inside the
   session-guarded children, and a nav entry in `components/layout/nav.ts` (and `MOBILE_TABS`, or
   the `g` shortcuts in `components/layout/useShortcuts.ts` plus the entry's `keys`, if it
   deserves one).
5. Add the route to `ROUTES` in `e2e/app.spec.ts` (renders, no errors, axe, no horizontal scroll,
   at every size) and spec its behaviour.

### Add a setting

1. Add the field to `Settings`, `DEFAULT_SETTINGS` and `sanitizeSettings` in `settings/store.ts`
   (validate type and range). Bump the persisted version and extend `migrateSettings` only when
   existing saved values change meaning.
2. Add the control to its group in `pages/Settings.tsx` (or `components/settings/` for the Account
   and Data groups, the theme and the accent pickers), using `SettingRow` from
   `components/settings/SettingsLayout.tsx` and `Switch`, `Segmented`, `Slider` or `Select` from
   `components/ui/Controls.tsx`, with a label and a short description.
3. Read it with `useSettings((s) => s.field)`. Appearance settings are applied in
   `settings/apply.ts` (data attribute or CSS variable on `<html>`); if they must apply before first
   paint, extend `index.html`'s inline script and its allow-lists too.
4. Test `sanitizeSettings` in `settings/store.test.ts`, and the visible behaviour in an e2e
   spec.

### Add a desktop command

1. Write `#[tauri::command]` in the relevant `src-tauri/src/` module. Validate every argument,
   return `Result<T, String>`, and make it `async` with `spawn_blocking` if it does any I/O or
   waits. Register it in `with_commands` in `lib.rs` (take `AppHandle<R>` / `WebviewWindow<R>`
   generic over `R: Runtime`, so the IPC tests can call it), and add it to the list in
   `tests/remote_origins_ipc.rs`.
2. Call it from the UI through a function in `lib/platform.ts` (or a module using
   `invokeDesktop`) that degrades in the browser; summarise large arguments in `summarizeArgs`
   so the developer log stays small and private.
3. Answer it in `e2e/fake-desktop.ts`'s `handle()` (unknown commands are rejected and listed).
4. Test it through the IPC layer like `src-tauri/tests/history_ipc.rs`, with the helpers in
   `tests/common/` (the exact argument shapes the UI sends, rejection of remote origins), plus unit
   tests for the logic.
5. If the UI needs a new Tauri core or plugin API (not your command), add the narrowest permission
   to `capabilities/default.json` (or, for one system only, a capability with `platforms`, like
   `capabilities/macos.json`). Update the command table in this file.

## Definition of done

A change is done when:

- [ ] `npm run typecheck`, `npm run lint`, `npm test` and `npm run build` pass (`npm run check`).
- [ ] `npm run e2e` passes when the change can affect the UI, including the axe checks.
- [ ] Rust changed: `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings` and
      `cargo test` pass in `src-tauri/`.
- [ ] New behaviour has tests at the right level; a bug fix has a test that fails without it.
- [ ] Loading, empty and error states, keyboard use, screen readers, reduced motion, every theme
      and phone to desktop sizes are handled; demo mode still works.
- [ ] No secrets, personal data or new network hosts slipped in; anything secret-bearing is
      redacted in the developer log.
- [ ] Docs match the code: README (features, install, setup, FAQ), `docs/GUIDE.md` (user-visible
      behaviour and troubleshooting), `docs/DEVELOPMENT.md` (set-up, commands, CI),
      `docs/DATABASE.md` (schema), `docs/RELEASING.md` (the release pipeline), and this file
      (architecture, commands, conventions).
- [ ] Commits follow the [commit style](CONTRIBUTING.md#commits) on a `feature/<name>` branch.

## Performance budget

Statsify should stay light: it often runs all day in the tray. Measured for 1.0 (Chromium and
Linux; check again when you touch these paths):

| What                              | Budget                                                                               |
| --------------------------------- | ------------------------------------------------------------------------------------ |
| Initial JS (gzip)                 | about 180 KB (React, router, motion and query vendor chunks); pages load on demand, prefetched on hover and once when idle |
| JS heap after visiting every page | about 50 MB (an e2e test fails above 120 MB)                                         |
| History in memory                 | at most 19 bytes per play (checked in tests)                                         |
| Full Insights on 300k plays       | about 0.3 s, in a deferred render so controls stay responsive                        |
| 10,000-track playlist             | about 20 rows in the DOM (virtualised)                                               |
| Network while idle                | one player poll every 5 s visible, 30 s hidden; history sync every 10 min            |
| Desktop release binary            | about 6 MB on Linux with Tauri 2.13 (LTO, `opt-level = "s"`, stripped)               |
| Idle CPU                          | effectively zero once the UI settles; WebGL waves at most 24 fps, paused when hidden |

## Gotchas

- Use `127.0.0.1`, never `localhost`, for dev URLs and redirect URIs.
- Write storage through `appStorage` (or `writeJSON` / `removeKey`), not `localStorage`: a key
  written directly isn't copied on desktop and is lost with the WebView's storage.
- Tauri includes `src-tauri/windows/installer-hooks.nsh` near the top of its installer script,
  before `PRODUCTNAME` and the rest are defined: keep everything in it inside the hook macros.
- `cargo` builds need `dist/index.html` to exist (see Commands).
- `package.json` pins `playwright-core` to `@playwright/test`'s version (`"$@playwright/test"` in
  `overrides`), so bumping `@playwright/test` (by hand or by Dependabot) moves both.
- Not every file is Prettier-formatted yet; format files you add, but don't reformat whole files
  you only touch lightly.
- In CSS, write a `-webkit-` property before its unprefixed twin: written after it, the build's
  minifier drops the unprefixed one, and Chromium (WebView2) ignores some `-webkit-` ones, such as
  `-webkit-backdrop-filter`.
- `IS_DESKTOP` is decided once at start-up; a Tauri bridge appearing later is ignored on purpose.
- The bundle identifier in `tauri.conf.json` decides where users' data lives; never change it.
- `acceptFirstMouse: true` on the Mac window: the first click on an inactive window acts on the
  page too (like Windows), in exchange for dragging an inactive window by its title bar in one go
  (tauri#4316). Keep it unless that click-through causes trouble.
- `tauri.macos.conf.json` is merged over `tauri.conf.json` as a JSON merge patch (RFC 7396), which
  replaces arrays whole: it repeats the entire `main` window. Change a window setting in both
  files (`scripts/tauri-config.test.ts` fails if they drift apart beyond the Mac keys).
- Changing the history schema or the binary load format needs matching changes in
  `src-tauri/src/history.rs`, `app/history/sqlite.ts`, their tests and `docs/DATABASE.md`.
