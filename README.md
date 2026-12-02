<p align="center">
  <img src="public/logo.svg" alt="" width="112" height="112" />
</p>

<h1 align="center">Statsify</h1>

<p align="center">
  Your Spotify, by the numbers. A fast, private desktop app for Windows, macOS and Linux that
  shows every stat Spotify shares, turns your full listening history into insights, and controls
  playback.
</p>

<p align="center">
  <a href="https://github.com/Kkkermit/Spotify-Stats/actions/workflows/ci.yml"><img src="https://github.com/Kkkermit/Spotify-Stats/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI" /></a>
  <a href="https://github.com/Kkkermit/Spotify-Stats/actions/workflows/desktop.yml"><img src="https://github.com/Kkkermit/Spotify-Stats/actions/workflows/desktop.yml/badge.svg?branch=main" alt="Desktop app build" /></a>
  <a href="https://github.com/Kkkermit/Spotify-Stats/actions/workflows/codeql.yml"><img src="https://github.com/Kkkermit/Spotify-Stats/actions/workflows/codeql.yml/badge.svg?branch=main" alt="CodeQL" /></a>
  <a href="https://github.com/Kkkermit/Spotify-Stats/releases/latest"><img src="https://img.shields.io/github/v/release/Kkkermit/Spotify-Stats?include_prereleases&sort=semver" alt="Latest release" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/Kkkermit/Spotify-Stats" alt="Licence: Apache-2.0" /></a>
  <br />
  <img src="https://img.shields.io/badge/platforms-Windows%20%7C%20macOS%20%7C%20Linux%20%7C%20web-blue" alt="Platforms: Windows, macOS, Linux and web" />
  <a href="https://v2.tauri.app"><img src="https://img.shields.io/badge/Tauri-2-24C8D8?logo=tauri&logoColor=white" alt="Built with Tauri 2" /></a>
  <a href="https://react.dev"><img src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black" alt="React 19" /></a>
  <img src="https://img.shields.io/badge/accessibility-WCAG%202.2%20AA-success" alt="Accessibility: WCAG 2.2 AA" />
  <a href="https://buymeacoffee.com/Kkermit"><img src="https://img.shields.io/badge/Buy%20me%20a%20coffee-Kkermit-FFDD00?logo=buymeacoffee&logoColor=black" alt="Buy me a coffee" /></a>
</p>

<p align="center">
  <img src="docs/screenshots/overview.webp" alt="Overview: now playing, 30-day listening time, plays, top artist, streak, top tracks and recent plays" width="900" />
</p>

## Features

- **Stats:** top tracks, artists, albums and genres for the last 4 weeks, 6 months and year, with rank changes, release decades, explicit share and artist variety, plus **All time**: everything since your first listen (streams, time, songs, artists, albums, days, streaks, genres), built from your listening history.
- **Streams over any period:** how many streams, minutes, songs and artists in the last 24 hours, week, month, 6 months, year or any custom dates, with a chart, every play listed and CSV export. Rank your songs, artists or albums by most or fewest streams or minutes, first or last listened, or name, and filter by name.
- **Details for everything you've played:** select any song, artist or album for its streams, time listened, rank, first and last listen, days played, skip rate, streams over time, top songs and albums, and recent plays, with its cover or artist photo.
- **Your own history database:** every play is saved on your PC in a documented SQLite file ([docs/DATABASE.md](docs/DATABASE.md)): your imported Spotify history plus new plays recorded while the app is open or in the tray.
- **Minutes listened, for real:** import your Spotify data export for lifetime listening time, streaks, a weekday × hour heatmap and a day-by-day listening calendar, records, skips, devices, countries, discovery, least-played and forgotten favourites, year-by-year totals, and podcasts and audiobooks per show. New plays are logged automatically while the app runs.
- **Library:** every playlist, liked song, saved album and followed artist. Search, filter and sort; search inside a playlist; per-playlist stats; smooth even with 10,000-track playlists. Put playlists in your own folders and pin up to four playlists or folders to the sidebar (reorder by dragging, from their ⋯ menu or with Alt + arrows).
- **Player:** play, pause, skip, shuffle, repeat, seek, volume, queue and device switching (Spotify Connect), whole-playlist playback, 30-second previews, tray controls and keyboard shortcuts. Songs pick up where they stopped (after a skip or closing Spotify), with a Start over button. Spotify's window never needs to be open: press Play and the desktop app starts Spotify hidden in the tray.
- **Lyrics:** time-synced lyrics that light up word by word as they are sung, with a blurred-artwork view, auto-scroll, click-a-line-to-jump (on the Lyrics page and the Now Playing card) and a timing nudge that's remembered per song. Real word timing is used when the song has it; otherwise words are spread across each line. Press <kbd>L</kbd> or the microphone button.
- **Instant playlists:** play your top songs of any period ("top of March"), your forgotten favourites or your most skipped right away, or save them to Spotify as a private playlist.
- **Like and add to playlists:** a heart in the player and on Now Playing saves the song to your Liked Songs, and any song's ⋯ menu can like it or add it to one of your playlists (or a new private one).
- **Full screen:** a full-screen player with the album cover, the lyrics, or both side by side, over flowing, glossy waves in the colours of the song that's playing (<kbd>F</kbd>, then <kbd>C</kbd> / <kbd>L</kbd> / <kbd>B</kbd> to switch; it opens on the one you used last). The whole window can go full screen too (<kbd>F11</kbd> in the desktop app), with the same album colours behind the app; choose "Always" in Settings to keep them on.
- **Make it yours:** five themes (Midnight, OLED, Forest, Light, High contrast), nine accent colours or any colour you pick (hue, hex or RGB; text in it is adjusted to stay readable on every theme), interface size from 75 % to 150 % (<kbd>Ctrl</kbd> <kbd>+</kbd> / <kbd>−</kbd> / <kbd>0</kbd>), playlists that remember your sort, and a see-through window with a 0–90 % slider: the apps behind it show through (Clear), frosted (Acrylic, which stays frosted when you switch to another app) or a wallpaper tint (Mica). In see-through mode the playing song's colours add a soft, slowly drifting tint (neutral glass when nothing is playing).
- **Covers that follow your mouse:** covers lean toward the pointer in 3D with a soft sheen (Now Playing, full screen, album, playlist and artist pages, and gently in the grids); still with reduced motion or in performance mode.
- **Accessible and light:** WCAG 2.2 AA checked in CI, full keyboard support, reduced-motion support, and about 50 MB of JS heap.
- **Developer log:** right-click anywhere → **Developer log** (or <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>L</kbd>) for errors, console output, every API call (endpoint, status, timing, data), desktop calls, events and system info, with filtering and export. Tokens are masked. **Developer tools** opens the real WebView inspector in the desktop app (<kbd>F12</kbd>).
- **Private:** no servers and no tracking. Your data stays on your computer. (Lyrics are looked up on LRCLIB by song title, artist, album and length; turn them off in Settings.)

<p align="center">
  <img src="docs/screenshots/insights.webp" alt="Insights: lifetime listening time, plays, streaks, skip rate and listening-over-time chart" width="440" />
  <img src="docs/screenshots/playlist.webp" alt="Playlist page with search, sort and track list" width="440" />
</p>

## Install

Download the file for your system from the [latest release](https://github.com/Kkkermit/Spotify-Stats/releases/latest), then follow the
[one-time Spotify setup](#one-time-spotify-setup-about-2-minutes) below, or click **Explore the
demo** to look around with fictional data first.

| System                              | File                                                                                                               |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| **Windows** 10 and 11               | `Statsify_<version>_x64-setup.exe`: installs for you only, no admin needed (or the `.msi`, or the portable `.exe`) |
| **macOS** (Apple silicon and Intel) | `Statsify_<version>_universal.dmg`                                                                                 |
| **Linux**                           | `Statsify_<version>_amd64.deb` (Debian, Ubuntu, Mint...) or `Statsify_<version>_amd64.AppImage` (any distribution) |

`SHA256SUMS.txt` in the release lists every file's checksum (`sha256sum -c SHA256SUMS.txt`). The
installers aren't code-signed yet, so each system asks once:

- **Windows:** SmartScreen says "Windows protected your PC": choose **More info → Run anyway**.
- **macOS:** open the `.dmg`, drag Statsify to Applications, then right-click it → **Open** → **Open**.
  If macOS says the app "is damaged" or offers no Open button, go to **System Settings → Privacy &
  Security** and choose **Open Anyway**, or run `xattr -dr com.apple.quarantine /Applications/Statsify.app`.
- **Linux:** `sudo apt install ./Statsify_<version>_amd64.deb`, or make the AppImage executable
  (`chmod +x Statsify_*.AppImage`) and run it. The tray icon needs an AppIndicator-capable desktop
  (on GNOME, the _AppIndicator and KStatusNotifierItem Support_ extension).

Builds of the latest changes on `main` are under [Actions → Desktop app](https://github.com/Kkkermit/Spotify-Stats/actions/workflows/desktop.yml)
(open a run, then download `statsify-Windows`, `statsify-macOS` or `statsify-Linux`).

**Upgrading from "Spotify Stats"** (the app's old name): install Statsify, then remove _Spotify
Stats_ in Windows Settings → Apps. Your history, settings and sign-in carry over, because both use
the same data folder, so **leave "Delete the application data" unticked** when uninstalling the
old one.

## One-time Spotify setup (about 2 minutes)

Spotify requires each app to have its own Client ID, and because this app has no server you create a
free one. The app walks you through it:

1. Go to the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard) → **Create app**.
2. Add the Redirect URI shown in the app's setup screen:
   - Desktop app: `http://127.0.0.1:43821/callback`
   - Browser dev mode: `http://127.0.0.1:5173/callback`
   - Hosted web build: `https://<your-domain>/callback`

   Spotify only accepts `https://` or loopback-IP addresses, so use `127.0.0.1`, not `localhost`.
   Tick **Web API** and **Web Playback SDK**.

3. Under **User Management**, add the Spotify account(s) that will use it (Development Mode allows up
   to 5; the app owner needs Premium).
4. Paste the **Client ID** into the app. It's a public identifier; there is **no client secret**
   (the app uses the PKCE flow).

**Wrong Client ID?** Spotify answers a Client ID it doesn't know with *INVALID_CLIENT: Invalid
client* on its own page (and a Redirect URI your app doesn't list with *Invalid redirect URI*). The
welcome page shows the ID in use (first and last four characters) with **Change**, which opens the
setup screen with it filled in to correct or clear. While the desktop app waits for the browser,
**Wrong Client ID?** stops waiting and goes there too, and a failed sign-in offers **Check your
Client ID**. Once signed in, it's under **Settings → Account**.

To get lifetime stats, request your data at
[spotify.com/account/privacy](https://www.spotify.com/account/privacy/) (choose _Extended streaming
history_), then drop the zip onto the app's **Import history** page.

## Playing music (Spotify starts hidden)

Statsify is a remote control: the music itself plays in the Spotify app, the only official way to
play Spotify's protected audio on a PC. You never need to open Spotify's window, though:

- **Press Play** (player bar, Space, the tray icon or any song). If nothing is playing on this PC,
  Statsify **starts Spotify hidden in the tray**, waits for it to come online (usually 3–10 seconds)
  and plays there. The player bar says "Starting Spotify in the background…" meanwhile.
- **Devices button → Start Spotify in the background** does the same without playing.
- Already playing on your phone or a speaker? Statsify keeps controlling that; it only starts Spotify
  when there's nothing to play on.

It needs the Spotify desktop app installed (from [spotify.com/download](https://www.spotify.com/download/)
or the Microsoft Store) and signed in once, plus Spotify Premium for playback control. Turn it off in
**Settings → Stats & playback → Start Spotify in the background**. For the smoothest start, you can
also let Spotify open with Windows: Spotify → Settings → _Open Spotify automatically after you log
into the computer_ → **Minimized**. More in the [user guide](docs/GUIDE.md).

## Build from source

You need [Node.js](https://nodejs.org/) 22.12 or newer, and for the desktop app
[Rust](https://rustup.rs/) plus the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/)
for your system ([docs/DEVELOPMENT.md](docs/DEVELOPMENT.md#prerequisites) lists them).

```bash
git clone https://github.com/Kkkermit/Spotify-Stats.git
cd Spotify-Stats
npm ci

npm run dev             # the web app on http://127.0.0.1:5173 (use 127.0.0.1: Spotify rejects "localhost")
npm run desktop:dev     # the desktop app, with hot reload
npm run desktop:build   # installers for this system, in src-tauri/target/release/bundle/
```

Optionally copy `.env.example` to `.env.local` and set `VITE_SPOTIFY_CLIENT_ID` to skip the setup
screen. Everything else (tests, debugging, the desktop shell, the project layout) is in
[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

### Scripts

| Command                                 | What it does                                                          |
| --------------------------------------- | --------------------------------------------------------------------- |
| `npm run dev`                           | Web dev server                                                        |
| `npm run desktop:dev` / `desktop:build` | Desktop app with hot reload / installers                              |
| `npm run typecheck` · `lint` · `test`   | TypeScript, ESLint, Vitest                                            |
| `npm run e2e`                           | Playwright end-to-end + axe accessibility (demo mode, 3 screen sizes) |
| `npm run check`                         | Everything except E2E                                                 |
| `npm run version:set -- 1.2.0`          | Set the version everywhere before a release                           |

## Project structure

```
app/            the React app: pages, components, Spotify client, history, analytics, player,
                lyrics, visuals, settings (React 19, TypeScript, Vite, Tailwind)
src-tauri/      the desktop shell in Rust (Tauri 2): tray, sign-in listener, history database,
                starting Spotify hidden
e2e/            Playwright end-to-end tests with a fake Spotify API and a fake desktop bridge
docs/           user guide, history database format
```

[AGENTS.md](AGENTS.md) maps every folder and explains the architecture, conventions and checks.

## Documentation

| Document                              | For                                                                                                                                             |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| [User guide](docs/GUIDE.md)           | Playing music, liking songs and adding them to playlists, All time, full screen, themes, pins and folders, instant playlists, the developer log |
| [Development](docs/DEVELOPMENT.md)    | Setting up on Windows, macOS or Linux, running, testing and debugging                                                                           |
| [Contributing](CONTRIBUTING.md)       | Branches, commits, pull requests and code style                                                                                                 |
| [Architecture (AGENTS.md)](AGENTS.md) | How the app works, every folder, conventions; for people and AI agents                                                                          |
| [History database](docs/DATABASE.md)  | The SQLite file's schema, for your own queries                                                                                                  |
| [Releasing](docs/RELEASING.md)        | Versioning, tagging and the release pipeline                                                                                                    |
| [Security policy](SECURITY.md)        | Reporting a vulnerability privately                                                                                                             |

## Contributing

Contributions are welcome! See [CONTRIBUTING.md](CONTRIBUTING.md) for setting up, running the
tests and opening a pull request, and please follow the [Code of Conduct](CODE_OF_CONDUCT.md).
Found a security problem? Report it privately as described in [SECURITY.md](SECURITY.md).

## Support

- **Questions and bugs:** open an [issue](https://github.com/Kkkermit/Spotify-Stats/issues/new/choose); the bug form asks for the
  details that help (and the developer log can export them, with tokens masked).
- **Like Statsify?** Star the repository, tell a friend, or
  [buy me a coffee](https://buymeacoffee.com/Kkermit).

## Roadmap

Ideas for after 1.0, roughly in order:

- Auto-updates from signed releases, tokens in the OS keychain, code-signed installers (no more
  SmartScreen prompt).
- Global media keys, a compact always-on-top mini player, start with Windows.
- Shareable "year in review" cards, comparing two periods side by side, playlist tools (find
  duplicates, sort and save).
- Translations.

## Good to know

- Spotify's February 2026 rules removed popularity scores, follower counts and some endpoints for
  Development Mode apps. The app degrades gracefully and explains anything unavailable.
- Playback control needs Spotify Premium (a Spotify rule for every third-party app). Without it you
  still get all stats, previews and "open in Spotify".
- The desktop app can't play Spotify audio by itself: Spotify's protected audio needs the Spotify app
  (started hidden, see above) or a browser with Widevine, which Windows' app WebView lacks. The
  browser version of Statsify can also play in the tab with **Devices → Play in this browser**.
- Lyrics come from [LRCLIB](https://lrclib.net), a free, community-built lyrics database (Spotify's
  API has no lyrics). Popular songs are well covered; for less-known ones you may see plain lyrics or
  none. Lyrics follow the position Spotify reports, polled every few seconds and smoothed in between;
  if they run slightly early or late on your setup, nudge them with the timing control.

## License & disclaimer

Apache-2.0. Statsify is an independent project and is **not affiliated with, endorsed by or
sponsored by Spotify AB**. Spotify is a trademark of Spotify AB. Demo-mode artists, tracks and artwork
are fictional and generated.
