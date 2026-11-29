## What and why

<!-- What does this change, and why? Link the issue it closes, e.g. "Closes #12". -->

## How it was tested

<!-- Commands you ran, and anything you checked by hand (which screen sizes, demo or a real account, desktop or browser). -->

## Checklist

- [ ] The branch is named `feature/<name>` and the commits follow the [commit style](https://github.com/kkkermit/spotify-stats/blob/main/CONTRIBUTING.md#commits).
- [ ] `npm run check` passes (typecheck, lint, unit tests, build).
- [ ] `npm run e2e` passes, or the change can't affect the UI.
- [ ] Rust changed: `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings` and `cargo test` pass in `src-tauri/`.
- [ ] New behaviour has tests (Vitest for logic, Playwright with an axe check for UI, Rust tests for commands).
- [ ] UI changes work at desktop, tablet and phone sizes, by keyboard, with reduced motion and in every theme.
- [ ] Docs are updated (README, `docs/`, `AGENTS.md`) where behaviour, commands or architecture changed.
- [ ] No secrets, tokens, personal data or real listening history in code, tests, screenshots or logs.
