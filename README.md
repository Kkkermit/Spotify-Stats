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
- **Full screen:** a full-screen player with the album cover, the lyrics, or both side by side, over flowing, glossy waves in the colours of the song that's playing (<kbd>F</kbd>, then <kbd>C</kbd> / <kbd>L</kbd> / <kbd>B</kbd> to switch; it opens on the one you used last). The whole window can go full screen too (<kbd>F11</kbd> in the desktop app), with the same album colours behind the app; choose "Always" in Settings to keep them on.
- **Make it yours:** five themes (Midnight, OLED, Forest, Light, High contrast), nine accent colours or any colour you pick (hue, hex or RGB; text in it is adjusted to stay readable on every theme), interface size from 75 % to 150 % (<kbd>Ctrl</kbd> <kbd>+</kbd> / <kbd>−</kbd> / <kbd>0</kbd>), playlists that remember your sort, and a see-through window with a 0–90 % slider: the apps behind it show through (Clear), frosted (Acrylic, which stays frosted when you switch to another app) or a wallpaper tint (Mica). In see-through mode the album colours become a soft, slowly drifting tint at your chosen transparency.
- **Accessible and light:** WCAG 2.2 AA checked in CI, full keyboard support, reduced-motion support, and about 50 MB of JS heap.
- **Developer log:** right-click anywhere → **Developer log** (or <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>L</kbd>) for errors, console output, every API call (endpoint, status, timing, data), desktop calls, events and system info, with filtering and export. Tokens are masked. **Developer tools** opens the real WebView inspector in the desktop app (<kbd>F12</kbd>).
- **Private:** no servers and no tracking. Your data stays on your computer. (Lyrics are looked up on LRCLIB by song title, artist, album and length; turn them off in Settings.)

<p align="center">
  <img src="docs/screenshots/insights.webp" alt="Insights: lifetime listening time, plays, streaks, skip rate and listening-over-time chart" width="440" />
  <img src="docs/screenshots/playlist.webp" alt="Playlist page with search, sort and track list" width="440" />
</p>

## Install (Windows 11)

1. Open the **Actions** tab → **Desktop app** workflow → latest run → download `statsify-Windows`.
   (Tagged releases also appear under **Releases**.)
2. Run `Statsify_<version>_x64-setup.exe`. It installs per-user (no admin needed) and offers a
   desktop shortcut. The installer isn't code-signed yet, so Windows SmartScreen may show
   *More info → Run anyway*.
3. Launch **Statsify** and follow the one-time setup below, or click **Explore the demo**.

**macOS and Linux:** the same workflow builds `statsify-macOS` (`.dmg`) and `statsify-Linux`
(`.deb` and `.AppImage`). They aren't signed or notarised yet, so macOS asks you to confirm the
first launch (right-click the app → **Open**).

**Upgrading from "Spotify Stats"** (the app's old name): install Statsify, then remove *Spotify
Stats* in Windows Settings → Apps. Your history, settings and sign-in carry over, because both use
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

To get lifetime stats, request your data at
[spotify.com/account/privacy](https://www.spotify.com/account/privacy/) (choose *Extended streaming
history*), then drop the zip onto the app's **Import history** page.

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
also let Spotify open with Windows: Spotify → Settings → *Open Spotify automatically after you log
into the computer* → **Minimized**. More in the [user guide](docs/GUIDE.md).

## Build from source

Prerequisites on Windows 11:

- [Node.js 22 LTS](https://nodejs.org/)
- [Rust](https://rustup.rs/) (default MSVC toolchain)
- [Visual Studio Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/) with **Desktop development with C++**
- WebView2 (already part of Windows 11)

```powershell
git clone https://github.com/kkkermit/spotify-stats.git
cd spotify-stats
npm ci

npm run desktop:dev     # run the desktop app with hot reload
npm run desktop:build   # build the installer
```

The build produces:

- `src-tauri\target\release\spotify-stats.exe` (portable app)
- `src-tauri\target\release\bundle\nsis\Statsify_1.0.0_x64-setup.exe` (installer)
- `src-tauri\target\release\bundle\msi\Statsify_1.0.0_x64_en-US.msi`

macOS and Linux work the same way; see the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/)
and [CONTRIBUTING.md](CONTRIBUTING.md#set-up) for the packages to install.

### Browser mode (development)

```bash
npm run dev    # http://127.0.0.1:5173 (use 127.0.0.1; Spotify rejects "localhost")
```

Optionally copy `.env.example` to `.env.local` and set `VITE_SPOTIFY_CLIENT_ID` to skip the setup screen.

### Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Web dev server |
| `npm run desktop:dev` / `desktop:build` | Desktop app dev / installers |
| `npm run typecheck` · `lint` · `test` | TypeScript, ESLint, Vitest |
| `npm run e2e` | Playwright end-to-end + axe accessibility (demo mode, 3 screen sizes) |
| `npm run check` | Everything except E2E |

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

## Contributing

Contributions are welcome! See [CONTRIBUTING.md](CONTRIBUTING.md) for setting up, running the
tests and opening a pull request, and please follow the [Code of Conduct](CODE_OF_CONDUCT.md).
Found a security problem? Report it privately as described in [SECURITY.md](SECURITY.md).

## Roadmap

Ideas for after 1.0, roughly in order:

- Auto-updates from signed releases, tokens in the OS keychain, code-signed installers (no more
  SmartScreen prompt).
- Like and unlike songs, add to playlist, global media keys, a compact always-on-top mini player,
  start with Windows.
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
