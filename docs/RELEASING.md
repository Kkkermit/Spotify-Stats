# Releasing Statsify

Releases are built by GitHub Actions from a version tag. You set the version, merge, tag, and
read the draft the pipeline makes. Nothing is published until you press **Publish**.

## Versions

Statsify follows [Semantic Versioning](https://semver.org/):

- **Patch** (`1.2.1`): bug fixes only.
- **Minor** (`1.3.0`): new features. Older data (history, settings) keeps working.
- **Major** (`2.0.0`): a change people must act on, such as a history database that older versions
  can no longer open (they refuse a newer schema rather than damage it; see
  [DATABASE.md](DATABASE.md)).
- **Pre-release** (`1.3.0-beta.1`, `1.3.0-rc.1`): for testing before a release. Marked as a
  pre-release on GitHub, so it never becomes "latest".

The version is written in six places that must agree: `package.json`, `package-lock.json`,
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
   _New features_, `fix:` → _Bug fixes_); add `security`, `accessibility`, `bug` or `enhancement`
   by hand where that missed, and `skip-changelog` to leave one out.
3. **Set the version** on a branch and merge it:

   ```bash
   git switch -c feature/release-1-3-0
   npm run version:set -- 1.3.0
   npm run check
   git commit -am "chore(release): 1.3.0"
   git push -u origin feature/release-1-3-0   # then open and merge a pull request
   ```

4. **Tag the merged commit on `main`** and push the tag:

   ```bash
   git switch main && git pull
   git tag -a v1.3.0 -m "Statsify 1.3.0"
   git push origin v1.3.0
   ```

5. **Wait for the [Release workflow](https://github.com/Kkkermit/Spotify-Stats/actions/workflows/release.yml)**
   (about half an hour). It:
   - checks that the tag matches the version in all six places and, for a full release, that the
     tagged commit is on `main`;
   - runs all of CI (tests, end-to-end and accessibility checks, Rust checks);
   - builds the installers on Windows, Linux and macOS, and the web app;
   - collects the files with their SHA-256 checksums and drafts a GitHub Release with notes.
6. **Read the draft** under [Releases](https://github.com/Kkkermit/Spotify-Stats/releases): the
   notes, and the files listed below. Install it once: a fresh install, an upgrade over the last
   version (history and settings must carry over), the demo, and signing in.
7. **Publish** it.

### Pre-releases

The same steps with a pre-release version: `npm run version:set -- 1.3.0-beta.1`, then tag
`v1.3.0-beta.1`. A pre-release may be tagged on any branch. It has no `.msi`: Windows Installer
only accepts numeric versions, so pre-releases ship the `-setup.exe` and the portable `.exe`.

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

- **The version check fails:** the tag doesn't match the code. Delete the tag, fix the version,
  merge, and tag again:
  `git push --delete origin v1.3.0 && git tag -d v1.3.0`.
- **A build or test fails for a passing reason** (a network blip): open the run and choose
  **Re-run failed jobs**. Drafting again replaces the draft's files and keeps its notes.
- **The draft is wrong:** delete the draft release, and the tag if the code must change, then
  start again from the step that needs it.
- **A published release has a bug:** release a patch version. Never move or reuse a published
  tag: people's checksums and links depend on it. The pipeline refuses to change the files of a
  published release.

## Trying the pipeline

The Release workflow does a **dry run**, building and packaging everything without releasing,
when a pull request or a push to a `feature/**` branch changes it or the version script. You can
also start one from **Actions → Release → Run workflow** on any branch. The run's `release`
artifact holds exactly the files a release would have. Started from a tag instead of a branch,
it drafts that tag's release.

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
