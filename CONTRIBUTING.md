# Contributing to Statsify

Thanks for helping make Statsify better! Bug reports, ideas, docs fixes and code are all welcome.

- **Found a bug or have an idea?** Open an [issue](https://github.com/Kkkermit/Spotify-Stats/issues/new/choose).
- **Found a security problem?** Please don't open an issue; see [SECURITY.md](SECURITY.md).
- **Want to write code?** Read on. [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) covers setting up
  Windows, macOS or Linux, running, testing and debugging in detail. For a tour of the codebase
  (architecture, conventions, how to add a page, a setting or a desktop command), see
  [AGENTS.md](AGENTS.md). It is written for AI coding agents and new contributors alike.
- **Want to help another way?** Star the repository, answer an issue, improve the docs, or
  [buy me a coffee](https://buymeacoffee.com/Kkermit).

Everyone taking part is expected to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Set up

You need [Node.js](https://nodejs.org/) 22.12 or newer and npm; for the desktop app, also
[Rust](https://rustup.rs/) 1.89 or newer and your system's Tauri prerequisites (the packages for
Windows, macOS and each Linux family are listed in
[docs/DEVELOPMENT.md](docs/DEVELOPMENT.md#prerequisites)). Then:

```bash
git clone https://github.com/Kkkermit/Spotify-Stats.git
cd Spotify-Stats
npm ci
npm run dev            # web app on http://127.0.0.1:5173
npm run desktop:dev    # or the desktop app, with hot reload
```

You don't need a Spotify account to work on most of the app: click **Explore the demo**. Demo
mode serves a fictional catalogue and three years of generated history from a local mock of the
Spotify API, so every page works offline.

To use your own Spotify account, create a free app in the
[Spotify Developer Dashboard](https://developer.spotify.com/dashboard) as the
[README](README.md#one-time-spotify-setup-about-2-minutes) describes, with the redirect URI
`http://127.0.0.1:5173/callback` (and `http://127.0.0.1:43821/callback` for the desktop app).
Paste the Client ID into the app, or put it in a git-ignored `.env.local`:

```bash
cp .env.example .env.local   # then set VITE_SPOTIFY_CLIENT_ID
```

The Client ID is a public identifier and there is **no client secret** (sign-in uses PKCE). Still,
keep your own ID in `.env.local` rather than in code.

## Scripts

| Command                             | What it does                                                              |
| ----------------------------------- | ------------------------------------------------------------------------- |
| `npm run dev`                       | Web dev server on `http://127.0.0.1:5173` (Spotify rejects `localhost`)   |
| `npm run desktop:dev`               | Desktop app with hot reload                                               |
| `npm run desktop:build`             | Desktop installers for your OS (`src-tauri/target/release/bundle/`)       |
| `npm run typecheck`                 | TypeScript (`tsc -b`)                                                     |
| `npm run lint`                      | ESLint                                                                    |
| `npm test` / `npm run test:watch`   | Unit and component tests (Vitest)                                         |
| `npm run test:coverage`             | Unit tests with a coverage report in `coverage/`                          |
| `npm run build` / `npm run preview` | Production web build, and serving it on `http://127.0.0.1:4173`           |
| `npm run e2e`                       | End-to-end tests with accessibility checks (Playwright)                   |
| `npm run check`                     | typecheck + lint + unit tests + build (what to run before a PR)           |
| `npm run version:set -- 1.2.0`      | Set the version in all six places (see [RELEASING.md](docs/RELEASING.md)) |

Rust checks run inside `src-tauri/`. They compile the app, which embeds the built web app from
`dist/`, so build it first (`npm run build`) or create a placeholder like CI does:

```bash
mkdir -p dist && echo '<!doctype html><title>ci</title>' > dist/index.html
cd src-tauri
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test
```

## Tests

- **Unit and component tests** (Vitest + Testing Library, jsdom) live next to the code as
  `*.test.ts(x)`. Logic in `analytics/`, `history/`, `lyrics/`, `settings/` and `spotify/` is
  pure on purpose, so test it directly.
- **End-to-end tests** (Playwright, `e2e/*.spec.ts`) run against the production build in three
  sizes: desktop, tablet and phone. Install the browser once with
  `npx playwright install chromium`. Most specs run on the desktop size only; put `[all sizes]` in
  a test's title to run it on all three. Signed-in flows use a fake Spotify API
  (`e2e/mock-spotify.ts`), desktop-only features a fake Tauri bridge (`e2e/fake-desktop.ts`), and
  pages are checked with axe for WCAG 2.2 AA (`noSeriousA11y` in `e2e/helpers.ts`).
- **Rust tests** cover the history database, the sign-in listener and the Spotify launcher, and
  call the commands through Tauri's IPC layer with its mock runtime (`src-tauri/tests/`).

New behaviour needs a test; bug fixes need a test that fails without the fix.

## Branches

Work on a branch named `feature/<short-name>` in kebab-case, whatever the change is
(`feature/year-in-review`, `feature/fix-tray-tooltip`, `feature/docs-database`). CI runs on every
push to `feature/**` and on every pull request.

## Commits

Use [Conventional Commits](https://www.conventionalcommits.org/):

```
<type>(<optional scope>): <what changed, in plain words>

<optional body: why, and anything a reviewer should know>
```

- **Types:** `feat`, `fix`, `perf`, `refactor`, `test`, `docs`, `chore`, `ci`, `build`.
- **Scopes** (optional) name the area: `desktop`, `history`, `lyrics`, `player`, `e2e`, ...
- Keep the summary short (about 72 characters), lower case after the colon, and written for
  users where it can be: `fix: tell a running Spotify by its program, not its process name`,
  `feat(lyrics): synced lyrics view, Now Playing card and controls`.
- One logical change per commit; don't mix reformatting with behaviour changes.

## Pull requests

Before opening a pull request:

- [ ] `npm run check` passes, and `npm run e2e` if the change touches the UI.
- [ ] Rust changed: `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings` and
      `cargo test` pass in `src-tauri/`.
- [ ] New behaviour has tests.
- [ ] UI changes work at desktop, tablet and phone sizes, by keyboard, with reduced motion, and in
      every theme (including Light and High contrast).
- [ ] Error, empty and loading states are handled, in demo mode and with a real account.
- [ ] The README, `docs/` and `AGENTS.md` are updated if behaviour, commands or architecture
      changed.
- [ ] No secrets, tokens, Client IDs, personal data or real listening history in code, tests,
      fixtures, screenshots or logs. Use demo mode for screenshots.

Keep pull requests focused; a small PR gets reviewed sooner. Describe what changed and why, how
you tested it, and include screenshots for visible changes.

**Title the pull request like a commit** (`feat(lyrics): ...`, `fix: ...`). A bot labels it from
that type and from the files it changes (a maintainer labels pull requests from forks), and the
release notes group changes by those labels; the maintainer may adjust them.

**What CI checks.** Every pull request runs:

- **CI:** typecheck, lint, unit tests, the build, the end-to-end tests at three screen sizes with
  axe accessibility checks, and `cargo fmt`, `clippy` and `cargo test`.
- **Desktop app** (when the app's code changes): the installers build on Windows, Linux and macOS.
  Each run's installers can be downloaded from its page, handy for testing a pull request.
- **CodeQL:** security scanning of the TypeScript, the Rust and the workflows.

All of them must pass before merging. If an end-to-end test fails, the run's `e2e-failures`
artifact has screenshots of the failure.

## Releases

A new version merged into `main` releases itself: the pipeline checks, builds and publishes
everything. See [docs/RELEASING.md](docs/RELEASING.md).

## Code style

- TypeScript is strict; Prettier (tabs, 120 columns) and ESLint set the style. Not every file
  is Prettier-formatted yet, so format the files you add, and don't reformat whole files you only
  touch lightly: it buries the real change in review.
- Rust follows `rustfmt` and `clippy` with warnings as errors.
- Comments explain **why**, not what: a Spotify API quirk, a platform difference, a security
  reason. See the conventions in [AGENTS.md](AGENTS.md#conventions).

## Licence

Statsify is licensed under [Apache-2.0](LICENSE). By contributing, you agree that your
contributions are licensed under the same licence.
