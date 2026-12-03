# Contributing to Statsify

Thanks for helping make Statsify better! Bug reports, ideas, docs fixes and code are all welcome.

- **Found a bug or have an idea?** Open an [issue](https://github.com/Kkkermit/Statsify/issues/new/choose).
- **Found a security problem?** Please don't open an issue; see [SECURITY.md](SECURITY.md).
- **Want to write code or docs?** Read on.
- **Want to help another way?** Star the repository, answer an issue, or
  [buy me a coffee](https://buymeacoffee.com/Kkermit).

Everyone taking part is expected to follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Before you start

- [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) covers setting up Windows, macOS or Linux, every
  command, running the tests and debugging.
- [AGENTS.md](AGENTS.md) is the tour of the codebase: how the app works, where things live, the
  conventions, how to add a page, a setting or a desktop command, and what "done" means. It is
  written for new contributors and AI coding agents alike.
- For anything bigger than a small fix, open an issue first (or comment on an existing one), so we
  can agree on the approach before you spend time on it.

The short version of the set-up, with [Node.js](https://nodejs.org/) 26 or newer:

```bash
git clone https://github.com/Kkkermit/Statsify.git
cd Statsify
npm ci
npm run dev            # web app on http://127.0.0.1:5173
```

You don't need a Spotify account for most work: click **Explore the demo**. Demo mode serves a
fictional catalogue and three years of generated history from a local mock of the Spotify API, so
every page works offline. To sign in with your own account, see
[With your own Spotify account](docs/DEVELOPMENT.md#with-your-own-spotify-account).

## Branches

Work on a branch named `feature/<short-name>` in kebab-case, whatever the change is
(`feature/year-in-review`, `feature/fix-tray-tooltip`, `feature/docs-database`). CI runs on every
pull request and on `main`; you can also start it by hand from the Actions tab.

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
- [ ] New behaviour has tests, and a bug fix has a test that fails without it: Vitest for logic
      and components, Playwright (with an axe check) for what people see, Rust tests for the
      desktop shell. [Test it](docs/DEVELOPMENT.md#test-it) shows how to run them.
- [ ] UI changes work at desktop, tablet and phone sizes, by keyboard, with reduced motion, and in
      every theme (including Light and High contrast).
- [ ] Error, empty and loading states are handled, in demo mode and with a real account.
- [ ] The README, `docs/` and `AGENTS.md` are updated if behaviour, commands or architecture
      changed.
- [ ] No secrets, tokens, Client IDs, personal data or real listening history in code, tests,
      fixtures, screenshots or logs. Use demo mode for screenshots.

Keep pull requests focused; a small pull request gets reviewed sooner. Describe what changed and
why, how you tested it, and include screenshots for visible changes. The pull request template
asks for the same.

**Title the pull request like a commit** (`feat(lyrics): ...`, `fix: ...`). A bot labels it from
that type and from the files it changes (a maintainer labels pull requests from forks), and the
release notes group changes by those labels; the maintainer may adjust them.

**What CI checks.** Every pull request runs:

- **CI:** typecheck, lint, unit tests, the build, the end-to-end tests at three screen sizes with
  axe accessibility checks (split across parallel jobs), and `cargo fmt`, `clippy` and
  `cargo test`. Changes only to docs skip the end-to-end tests, and changes outside `src-tauri/`
  skip the Rust checks.
- **Desktop app** (when a pull request changes `src-tauri/`, dependencies or the build): the
  installers build on Windows, Linux and macOS, and can be downloaded from the run's page, handy
  for testing.
- **Website** (when a pull request changes `site/`): builds the website and runs its tests.
- **CodeQL:** security scanning of the TypeScript, the Rust and the workflows.

All of them must pass before merging. If an end-to-end test fails, that job's `e2e-failures-<n>`
artifact has screenshots of the failure. [Continuous integration](docs/DEVELOPMENT.md#continuous-integration)
lists every workflow.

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
- UI text uses the product name **Statsify**, plain English and British spelling ("colour",
  "behaviour").

## Licence

Statsify is licensed under [Apache-2.0](LICENSE). By contributing, you agree that your
contributions are licensed under the same licence.
