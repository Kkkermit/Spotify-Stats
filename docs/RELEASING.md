# Releasing Statsify

Releases are built and published by GitHub Actions. You set the version on a branch and merge it
into `main`; the pipeline notices the new version, checks and builds everything, and publishes the
release.

## Versions

Statsify follows [Semantic Versioning](https://semver.org/):

- **Patch** (`1.2.1`): bug fixes only.
- **Minor** (`1.3.0`): new features and improvements. Older data (history, settings) keeps
  working. A new history schema that upgrades itself counts here, even though older versions then
  refuse the file (they never damage a newer schema; see [DATABASE.md](DATABASE.md)): going back
  to an older version needs a backup from before the upgrade.
- **Major** (`2.0.0`): a change people must act on when they upgrade, such as data that doesn't
  carry over or a system that's no longer supported.
- **Pre-release** (`1.3.0-beta.1`, `1.3.0-rc.1`): for testing before a release. Marked as a
  pre-release on GitHub, so it never becomes "latest".

The version is written in six places that must agree: `package.json`, `package-lock.json` (twice),
`src-tauri/tauri.conf.json` (the number installers and the app show), `src-tauri/Cargo.toml` and
`src-tauri/Cargo.lock`. One command sets them all:

```bash
npm run version:set -- 1.3.0           # set it everywhere
npm run version:set -- --check 1.3.0   # check they all say 1.3.0 (the release pipeline does this)
npm run version:set -- --print         # show the current version
```

## Make a release

1. **Check `main` is green**: the latest CI and Desktop app runs on `main` passed.
2. **Check the release notes will make sense.** Notes are generated from the pull requests merged
   since the last release and grouped by label ([`.github/release.yml`](../.github/release.yml)).
   Pull requests are labelled automatically from their files and their title's type (`feat:` →
   _New features_, `fix:` → _Bug fixes_), except ones from forks, which you label by hand; add
   `security`, `accessibility`, `bug` or `enhancement` by hand where that missed, and
   `skip-changelog` to leave one out.
3. **Set the version** on a branch and open a pull request (or make it the last commit of the
   pull request that finishes the release):

   ```bash
   git switch -c feature/release-1-3-0
   npm run version:set -- 1.3.0
   npm run check
   git commit -am "chore(release): 1.3.0"
   git push -u origin feature/release-1-3-0   # then open a pull request
   ```

4. **Merge it.** The [Release on main workflow](https://github.com/Kkkermit/Statsify/actions/workflows/release-on-main.yml)
   runs on every push to `main`. When `v<version>` has no tag yet, it runs the
   [Release workflow](https://github.com/Kkkermit/Statsify/actions/workflows/release.yml) on
   the merged commit (about half an hour), which:
   - checks that the version matches in all six places;
   - runs all of CI (tests, end-to-end and accessibility checks, Rust checks);
   - builds the installers on Windows, Linux and macOS, and the web app;
   - publishes a GitHub Release tagged `v1.3.0` on the merged commit, with the files, their
     SHA-256 checksums and the generated notes;
   - starts the [Website workflow](https://github.com/Kkkermit/Statsify/actions/workflows/pages.yml),
     so [the website](https://kkkermit.github.io/Statsify/) offers the new version a few minutes
     later.

   When the tag already exists, the run stops after its first step: merges that don't change the
   version release nothing.

5. **Try the release** from [Releases](https://github.com/Kkkermit/Statsify/releases): a
   fresh install, an upgrade over the last version (history and settings must carry over), the
   demo, and signing in. If something is wrong, fix it and release a patch version.

### Pre-releases

A pre-release version (`npm run version:set -- 1.3.0-beta.1`) merged into `main` is released the
same way, marked as a pre-release. To publish one from a branch without merging it, push its tag
(below). A pre-release has no `.msi`: Windows Installer only accepts numeric versions, so
pre-releases ship the `-setup.exe` and the portable `.exe`.

### Releasing a tag by hand

Pushing a version tag releases that commit the same way:

```bash
git tag -a v1.3.0 -m "Statsify 1.3.0"
git push origin v1.3.0
```

A full release's tag must be on `main`; a pre-release's may be on any branch.

### One-time set-up: let GitHub Actions tag releases

The repository's **release tags** ruleset protects `v*` tags. A release from a merge is tagged by
GitHub Actions, so the ruleset must not stop it creating one, or the pipeline stops with the
release ready as a **draft** (publishing it from the Releases page, as an admin, creates the tag).
A ruleset can only name GitHub Actions in its bypass list in an organization's repository, so in
a personal one the ruleset keeps tags from being moved or deleted, and leaves creating them to
anyone who can push. Once, with an admin's `gh`, drop its "creation" rule:

```bash
repo=Kkkermit/Statsify
id=$(gh api "repos/$repo/rulesets" --jq '.[] | select(.name == "release tags") | .id')
gh api "repos/$repo/rulesets/$id" --jq '{name, target, enforcement, conditions, bypass_actors,
  rules: [.rules[] | select(.type != "creation")]}' \
  | gh api -X PUT "repos/$repo/rulesets/$id" --input -
```

A published tag still can't be moved or deleted. Only people with write access, and workflows
running this repository's own code on `main`, a tag or a feature branch, can create tags;
pull requests from forks get a read-only token.

### One-time set-up: the website

The website is published with GitHub Actions. Once, in **Settings → Pages**, set **Source** to
**GitHub Actions**, or with an admin's `gh`:

```bash
gh api -X POST repos/Kkkermit/Statsify/pages -f build_type=workflow
```

Then run the **Website** workflow from the Actions tab, or merge a change to `site/`.

### What a release contains

| File                            | For                                                      |
| ------------------------------- | -------------------------------------------------------- |
| `Statsify_<v>_x64-setup.exe`    | Windows installer (per user, no admin needed)            |
| `Statsify_<v>_x64_en-US.msi`    | Windows Installer package, for managed installs          |
| `Statsify_<v>_x64-portable.exe` | Windows, no install (needs WebView2, part of Windows 11) |
| `Statsify_<v>_universal.dmg`    | macOS, Apple silicon and Intel                           |
| `Statsify_<v>_amd64.deb`        | Debian, Ubuntu and derivatives                           |
| `Statsify_<v>_amd64.AppImage`   | Any Linux distribution                                   |
| `Statsify_<v>_web.zip`          | The web app, to host yourself                            |
| `SHA256SUMS.txt`                | Checksums of all of the above                            |

The installers carry no Client ID unless the repository variable `SPOTIFY_CLIENT_ID` is set
(Settings → Secrets and variables → Actions → Variables). Leave it unset for public releases:
Spotify's Development Mode lets only five accounts use one Client ID, so everyone else needs
their own, and the app asks for it on first run.

## When something goes wrong

- **The version check fails:** the six places disagree. Fix them on a branch
  (`npm run version:set -- 1.3.0`) and merge; nothing was tagged, so the next push to `main`
  tries again.
- **A build or test fails for a passing reason** (a network blip): open the run and choose
  **Re-run failed jobs**. A run that stopped while uploading leaves a draft release; the re-run
  replaces its files and publishes it.
- **"The repository's rules don't let GitHub Actions" create the tag:** the release is a draft
  with every file. Publish it from the Releases page, and do the one-time set-up above so the next
  one publishes itself. Then run the **Website** workflow by hand, so the website lists it.
- **A published release has a bug:** release a patch version. Never move or reuse a published
  tag: people's checksums and links depend on it. The pipeline refuses to change the files of a
  published release.
- **A merge shouldn't be released yet:** leave the version as it is. Only a version without a
  tag is released.

## Trying the pipeline

The Release workflow does a **dry run**, building and packaging everything without releasing,
when a pull request changes it or the version script. You can
also start one from **Actions → Release → Run workflow** on any branch. The run's `release`
artifact holds exactly the files a release would have. Started from a tag instead of a branch,
it releases that tag. Release on main only runs on `main`; all it does itself is read the version
and look for its tag.

## Code signing and updates (not set up yet)

The installers aren't signed, so Windows SmartScreen and macOS Gatekeeper ask people to confirm
the first launch (the README explains how). Signing needs certificates kept as repository
**secrets** and passed to the desktop build step in `desktop.yml`:

- **Windows:** an Authenticode certificate or Azure Trusted Signing, configured under
  `bundle.windows` in `tauri.conf.json` ([Tauri's guide](https://v2.tauri.app/distribute/sign/windows/)).
- **macOS:** an Apple Developer ID certificate and notarisation; Tauri reads `APPLE_CERTIFICATE`,
  `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD` and
  `APPLE_TEAM_ID` from the environment ([Tauri's guide](https://v2.tauri.app/distribute/sign/macos/)).
- **Auto-updates** would use Tauri's updater plugin, which needs signed update files and a
  manifest published with each release. It's on the roadmap.
