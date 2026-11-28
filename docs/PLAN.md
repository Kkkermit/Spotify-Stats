# Statsify: plan, tech stack and architecture

This document is the blueprint for the app: what it does, why it is built this way, how the
pieces fit together, and where it goes next.

## 1. Goals

| Goal | How it is met |
| --- | --- |
| Installable **Rust desktop app** (a `.exe` on Windows 11) | Tauri 2: Rust shell + the system WebView (WebView2). NSIS/MSI installers. |
| Sign in with Spotify | OAuth 2.0 Authorization Code + **PKCE** (no client secret anywhere). |
| Full stats: minutes listened, top songs/artists, recent plays, most/least played | Spotify top lists + recently played + **imported data export** for lifetime stats. |
| Playlists: read, search, browse | Every playlist + liked songs, filter, sort, in-playlist search, per-playlist stats. |
| Control Spotify: play, skip, whole playlists, shuffle, repeat, snippets | Spotify Connect via the Web API, optional in-app Web Playback SDK, 30-second previews. |
| Artwork everywhere | Right-sized Spotify images (64/300/640 px) with lazy loading. |
| Import the whole account history | Drag-and-drop the Spotify privacy export (zip/json), parsed in a Web Worker. |
| Good styling, animation, accessibility, all screen sizes | Design tokens, 5 themes, 4 green accents, motion that respects reduced-motion, WCAG 2.1 AA checks in CI, phone → 4K layouts. |
| Themeable transparency | Transparent background on/off + 0–90 % slider; Windows 11 Mica/Acrylic behind the window. |
| Low RAM / CPU / GPU | WebView2 instead of Electron, code-splitting, virtual lists, columnar history, gentle polling, performance mode. |
| Safe for a public GitHub repo | No secrets in code, `.env*` ignored, CI with read-only permissions, synthetic demo data. |

## 2. Spotify platform constraints (as of late 2026)

These shape the design, so they are worth stating up front.

- **No "total minutes listened" endpoint.** The Web API only gives top items (3 time ranges) and the
  last 50 plays. Lifetime minutes therefore come from Spotify's **privacy data export**, which the app
  imports. The app also logs new plays from "recently played" while it runs, so history builds up
  automatically.
- **February 2026 Development Mode changes.** For apps in Development Mode (every self-created app):
  the app owner needs Premium, at most **5 users** can be added, and several fields and endpoints were
  removed: `popularity` (tracks/artists/albums), `followers`, user `country`/`product`/`email`, batch
  lookups, artist top tracks, other users' profiles and playlists. Playlist objects now use
  `items`/`item` instead of `tracks`/`track`, and library writes moved to `/me/library`. The app's
  normalisers accept both old and new shapes, and every removed field is optional in the UI
  (e.g. "mainstream score" explains why it is unavailable).
- **Redirect URIs** must be HTTPS or a loopback IP literal. `localhost` is rejected, so the dev server
  runs on `127.0.0.1` and the desktop app listens on `127.0.0.1:43821`.
- **Playback control requires Premium** (a rule for all third-party apps). Without Premium, the app
  still shows all stats, previews tracks and opens them in Spotify.
- **Preview MP3s** were deprecated for new apps (Nov 2024), so snippets use Spotify's official embed
  player, falling back from `preview_url` when present.
- Because of the 5-user limit, the app is **bring-your-own Client ID**: each person creates a free
  Spotify developer app and pastes its (public) Client ID on first run.

## 3. Tech stack

| Layer | Choice | Why |
| --- | --- | --- |
| Desktop shell | **Tauri 2 (Rust)** | Native `.exe`, ~5 MB binary, uses WebView2 already on Windows 11 (no bundled Chromium like Electron), Mica/Acrylic, tray, single-instance. |
| Rust crates | `tauri`, `tauri-plugin-opener`, `tauri-plugin-single-instance`, `tauri-plugin-window-state`, `tiny_http`, `serde` | Minimal: OAuth loopback listener, tray, window state. Release profile uses LTO, `opt-level = "s"`, stripped symbols. |
| UI | **React 19 + TypeScript 6** | Mature, accessible component model; strict types end to end. |
| Build | **Vite 8** (Rolldown) | Fast builds, per-route code splitting, vendor chunks for caching. |
| Styling | **Tailwind CSS 4** + CSS variables | Design tokens per theme/accent; transparency via `color-mix()`; container queries for list layouts. |
| Routing | React Router 7 | Lazy routes, `aria-current` nav links. |
| Server state | TanStack Query 5 | Caching (5 min stale / 15 min GC), retries, no refetch-on-focus storms. |
| Client state | Zustand 5 | Tiny stores for auth, player, settings (persisted), history, toasts. |
| Lists | TanStack Virtual | 10,000-track playlists render ~20 rows. |
| Motion | Framer Motion (LazyMotion `domAnimation`) + CSS keyframes | Entrance/exit transitions; globally disabled for reduced motion. |
| Storage | IndexedDB (`idb`) | Listening history stored as typed arrays. |
| Zip | `fflate` | Small, fast, decompresses one file at a time. |
| Icons / font | Lucide (tree-shaken), Figtree (bundled, offline) | Consistent icons; no network font loads in the desktop app. |
| Charts | Hand-built SVG | Tiny, accessible (table view for every chart, keyboard crosshair), validated colour palette. |
| Tests | Vitest + Testing Library, Playwright + axe-core | Unit, component, end-to-end on 3 screen sizes with accessibility scans. |
| CI | GitHub Actions | Lint/type/test/build/E2E; Rust fmt + clippy; Windows/macOS/Linux installers. |

## 4. Architecture

```
┌──────────────────────── Statsify.exe (Rust, Tauri 2) ──────────────────────────────┐
│  main window (frameless, transparent, Mica)   tray icon (play/pause/next/prev)      │
│  OAuth loopback listener 127.0.0.1:43821      single instance · window state       │
│                       │ events / commands (IPC)                                     │
│  ┌──────────────────── WebView2 ─────────────────────────────────────────────────┐ │
│  │ React UI (pages, player bar, charts)                                         │ │
│  │   ├─ spotify/  auth (PKCE) · client (401 refresh, 429 backoff) · normalisers   │ │
│  │   ├─ player/   Connect controls · Web Playback SDK (optional) · previews       │ │
│  │   ├─ history/  IndexedDB columnar store · import Web Worker · recent sync      │ │
│  │   ├─ lyrics/   LRCLIB lookup + cache · LRC/Lyricsfile parsers · sync clock     │ │
│  │   └─ analytics/ pure functions over typed arrays                              │ │
│  └──────────────────────────────────────────────────────────────────────────────┘ │
└──────────────────────────────────────┬──────────────────────────────────────────────┘
                                       │ HTTPS (only)
          accounts.spotify.com · api.spotify.com · i.scdn.co · lrclib.net (lyrics)
```

Key decisions:

- **The app is a remote, not a player.** Music plays in the Spotify app (or any Connect device), so
  playback costs this app almost nothing. Optional in-browser playback uses Spotify's SDK; it needs
  DRM (Widevine) that desktop WebViews usually lack, so the desktop app controls the Spotify app.
  When Play finds no device and no computer is online, the desktop app starts Spotify hidden
  (`Spotify.exe --minimized`, the Store app's alias, `open -g -j -a Spotify` on macOS), polls the
  device list every second (each request capped at the remaining time) for up to 25 s and moves
  playback to the new computer. Only "play something" actions start it (never pause, volume or
  seek); presses made during the wait share it and only the latest runs; an already-running
  Spotify isn't started again; a launch that never came online isn't repeated within 30 s; a new
  session never joins the old one's wait. The launch command takes no input from the UI. Tested by
  a simulated player suite (fake timers), a simulated desktop E2E suite (fake Tauri bridge and
  Spotify Connect) and Rust IPC tests with a fake `spotify` executable.
- **Sign-in on desktop** opens the consent page in the user's normal browser (already logged in to
  Spotify), receives the redirect on the loopback listener, and completes PKCE inside the app.
- **Columnar history.** 200k plays take ~4 MB as typed arrays instead of ~40 MB as objects; full
  lifetime analytics run as tight loops in milliseconds. Imports run in a Web Worker, reading a zip one
  entry at a time to keep peak memory low.
- **Lyrics** come from LRCLIB (free, open, no API key), looked up by title, artist, album and length:
  `/api/get`, then a cleaned title, then `/api/search` by closest length. Answers (including "none")
  are cached in IndexedDB. Lines are timed by the source; words use LRCLIB's word-level Lyricsfile or
  enhanced-LRC tags when present, otherwise they are spread across the line by length. A clock driven
  by `requestAnimationFrame` follows the player's position, easing out poll jitter and snapping on
  seeks. Only the word being sung is touched per frame (a CSS variable and a data attribute). Spotify's
  own lyrics aren't in its public API, and using its private endpoint would mean handling users'
  Spotify cookies, so it isn't used.
- **Album colours** come from the artwork: drawn into a 32×32 canvas, binned, and the most
  prominent distinct colours picked, then toned so text stays readable (luminance ≤ 0.11 behind
  white text, ≥ 0.62 behind dark text). A WebGL shader draws a domain-warped, lit wave field at
  1/6 resolution (≤ 360 px wide), at most 24 fps (12 fps drifting when see-through, one frame with
  reduced motion or performance mode), paused when hidden; colours glide between songs. CSS
  gradients stand in without WebGL. Full screen uses the Tauri window API on desktop and the
  Fullscreen API in browsers; the immersive player is a modal overlay with focus kept inside.
- **Pictures for history items.** Imported history has track links but no artwork, and batch
  lookups are gone for Development Mode apps. Covers and artist photos are therefore fetched one
  track at a time (`/tracks/{id}`, then `/artists/{id}` for a photo), only for rows on screen,
  three requests at a time, and cached on the device (`ss.art`, capped, misses retried after a week).
- **Resume where songs stopped.** The player store's polls are watched: when a song changes partway,
  its position is kept (two weeks, songs only, 20 s from either end); when it next starts from the
  top it is seeked back, with a Start over toast. Play with nothing loaded continues the last song
  in its playlist or album at its position. After a seek, polls that still report the old position
  are ignored for 3 s, so lyrics and the progress bar don't jump back.
- **Demo mode** is a complete mock of the Spotify API (fictional catalogue, generated artwork, a
  simulated player and ~3 years of synthetic history). It powers the "Explore the demo" journey and all
  end-to-end tests.

## 5. User journeys

1. **First run** → Landing → *Connect Spotify* → Setup (create Spotify app, copy the redirect URI,
   paste Client ID, validated) → browser consent → back in the app on **Overview**.
2. **Just looking** → Landing → *Explore the demo* → the whole app with sample data; *Use my Spotify*
   is always one click away.
3. **Daily check-in** → Overview: now playing (with controls), 30-day minutes and plays with deltas,
   top artist, streak, top tracks, recent plays, listening clock.
4. **Charts** → Top charts → Tracks / Artists / Albums / Genres & eras × 4 weeks / 6 months / 1 year,
   with rank movement, play all, shuffle.
5. **Deep dive** → Import history → drop the Spotify zip → Insights: lifetime totals, listening over
   time, heatmap, top lists by time or plays, records, habits, devices, countries, discovery, least
   played, forgotten favourites, year by year.
6. **Library** → Library → filter/sort playlists → playlist → search inside, sort by any column, stats
   panel, play from any track, shuffle the whole playlist.
7. **Listening** → player bar or Now playing: play/pause, previous/next, shuffle, repeat
   (off/all/one), seek, volume, device switching, queue, 30-second previews, tray controls.
8. **Make it yours** → Settings: theme, accent, transparency + slider, blur, album-art glow, window
   material (Mica/Acrylic), animations, performance mode, default range, preview volume, tray.

## 6. Analytics catalogue

From Spotify's top lists (no import needed): top tracks/artists per range, rank movement, albums ranked
from top tracks, genre breakdown, release decades, average release year, track length, explicit share,
artist variety, rising/loyal/fading tracks and artists, most/least globally popular (when Spotify still
provides popularity), recent-plays listening time and clock.

From listening history (import + auto-logged plays): total time (minutes/hours/days), plays (30 s+),
unique tracks/artists/albums, active days, average per active day, longest and current streak, skip
rate, shuffle and offline share, listening over time (auto day/week/month/year buckets), weekday × hour
heatmap with day/hour totals, a day-by-day listening calendar, top tracks/artists/albums by time or
plays, rankings sortable by streams, minutes, first or last listen and name, per-song/artist/album
detail (rank, first/last listen, days played, skip rate, streams over time, top songs and albums), records (biggest day, longest session, obsession),
sessions, devices, countries, discovery (new artists/tracks per month), played-once tracks, one-play
artists, forgotten favourites, most skipped tracks, per-artist history (first listen, rank, monthly
chart), year by year, podcasts and audiobooks per show, CSV export.

## 7. Performance budget (measured)

| Metric | Result |
| --- | --- |
| Initial JS (gzip) | ~178 KB: React 68, router 31, motion 33, query 20, app 26. Each page loads on demand (1–6 KB). |
| JS heap after visiting every page | 43–54 MB (Playwright, Chromium). |
| History storage | ≤ 19 bytes per play in memory (checked in tests). |
| Full Insights refresh, 300k plays (extreme heavy listener) | ~290 ms, computed in a deferred render so controls stay instant; a 30-day range takes ~4 ms. |
| Recently-played sync into a 300k-play history | ~56 ms (merge-insert, no rebuild). |
| 10,000-track playlist | loads progressively, ~20 rows in the DOM, 21 MB JS heap. |
| Network while idle | One small player poll every 5 s while visible, 30 s when hidden; recently-played sync every 15 min. |
| GPU | Blur and glow only when transparency is on; performance mode removes them; reduced motion stops animation. |
| Desktop binary | 5.3 MB release executable (LTO, size-optimised, stripped); 2.5 MB Linux package. |
| Desktop shell memory | ~48 MB private for the Rust process. |
| Idle CPU | 0.0 % across all app processes after the UI settles. |

The desktop numbers were measured on Linux (WebKitGTK) in a container without a GPU, where the web
content process also holds software-rendering buffers (~240–385 MB private depending on the page). On
Windows 11, WebView2 renders on the GPU instead, so check Task Manager for your own figures; on a
Ryzen 5 7600X / 32 GB / RTX 4070 the load is negligible either way.

## 8. Accessibility

WCAG 2.1 AA is checked automatically with axe on every page at three screen sizes. Built in: skip
link, landmarks, focus moved to each page's heading on navigation with a screen-reader announcement,
visible focus rings, accessible menus/dialogs/switches/radio groups, keyboard shortcuts (`?` lists
them), every chart has a data-table twin and keyboard exploration, label-in-name compliance, reduced
motion (system or manual), a high-contrast theme, and contrast-checked colour tokens (muted text ≥ 7:1,
subtle ≥ 4.5:1).

## 9. Security & privacy

Reviewed with an independent white-box penetration test; no critical or high issues. Measures:

- **Sign-in:** PKCE (S256) only, no client secret. `state` (32 random characters) must match before
  anything in a callback is trusted. Error codes map to fixed messages, so attacker-supplied text is
  never shown. Pending sign-ins expire after 10 minutes, and authorisation codes are single-use.
- **Sessions:** every sign-in/out bumps a session epoch, so late token refreshes, playback polls,
  syncs and imports from a previous session are discarded instead of applied.
- **Desktop listener:** binds `127.0.0.1` only and accepts only `GET /callback` with the matching
  `state` and a loopback `Host` header (blocks DNS rebinding). Anything else gets an error and the
  listener keeps waiting. It is single-use and times out after five minutes.
- **Desktop permissions:** least-privilege Tauri capabilities (only the window, webview zoom, event
  and https/spotify: link-opening calls the UI uses) and a strict CSP limited to Spotify hosts, with no remote scripts.
- **Web build:** a build-time CSP with a hash for the one inline script; `object-src`/`base-uri`/
  `form-action` locked down.
- **Untrusted data:** API and import data render as text only (no HTML sinks). External links must be
  `https:` or `spotify:`. CSV exports neutralise spreadsheet formulas. Imports cap file and total
  sizes (zip-bomb safe), de-duplicate zip entries, type-check every field, validate URIs and country
  codes, clip strings, reject impossible timestamps, and isolate a bad file from the rest.
- **Storage:** tokens and history stay on this device. Saved settings and datasets are validated on
  load, so corrupt or tampered storage can't crash the app. "Sign out and erase data" removes local
  history.
- **Lyrics:** LRCLIB gets only the song's title, artist, album and length (no account details, no
  cookies, no Authorization header), and lyrics can be switched off. Responses are size-capped,
  type-checked and rendered as text. The lyrics parsers are linear-time (no backtracking regular
  expressions on community data), with limits on size, lines and words per line.
- **Supply chain:** CI actions pinned to commit SHAs, no persisted git credentials, read-only
  permissions by default, `npm audit` clean, SHA-256 checksums published with releases. No
  telemetry and no backend.

## 10. Testing strategy

- **Unit (Vitest):** PKCE (RFC 7636 vector), token exchange/refresh (single-flight, revoked refresh →
  sign-out), API client (401 refresh, 429 Retry-After, error mapping, paging), 2026 normaliser shapes,
  export parsing (both formats, zips, de-duplication), recently-played merge, analytics maths, top-list
  insights, formatting, transparency maths.
- **Component:** landing, demo dashboard, theme application.
- **End-to-end, demo mode (Playwright, desktop/tablet/phone + 320 px and 4K):** every route renders
  with no errors, no horizontal scroll, axe clean; player controls; device switching; previews;
  virtualised playlist, search and stats; playlist filtering; history import; settings persistence;
  keyboard shortcuts; skip link; memory budget.
- **End-to-end, signed in (fake Spotify network):** real auth/client/normaliser code against a scripted
  fake API: brand-new empty account, 500s with retry, 429 rate limiting, offline, expired and revoked
  tokens, no Premium, no active device, inaccessible playlists, unknown ids, legacy endpoints, hostile
  names/links (no XSS, no layout breakage), PKCE callback and code replay, corrupt storage, a page that
  fails to download, a 10,000-track playlist, rapid control clicks and rapid navigation.
- **Lyrics:** unit tests for LRC (all timestamp forms, offsets, enhanced word tags), the Lyricsfile
  reader (including tampered and crafted input), word timing, the LRCLIB lookup order, errors and
  timeouts, the cache, and the sync clock. End-to-end against a fake LRCLIB and a real-time fake
  player: exact word highlighting, sync within 250 ms of the true position while playing, seeking by
  line, scroll-away and back, every state (plain, instrumental, missing, error with retry, busy,
  off, nothing playing), hostile lyrics, privacy of the request, and caching.
- **Streams and the history database:** time-zone-safe range maths (tested in five zones), chart
  buckets, totals and paging; the diff between saves; decoding the database's binary format;
  chunked first saves and recovery after a failed save; moving old history into the database;
  refusing writes when storage can't be read. Rust tests for the schema, incremental writes,
  validation, a 200k-play history and the commands through Tauri's IPC (including rejecting other
  origins). End-to-end: every range at three screen sizes, custom dates, CSV export, plays saved
  on start-up surviving a reload without duplicates.
- **Full screen and album colours:** palette extraction and contrast of toned colours; end-to-end:
  opening and closing (Esc, F), view switching (L, C), focus kept inside, axe checks, idle
  controls, reduced motion, nothing playing, palette following a track change, the backdrop's
  three settings, transparent mode at the chosen level, and High contrast.
- **Concurrency regressions:** startup load + sync, sign-out during sync, delete during sync,
  overlapping writes, repeat plays, exported-vs-synced de-duplication, stale token refreshes and stale
  playback polls.
- **Rust:** `cargo fmt`, `clippy -D warnings`, unit tests for callback parsing, release builds for
  Windows, macOS and Linux in CI. The built desktop app was also driven on a virtual display,
  including attacks on the sign-in listener (wrong state, POST, rebinding Host header, other paths).

## 11. Roadmap

| Phase | Items |
| --- | --- |
| **1.0 (this release)** | Everything above. |
| 1.1 | Auto-updates (`tauri-plugin-updater` with signed releases), tokens in Windows Credential Manager (`keyring`), code-signed installer (removes the SmartScreen prompt). |
| 1.2 | Like/unlike via `/me/library`, add to playlist, global media hotkeys, compact always-on-top mini player window, start with Windows (optional). |
| 1.3 | Shareable "year in review" cards (export PNG), compare two periods side by side, playlist tools (find duplicates, sort and save). |
| Later | Apply for Spotify Extended Quota (removes the 5-user limit; needs an organisation), localisation. |
