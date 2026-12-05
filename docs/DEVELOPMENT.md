# Developing Statsify

How to set up a computer to work on Statsify, run it, test it and debug it. For how the code is
organised and the rules it follows, read [AGENTS.md](../AGENTS.md); for branches, commits and pull
requests, [CONTRIBUTING.md](../CONTRIBUTING.md).

## Prerequisites

**For the web app** (most of the work: every page, the player, lyrics, stats):

- [Git](https://git-scm.com/)
- [Node.js](https://nodejs.org/) **26 or newer** (the current long-term-support release), with
  npm. `.nvmrc` names the version, so `nvm use` or `fnm use` picks it.

**For the desktop app**, also:

- [Rust](https://rustup.rs/) stable, **1.92 or newer** (`rustup update stable`).
- Your system's [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) (that page is
  the source of truth if anything below has changed):

| System               | Install                                                                                                                                                                                                                     |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Windows 10 / 11      | [Microsoft C++ Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/) with **Desktop development with C++**. WebView2 is part of Windows 11; on Windows 10 install the Evergreen runtime if it's missing. |
| macOS                | Xcode Command Line Tools: `xcode-select --install`                                                                                                                                                                          |
| Debian, Ubuntu, Mint | `sudo apt install build-essential curl wget file libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev libxdo-dev libssl-dev`                                                                                     |
| Fedora               | `sudo dnf install webkit2gtk4.1-devel openssl-devel curl wget file libappindicator-gtk3-devel librsvg2-devel libxdo-devel` and `sudo dnf group install "c-development"`                                                     |
| Arch, Manjaro        | `sudo pacman -S --needed webkit2gtk-4.1 base-devel curl wget file openssl appmenu-gtk-module libappindicator-gtk3 librsvg xdotool`                                                                                          |

**For the end-to-end tests**, Playwright's Chromium: `npx playwright install chromium` (on Linux,
`npx playwright install --with-deps chromium` also installs the libraries it needs).

You don't need a Spotify account for most work: demo mode runs the whole app on fictional data,
with no network.

## Get the code

```bash
git clone https://github.com/Kkkermit/Statsify.git
cd Statsify
npm ci
```

`npm ci` installs the exact versions in `package-lock.json`. To add or upgrade a dependency, use
`npm install <package>`: `.npmrc` saves exact versions (no `^`), and the lockfile change goes in
the same commit.

## Commands

| Command                             | What it does                                                               |
| ----------------------------------- | -------------------------------------------------------------------------- |
| `npm run dev`                       | Web dev server on `http://127.0.0.1:5173`                                  |
| `npm run desktop:dev`               | Desktop app with hot reload (starts the web dev server too)                |
| `npm run desktop:build`             | Desktop installers for your system                                         |
| `npm run build` / `npm run preview` | Production web build in `dist/`, and serving it on `http://127.0.0.1:4173` |
| `npm run typecheck`                 | TypeScript (`tsc -b`)                                                      |
| `npm run lint`                      | ESLint                                                                     |
| `npm test` / `npm run test:watch`   | Unit and component tests (Vitest)                                          |
| `npm run test:coverage`             | Unit tests with a coverage report in `coverage/`                           |
| `npm run e2e`                       | End-to-end tests with accessibility checks (Playwright)                    |
| `npm run check`                     | Typecheck, lint, unit tests and build: run it before every push            |
| `npm run version:set -- 1.2.0`      | Set the version in all six places (see [RELEASING.md](RELEASING.md))       |

The Rust checks run with `cargo` inside `src-tauri/` (see [Rust checks](#rust-checks)).

## Run it

### Web app

```bash
npm run dev        # http://127.0.0.1:5173
```

Click **Explore the demo** to use fictional data. Always open `127.0.0.1`, not `localhost`:
Spotify rejects `localhost` as a redirect address, and sign-in state is kept per address.

### With your own Spotify account

1. In the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard), **Create app**.
   Tick **Web API** and **Web Playback SDK**, and add the redirect URIs you'll use:
   - `http://127.0.0.1:5173/callback` for `npm run dev`
   - `http://127.0.0.1:4173/callback` for `npm run preview`
   - `http://127.0.0.1:43821/callback` for the desktop app
2. Under **User Management**, add your Spotify account (Development Mode allows five; the app's
   owner needs Premium).
3. Paste the **Client ID** into the app's setup screen, or skip that screen every time:

   ```bash
   cp .env.example .env.local   # then fill in VITE_SPOTIFY_CLIENT_ID
   ```

The Client ID is public by design and there is no client secret (sign-in uses PKCE), but keep your
own ID in `.env.local` (git-ignored) rather than in code.

### Desktop app

```bash
npm run desktop:dev      # starts the web dev server and the desktop window, with hot reload
```

The first run compiles the Rust side and its dependencies, which takes a few minutes; later runs
take seconds. Changes to `app/` reload the window; changes to `src-tauri/` rebuild and restart it.

```bash
npm run desktop:build    # installers for this system
```

| System  | Output in `src-tauri/target/release/`                                         |
| ------- | ----------------------------------------------------------------------------- |
| Windows | `spotify-stats.exe` (portable), `bundle/nsis/*-setup.exe`, `bundle/msi/*.msi` |
| macOS   | `bundle/dmg/*.dmg`, `bundle/macos/Statsify.app`                               |
| Linux   | `bundle/deb/*.deb`, `bundle/appimage/*.AppImage`                              |

The release pipeline builds one macOS app for both Apple silicon and Intel; to do that yourself:
`rustup target add aarch64-apple-darwin x86_64-apple-darwin`, then
`npm run desktop:build -- --target universal-apple-darwin` (output in
`src-tauri/target/universal-apple-darwin/release/`).

**App icons** live in `src-tauri/icons/`. Windows and Linux use the round logo with transparent
corners. macOS has its own icon, `icon.icns`, made from `macos.svg`: a full square with no
transparent edges, which macOS 26 rounds into its app-icon shape. An icon with transparent edges
would be shrunk onto a grey tile instead. To change it, edit the SVG, run
`npx tauri icon src-tauri/icons/macos.svg -o <a temporary folder>`, and copy only `icon.icns`
from that folder over `src-tauri/icons/icon.icns`. The command makes a whole set; the other files
would replace the round logo.

**The window on macOS** keeps the system's frame, where Windows and Linux draw their own title bar:
`src-tauri/tauri.macos.conf.json`, which Tauri merges over `tauri.conf.json` on a Mac, turns the
decorations on with the traffic lights over the app's title bar. The merge replaces the `windows`
list whole, so the Mac file repeats the main window: change a window setting in both files
(`scripts/tauri-config.test.ts` checks they match apart from the Mac keys). How it looks (rounded
corners with a see-through window, the shadow, where the traffic lights sit) can only be checked
on a Mac, with `npm run desktop:dev`.

### Production web build

```bash
npm run build      # type-checks, then builds into dist/
npm run preview    # serves dist/ on http://127.0.0.1:4173
```

`dist/` is a static site (each release also has it as `Statsify_<version>_web.zip`). To host it:

- Serve it over HTTPS at the root of a domain or subdomain: its files are linked from `/`.
- Answer every path that isn't a file (such as `/callback` or `/top`) with `index.html`, as
  single-page apps need.
- Add `https://<your-domain>/callback` as a redirect URI in your Spotify app.
- If your host can send headers, add `Content-Security-Policy: frame-ancestors 'none'` (the
  page's own policy can't, so the app refuses to start inside a frame instead).

Set `VITE_SPOTIFY_CLIENT_ID` at build time to fill in the Client ID for everyone using it (at most
five accounts, see the [README](../README.md#why-do-i-need-my-own-client-id)); leave it unset and
each person enters their own.

### The website

`site/` is the project's website at https://kkkermit.github.io/Statsify/: downloads, the
changelog, the set-up guide, troubleshooting and the FAQ. It's a separate static page built with
its own Vite config, and the **Website** workflow publishes it to GitHub Pages.

```bash
npm run site:dev        # http://127.0.0.1:5174
npm run site:build      # builds into site/dist/
npm run site:preview    # serves site/dist/ on http://127.0.0.1:4174
npm run site:test       # its Playwright tests (they build it first)
```

The downloads and changelog come from the repository's version tags and the pull requests merged
between them, read with git while the site builds. A clone without tags shows links to GitHub
Releases instead: `git fetch --tags` fills them in.

### Ports and settings

The ports are fixed (`strictPort`), because Spotify needs the exact redirect address. If one is
taken, stop whatever uses it rather than picking another port.

| Port  | Used by                                    |
| ----- | ------------------------------------------ |
| 5173  | `npm run dev` (and `npm run desktop:dev`)  |
| 4173  | `npm run preview` and the end-to-end tests |
| 5174  | `npm run site:dev` (the website)           |
| 4174  | `npm run site:preview` and its tests       |
| 43821 | The desktop app's sign-in listener         |

| Variable                    | What it does                                                                     |
| --------------------------- | -------------------------------------------------------------------------------- |
| `VITE_SPOTIFY_CLIENT_ID`    | Fills in the Client ID (in `.env.local`, or in CI as a repository variable)      |
| `VITE_SPOTIFY_REDIRECT_URI` | Only when Spotify must send people back somewhere other than `<origin>/callback` |
| `E2E_PORT`                  | Runs the end-to-end tests on another port, so two runs can share a machine       |

## Test it

Run `npm run check` (types, lint, unit tests, build) before every push, and `npm run e2e` when the
change can affect what you see. CI runs both, plus the Rust checks.

### Unit and component tests (Vitest)

```bash
npm test                         # everything, once
npm run test:watch               # re-run on save
npx vitest run app/analytics     # one folder (or one file)
npx vitest run -t "streak"       # tests whose name matches
npm run test:coverage            # with a coverage report in coverage/
```

Tests sit next to the code (`*.test.ts`, `*.test.tsx`) and run in jsdom with a fake IndexedDB
(`scripts/setupTests.ts`).

### End-to-end tests (Playwright)

```bash
npm run e2e                                            # build, serve on :4173, run every project
npx playwright test e2e/lyrics.spec.ts                 # one spec
npx playwright test -g "pins" --project=desktop        # tests matching a title, one screen size
npx playwright test --ui                               # pick and watch tests interactively
npx playwright test e2e/a11y.spec.ts --headed --debug  # step through in a visible browser
E2E_PORT=4801 npm run e2e                              # on another port
```

There are three projects: `desktop` (1366 × 768), `tablet` (820 × 1180, touch) and `phone`
(Pixel 7). `app.spec.ts` runs on all three; the other specs run on `desktop` only, unless the
test's title contains `[all sizes]` (`playwright.config.ts` filters them, so `--project=phone`
lists only the tests that run there). To see why a test failed, run it again with `--trace on`
and open the trace with `npx playwright show-trace`.

Desktop-only behaviour runs against `e2e/fake-desktop.ts`, a fake Tauri bridge that answers and
records the app's commands. It plays the Windows app; `fakeDesktop(page, { os: "macos" })` plays
the Mac app instead (a Mac's user agent, which the app goes by when the build doesn't name its
system), as `e2e/macos.spec.ts` does. It checks what the page does with the Mac's window (no
buttons of its own, the drag region, close and full screen), not how macOS draws it.

CI splits the tests between four jobs. To run one job's share, as CI does:

```bash
node e2e/shard.ts 2 4 /tmp/shard.txt                   # the second of four lists
npx playwright test --test-list /tmp/shard.txt
```

Outside CI, Playwright reuses a server already listening on the port. After changing code, stop an
old `npm run preview` (or use `E2E_PORT`) so the tests build and serve the new code.

### Rust checks

The Rust crate embeds the built web app, so `dist/` must exist first: run `npm run build`, or make a
placeholder as CI does.

```bash
mkdir -p dist && echo '<!doctype html><title>ci</title>' > dist/index.html
cd src-tauri
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test
```

`tests/process_kill.rs` starts the test binary again as a writer and kills it mid-save, so it
needs nothing extra; the tests that make a file read-only skip themselves when run as root (root
can write anything). To run one of them for real in a container, run the test binary as another
user.

Some code only compiles for Windows (the window material in `src/window_material.rs`), so the
Linux CI runners don't see it; the Windows build in the desktop workflow does. On Windows, the
checks above cover it. Elsewhere, `rustup target add x86_64-pc-windows-msvc` and
`cargo check --target x86_64-pc-windows-msvc` check it, but only with the Windows SDK available
(the bundled SQLite is compiled in C).

## Debug it

- **Developer log:** right-click anywhere → **Developer log** (or <kbd>Ctrl</kbd> <kbd>Shift</kbd>
  <kbd>L</kbd>). It records errors, console output, every API call with its timing and data,
  desktop commands, navigation and system details, with tokens masked. Export it as JSON to attach
  to an issue.
- **Browser devtools:** in the web app as usual. In the desktop app, <kbd>F12</kbd> (or **Developer
  tools** in the right-click menu) opens the WebView's inspector, in release builds too.
- **Rust output:** `npm run desktop:dev` prints the Rust side's errors and panics in its terminal.
- **The history database:** a plain SQLite file you can open with any SQLite tool while the app is
  closed. [DATABASE.md](DATABASE.md) gives its location on each system and its schema.
- **Start over:** **Settings → Account → Sign out and erase data** removes this account's local
  data. In the browser you can also clear the site's data for `127.0.0.1:5173`.

### Common problems

| Problem                                                        | Fix                                                                                                                                  |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Spotify says `INVALID_CLIENT: Invalid redirect URI`            | Add the exact address from [With your own Spotify account](#with-your-own-spotify-account) to your Spotify app, `127.0.0.1` and all. |
| Sign-in fails on `http://localhost:5173`                       | Open `http://127.0.0.1:5173` instead: Spotify rejects `localhost`, and sign-in state is kept per address.                            |
| "Spotify didn't allow this", or Spotify answers 403            | Add the account under **User Management** in the Spotify dashboard.                                                                  |
| Playback buttons say Premium is required                       | A Spotify rule for every third-party app: playback control needs Premium. Stats, previews and the library work without it.           |
| `Port 5173 is already in use`                                  | Another dev server is running; stop it.                                                                                              |
| Cargo can't find `../dist`                                     | Build the web app first, or make the placeholder (see [Rust checks](#rust-checks)).                                                  |
| Linux build can't find `webkit2gtk-4.1` or `javascriptcoregtk` | Install the Linux packages from [Prerequisites](#prerequisites).                                                                     |
| Playwright says the browser executable doesn't exist           | `npx playwright install chromium`                                                                                                    |
| End-to-end tests see old behaviour                             | An old preview server is still on port 4173; stop it, or run with `E2E_PORT`.                                                        |

## Continuous integration

Every workflow is in `.github/workflows/`. Actions are pinned to commit SHAs; Dependabot updates
them, and npm and Cargo dependencies, every week (`.github/dependabot.yml`).

| Workflow                                    | When                                                                                                  | What it does                                                                                                                        |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| **CI** (`ci.yml`)                           | Pull requests, pushes to `main`, by hand                                                              | Typecheck, lint, unit tests, one build, end-to-end tests with axe in four jobs side by side, `cargo fmt`, `clippy` and `cargo test` |
| **Desktop app** (`desktop.yml`)             | Changes to the app reaching `main`; pull requests that change `src-tauri/`, dependencies or the build | Builds the installers on Windows, Linux and macOS and keeps them as downloadable artifacts for 14 days                              |
| **Release on main** (`release-on-main.yml`) | Pushes to `main`                                                                                      | Releases the version in `package.json` when it has no tag yet, by running **Release** on that commit                                |
| **Release** (`release.yml`)                 | Called by Release on main, version tags (`v1.2.0`); dry runs when the workflow itself changes         | Checks the version, runs CI and the desktop builds, and publishes a GitHub Release ([RELEASING.md](RELEASING.md))                   |
| **Website** (`pages.yml`)                   | Website changes on `main` and in pull requests; after each release                                    | Builds and tests `site/` and, from `main`, publishes it to GitHub Pages                                                             |
| **CodeQL** (`codeql.yml`)                   | Pull requests, pushes to `main`, weekly                                                               | Security scanning of the TypeScript, the Rust and the workflows                                                                     |
| **Label pull requests** (`labeler.yml`)     | Pull requests                                                                                         | Labels each pull request by its files and its title's type, for the release notes                                                   |

Pushes to other branches start nothing: open a pull request (a draft is fine), or start **CI** by
hand from the Actions tab (Run workflow) for a branch without one.

How **CI** is laid out, and why:

- **Build** runs `vite build` once and uploads `dist/` as `statsify-web`. The four **End-to-end
  tests** jobs download it and serve it (`E2E_PREBUILT=1`), instead of each building again.
- **Types, lint & unit tests** runs beside them, so the end-to-end jobs don't wait for it.
- `e2e/shard.ts` deals the tests out between the four jobs in turn, so they take about as long
  as each other (see [End-to-end tests](#end-to-end-tests-playwright)). Each job runs two
  browsers, half of a 4-core runner. A failing job uploads its screenshots as `e2e-failures-<n>`;
  the other jobs still run to the end.
- **What changed** decides what a change needs. Changes to Markdown, `docs/`, the website
  (`site/`, which the **Website** workflow tests) or `.github/` (other than `ci.yml`) skip the
  end-to-end tests; changes outside `src-tauri/` skip the Rust checks.
  Runs by hand and releases run everything.
- The branch rules require **Lint, test & build** and **Desktop shell (Rust)**. **Lint, test &
  build** waits for the build, the checks and every end-to-end job, and passes only if each passed
  or wasn't needed. A skipped job counts as passed, so these skip with a job-level `if`; a workflow
  filtered with `on: paths` would leave a required check waiting for ever.
- A release runs every check (`run: all`); a pull request's release dry run only builds the web
  app to package (`run: build`), since the pull request's own CI run has the checks.
