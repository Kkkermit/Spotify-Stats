//! `spotify_launch_hidden` called through Tauri's IPC layer (mock runtime), checked against
//! what `launchSpotifyHidden()` in `app/lib/platform.ts` expects: the resolved value is the
//! install as a JSON string, and a rejection is the bare error string (`invoke` rejects with
//! it as-is, so the UI compares it to "not_installed").
//!
//! Nothing real is ever started. The environment the command reads (PATH and HOME on Linux,
//! APPDATA and LOCALAPPDATA on Windows) is pointed at temp folders, and the only program that
//! can run is a harmless shell script named `spotify` that records how it was started and
//! exits. A test that would otherwise reach a real install (the absolute Flatpak or Snap
//! paths on Linux, /Applications on macOS) skips itself instead.
//!
//! The environment and the working folder are process-wide, so every test here holds
//! `ENV_LOCK` for its whole run.

mod common;

use std::collections::HashMap;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant};

use common::{invoke_request, open_main, APP_ORIGIN};
use spotify_stats_lib::spotify_app;
use tauri::test::{get_ipc_response, mock_builder, mock_context, noop_assets, MockRuntime};
use tauri::{App, WebviewWindow};

static ENV_LOCK: Mutex<()> = Mutex::new(());

fn lock_env() -> MutexGuard<'static, ()> {
    // A failed test must not poison the others.
    ENV_LOCK.lock().unwrap_or_else(|e| e.into_inner())
}

/// Call the command and turn the response into what the UI's promise settles with.
fn call(
    webview: &WebviewWindow<MockRuntime>,
    origin: &str,
) -> Result<serde_json::Value, serde_json::Value> {
    // Exactly what `invoke("spotify_launch_hidden")` sends: no arguments.
    let request = invoke_request(origin, "spotify_launch_hidden", serde_json::json!({}));
    get_ipc_response(webview, request).map(|body| body.deserialize().unwrap())
}

/// An app with only the launcher command, like `run()` registers it, and its "main" window.
fn launcher_app(
    context: tauri::Context<MockRuntime>,
) -> (App<MockRuntime>, WebviewWindow<MockRuntime>) {
    open_main(
        mock_builder().invoke_handler(tauri::generate_handler![spotify_app::spotify_launch_hidden]),
        context,
    )
}

/// A real Spotify this machine has at a fixed path that a test can't redirect. Tests that
/// could fall through to one skip themselves rather than start it.
fn unredirectable_spotify() -> Option<&'static str> {
    let fixed: &[&str] = if cfg!(target_os = "linux") {
        &[
            "/var/lib/flatpak/exports/bin/com.spotify.Client",
            "/snap/bin/spotify",
        ]
    } else if cfg!(target_os = "macos") {
        &["/Applications/Spotify.app"]
    } else {
        &[]
    };
    fixed.iter().copied().find(|p| Path::new(p).exists())
}

/// A fresh temp folder, removed on drop.
struct TempDir(PathBuf);

impl TempDir {
    fn new(tag: &str) -> Self {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir =
            std::env::temp_dir().join(format!("statsify-{tag}-{}-{nanos}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        TempDir(dir)
    }

    fn sub(&self, rel: &str) -> PathBuf {
        let p = self.0.join(rel);
        std::fs::create_dir_all(&p).unwrap();
        p
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// Sets environment variables (and optionally the working folder) and restores them on drop.
struct EnvGuard {
    saved: Vec<(&'static str, Option<OsString>)>,
    cwd: Option<PathBuf>,
}

impl EnvGuard {
    fn new() -> Self {
        EnvGuard {
            saved: Vec::new(),
            cwd: None,
        }
    }

    fn set(&mut self, name: &'static str, value: impl Into<OsString>) -> &mut Self {
        if !self.saved.iter().any(|(n, _)| *n == name) {
            self.saved.push((name, std::env::var_os(name)));
        }
        std::env::set_var(name, value.into());
        self
    }

    fn chdir(&mut self, dir: &Path) -> &mut Self {
        if self.cwd.is_none() {
            self.cwd = Some(std::env::current_dir().unwrap());
        }
        std::env::set_current_dir(dir).unwrap();
        self
    }

    /// Point everything the launcher reads at `root`, where nothing is installed.
    fn sandbox(&mut self, root: &TempDir) -> &mut Self {
        let empty = root.sub("empty");
        self.set("PATH", empty.as_os_str())
            .set("HOME", root.sub("home").as_os_str())
            .set("APPDATA", root.sub("appdata").as_os_str())
            .set("LOCALAPPDATA", root.sub("localappdata").as_os_str())
    }
}

impl Drop for EnvGuard {
    fn drop(&mut self) {
        if let Some(cwd) = self.cwd.take() {
            let _ = std::env::set_current_dir(cwd);
        }
        for (name, value) in self.saved.drain(..) {
            match value {
                Some(v) => std::env::set_var(name, v),
                None => std::env::remove_var(name),
            }
        }
    }
}

/// Variables the AppImage's GTK hook sets for Statsify itself (see linuxdeploy-plugin-gtk),
/// which the fake Spotify reports.
const APPIMAGE_VARS: &[&str] = &[
    "APPIMAGE",
    "APPDIR",
    "GTK_PATH",
    "GDK_BACKEND",
    "GIO_EXTRA_MODULES",
];

/// Write a harmless stand-in for the Spotify launcher at `path`: it records its pid, process
/// group, arguments, where its stdio points and a few variables in `marker`, waits
/// `linger_s` seconds, then exits.
#[cfg(unix)]
fn fake_spotify(path: &Path, marker: &Path, linger_s: u32) {
    use std::os::unix::fs::PermissionsExt;
    let marker = marker.to_str().unwrap();
    assert!(!marker.contains('\''), "marker path must not need quoting");
    let vars = APPIMAGE_VARS.join(" ");
    let script = format!(
        "#!/bin/sh\n\
         # Test stand-in for Spotify: records how it was started, then exits.\n\
         # (It inherits the test's sandboxed PATH, so find its own tools explicitly.)\n\
         PATH=/usr/bin:/bin; export PATH\n\
         m='{marker}'\n\
         i=$(readlink /proc/$$/fd/0); o=$(readlink /proc/$$/fd/1); e=$(readlink /proc/$$/fd/2)\n\
         read -r _ _ _ _ g _ < /proc/$$/stat\n\
         {{ echo \"pid=$$\"; echo \"pgrp=$g\"; for a in \"$@\"; do echo \"arg=$a\"; done\n\
            echo \"stdin=$i\"; echo \"stdout=$o\"; echo \"stderr=$e\"\n\
            for v in {vars}; do echo \"env:$v=$(printenv $v || echo '<unset>')\"; done\n\
         }} > \"$m.tmp\"\n\
         mv \"$m.tmp\" \"$m\"\n\
         sleep {linger_s}\n"
    );
    std::fs::write(path, script).unwrap();
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
}

/// What the fake Spotify recorded about how it was started.
#[derive(Debug, Default)]
struct Started {
    pid: u32,
    pgrp: u32,
    args: Vec<String>,
    stdio: Vec<String>,
    env: HashMap<String, String>,
}

/// Wait for `marker` to appear and parse it.
fn read_marker(marker: &Path, timeout: Duration) -> Option<Started> {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        if let Ok(text) = std::fs::read_to_string(marker) {
            let mut started = Started::default();
            for line in text.lines() {
                if let Some(v) = line.strip_prefix("pid=") {
                    started.pid = v.parse().unwrap();
                } else if let Some(v) = line.strip_prefix("pgrp=") {
                    started.pgrp = v.parse().unwrap();
                } else if let Some(v) = line.strip_prefix("arg=") {
                    started.args.push(v.to_string());
                } else if let Some((k, v)) =
                    line.strip_prefix("env:").and_then(|l| l.split_once('='))
                {
                    started.env.insert(k.to_string(), v.to_string());
                } else {
                    started.stdio.push(line.to_string());
                }
            }
            return Some(started);
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    None
}

/// This test process's process group (field 5 of /proc/self/stat).
#[cfg(target_os = "linux")]
fn own_pgrp() -> u32 {
    let stat = std::fs::read_to_string("/proc/self/stat").unwrap();
    let after_comm = &stat[stat.rfind(')').unwrap() + 2..];
    after_comm.split(' ').nth(2).unwrap().parse().unwrap()
}

/// True once `pid` is gone, i.e. it exited and its parent reaped it (a zombie keeps its
/// /proc entry until then).
#[cfg(target_os = "linux")]
fn reaped_within(pid: u32, timeout: Duration) -> bool {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        if !Path::new(&format!("/proc/{pid}")).exists() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    false
}

#[test]
fn not_installed_is_the_exact_error_string_the_ui_checks_for() {
    let _lock = lock_env();
    if let Some(found) = unredirectable_spotify() {
        eprintln!("skipped: a real Spotify is installed at {found} and would be started");
        return;
    }
    let root = TempDir::new("none");
    let mut env = EnvGuard::new();
    env.sandbox(&root);
    let (_app, webview) = launcher_app(mock_context(noop_assets()));
    assert_eq!(
        call(&webview, APP_ORIGIN),
        Err(serde_json::json!("not_installed")),
        "launchSpotifyHidden() maps exactly this string to reason \"not_installed\""
    );
}

#[test]
fn shipped_config_allows_the_main_window_and_rejects_remote_pages() {
    // The real tauri.conf.json and capabilities/default.json (assets left out), so a later
    // remote capability or app ACL manifest that changes who may call this is caught here.
    let _lock = lock_env();
    let context: tauri::Context<MockRuntime> =
        tauri::generate_context!(test = true, assets = tauri::test::noop_assets());
    let (_app, webview) = launcher_app(context);
    for origin in [
        "https://evil.example",
        "https://open.spotify.com",
        "http://127.0.0.1:1",
    ] {
        let rejected = call(&webview, origin);
        assert!(
            matches!(&rejected, Err(e) if e != "not_installed"),
            "{origin} must be rejected before the command runs, got {rejected:?}"
        );
    }
    if let Some(found) = unredirectable_spotify() {
        eprintln!("local call skipped: a real Spotify is installed at {found}");
        return;
    }
    let root = TempDir::new("cfg");
    let mut env = EnvGuard::new();
    env.sandbox(&root);
    assert_eq!(
        call(&webview, APP_ORIGIN),
        Err(serde_json::json!("not_installed"))
    );
}

/// The whole path on Linux: found on the PATH (relative and empty PATH entries ignored, even
/// when they hold a `spotify`), started with `--minimized`, stdio pointing at /dev/null, the
/// command returning without waiting for it, and the process reaped when it exits. A remote
/// page calling first starts nothing.
#[cfg(target_os = "linux")]
#[test]
fn starts_spotify_from_the_path_with_minimized_and_reaps_it() {
    let _lock = lock_env();
    let root = TempDir::new("path");
    let bin = root.sub("bin");
    let marker = root.0.join("started");
    fake_spotify(&bin.join("spotify"), &marker, 2);

    // Decoys a PATH search must never pick: the working folder (an empty PATH entry) and a
    // relative entry resolved against it.
    let cwd = root.sub("cwd");
    let decoy = root.0.join("decoy-started");
    fake_spotify(&cwd.join("spotify"), &decoy, 0);
    fake_spotify(&root.sub("cwd/relbin").join("spotify"), &decoy, 0);

    let mut env = EnvGuard::new();
    env.sandbox(&root).chdir(&cwd).set(
        "PATH",
        format!(":relbin:{}:{}", root.sub("empty").display(), bin.display()),
    );
    let (_app, webview) = launcher_app(mock_context(noop_assets()));

    // A page from anywhere else can't start anything.
    let remote = call(&webview, "https://evil.example");
    assert!(
        remote.is_err(),
        "remote origins must be rejected, got {remote:?}"
    );
    std::thread::sleep(Duration::from_millis(300));
    assert!(!marker.exists(), "a rejected call must not start Spotify");

    let started = Instant::now();
    assert_eq!(call(&webview, APP_ORIGIN), Ok(serde_json::json!("path")));
    let took = started.elapsed();
    assert!(
        took < Duration::from_millis(1500),
        "the command waited for Spotify ({took:?})"
    );

    let started = read_marker(&marker, Duration::from_secs(10)).expect("the fake Spotify ran");
    assert_eq!(started.args, vec!["--minimized"]);
    assert_eq!(
        started.stdio,
        vec!["stdin=/dev/null", "stdout=/dev/null", "stderr=/dev/null"]
    );
    let pid = started.pid;
    assert!(
        reaped_within(pid, Duration::from_secs(10)),
        "pid {pid} was left as a zombie"
    );
    assert!(!decoy.exists(), "a relative or empty PATH entry was used");
}

/// The user's Flatpak (`~/.local/share/flatpak/exports/bin/com.spotify.Client`) when nothing
/// is on the PATH. Skipped if the system-wide Flatpak exists, which is checked first.
#[cfg(target_os = "linux")]
#[test]
fn starts_the_user_flatpak_from_home() {
    let _lock = lock_env();
    if let Some(found) = unredirectable_spotify() {
        eprintln!("skipped: a real Spotify is installed at {found} and would be started");
        return;
    }
    let root = TempDir::new("flatpak");
    let marker = root.0.join("started");
    let mut env = EnvGuard::new();
    env.sandbox(&root);
    let exports = root.sub("home/.local/share/flatpak/exports/bin");
    fake_spotify(&exports.join("com.spotify.Client"), &marker, 0);
    let (_app, webview) = launcher_app(mock_context(noop_assets()));
    assert_eq!(call(&webview, APP_ORIGIN), Ok(serde_json::json!("flatpak")));
    let started = read_marker(&marker, Duration::from_secs(10)).expect("the fake Flatpak ran");
    assert_eq!(started.args, vec!["--minimized"]);
    assert!(reaped_within(started.pid, Duration::from_secs(10)));
}

/// A folder (or a file without the execute bit) named `spotify` in an earlier PATH entry is
/// skipped, as a shell, `which` and execvp skip it, so the real `spotify` later on the PATH is
/// started. Plausible in practice: Spotify's tarball unpacked into `~/bin/spotify/`, or
/// `~/.local/bin` holding a non-executable leftover.
#[cfg(target_os = "linux")]
#[test]
fn a_folder_or_plain_file_named_spotify_does_not_hide_the_real_one() {
    let _lock = lock_env();
    let root = TempDir::new("shadow");
    let bin = root.sub("bin");
    let marker = root.0.join("started");
    fake_spotify(&bin.join("spotify"), &marker, 0);
    root.sub("folder/spotify"); // a directory called spotify
    let plain = root.sub("plain");
    std::fs::write(plain.join("spotify"), "not a program").unwrap(); // mode 0644

    let mut env = EnvGuard::new();
    env.sandbox(&root).set(
        "PATH",
        format!(
            "{}:{}:{}",
            root.0.join("folder").display(),
            plain.display(),
            bin.display()
        ),
    );
    let (_app, webview) = launcher_app(mock_context(noop_assets()));
    assert_eq!(call(&webview, APP_ORIGIN), Ok(serde_json::json!("path")));
    let started = read_marker(&marker, Duration::from_secs(10)).expect("the real one ran");
    assert_eq!(started.args, vec!["--minimized"]);
}

/// The failure path: an install that can't be started is a readable message, not
/// "not_installed" (the UI shows it as reason "failed").
#[cfg(target_os = "linux")]
#[test]
fn an_install_that_cannot_start_is_a_failed_message() {
    let _lock = lock_env();
    use std::os::unix::fs::PermissionsExt;
    let root = TempDir::new("broken");
    let bin = root.sub("bin");
    // An executable whose interpreter is missing: found, but exec fails (ENOENT).
    let broken = bin.join("spotify");
    std::fs::write(&broken, "#!/nonexistent/statsify-test-interpreter\n").unwrap();
    std::fs::set_permissions(&broken, std::fs::Permissions::from_mode(0o755)).unwrap();
    let mut env = EnvGuard::new();
    env.sandbox(&root).set("PATH", bin.as_os_str());
    let (_app, webview) = launcher_app(mock_context(noop_assets()));
    match call(&webview, APP_ORIGIN) {
        Err(serde_json::Value::String(message)) => {
            assert!(message.starts_with("Couldn't start Spotify: "), "{message}");
        }
        other => panic!("expected an error message, got {other:?}"),
    }
}

/// Spotify gets its own process group (`CommandExt::process_group(0)`). In Statsify's group,
/// Ctrl+C in the terminal running `tauri dev` (SIGINT to the foreground group) or closing that
/// terminal (SIGHUP to its jobs) would also kill the Spotify that Statsify started.
#[cfg(target_os = "linux")]
#[test]
fn spotify_gets_its_own_process_group() {
    let _lock = lock_env();
    let root = TempDir::new("pgrp");
    let bin = root.sub("bin");
    let marker = root.0.join("started");
    fake_spotify(&bin.join("spotify"), &marker, 0);
    let mut env = EnvGuard::new();
    env.sandbox(&root).set("PATH", bin.as_os_str());
    let (_app, webview) = launcher_app(mock_context(noop_assets()));
    assert_eq!(call(&webview, APP_ORIGIN), Ok(serde_json::json!("path")));
    let started = read_marker(&marker, Duration::from_secs(10)).expect("the fake Spotify ran");
    assert_ne!(
        started.pgrp,
        own_pgrp(),
        "Spotify shares Statsify's process group"
    );
}

/// In the AppImage build, Statsify runs with variables the AppImage's GTK hook set for
/// Statsify's own bundled GTK (GTK_PATH, GIO_EXTRA_MODULES pointing into the AppImage mount,
/// GDK_BACKEND=x11, ...). Passed on, a deb/tarball Spotify would load modules from Statsify's
/// AppImage (which also disappear when Statsify quits), so `spawn` removes them. Here the
/// variables are simulated; the fake Spotify reports what it received.
#[cfg(target_os = "linux")]
#[test]
fn appimage_environment_does_not_leak_into_spotify() {
    let _lock = lock_env();
    let root = TempDir::new("appimage");
    let bin = root.sub("bin");
    let marker = root.0.join("started");
    fake_spotify(&bin.join("spotify"), &marker, 0);
    let mut env = EnvGuard::new();
    env.sandbox(&root)
        .set("PATH", bin.as_os_str())
        .set("APPIMAGE", "/home/me/Statsify.AppImage")
        .set("APPDIR", "/tmp/.mount_StatsiXXXX")
        .set(
            "GTK_PATH",
            "/tmp/.mount_StatsiXXXX/usr/lib/x86_64-linux-gnu/gtk-3.0",
        )
        .set("GDK_BACKEND", "x11")
        .set(
            "GIO_EXTRA_MODULES",
            "/tmp/.mount_StatsiXXXX/usr/lib/x86_64-linux-gnu/gio/modules",
        );
    let (_app, webview) = launcher_app(mock_context(noop_assets()));
    assert_eq!(call(&webview, APP_ORIGIN), Ok(serde_json::json!("path")));
    let started = read_marker(&marker, Duration::from_secs(10)).expect("the fake Spotify ran");
    for var in APPIMAGE_VARS {
        assert_eq!(
            started.env.get(*var).map(String::as_str),
            Some("<unset>"),
            "{var} reached Spotify"
        );
    }
}

/// A PATH entry that isn't valid Unicode (a folder named in another encoding) doesn't stop
/// the search through the others.
#[cfg(target_os = "linux")]
#[test]
fn a_path_entry_that_is_not_unicode_does_not_hide_the_others() {
    use std::os::unix::ffi::OsStringExt;
    let _lock = lock_env();
    let root = TempDir::new("nonutf8");
    let bin = root.sub("bin");
    let marker = root.0.join("started");
    fake_spotify(&bin.join("spotify"), &marker, 0);
    let mut path = b"/opt/caf\xe9/bin:".to_vec();
    path.extend_from_slice(bin.as_os_str().as_encoded_bytes());
    let mut env = EnvGuard::new();
    env.sandbox(&root).set("PATH", OsString::from_vec(path));
    let (_app, webview) = launcher_app(mock_context(noop_assets()));
    assert_eq!(call(&webview, APP_ORIGIN), Ok(serde_json::json!("path")));
    assert!(read_marker(&marker, Duration::from_secs(10)).is_some());
}

/// Requests that arrive together, or before Spotify shows up as running (a launcher script or
/// a sandbox can take a few seconds to start the real program), start it once.
#[cfg(target_os = "linux")]
#[test]
fn launches_close_together_start_spotify_once() {
    use std::os::unix::fs::PermissionsExt;
    let _lock = lock_env();
    let root = TempDir::new("together");
    let bin = root.sub("bin");
    let log = root.0.join("starts");
    let log_path = log.to_str().unwrap();
    assert!(!log_path.contains('\''));
    // A stand-in that notes each start and stays up for a while, as a shell script (so the
    // running check never sees it as Spotify).
    let script = format!("#!/bin/sh\nPATH=/usr/bin:/bin\necho start >> '{log_path}'\nsleep 3\n");
    std::fs::write(bin.join("spotify"), script).unwrap();
    std::fs::set_permissions(bin.join("spotify"), std::fs::Permissions::from_mode(0o755)).unwrap();
    let mut env = EnvGuard::new();
    env.sandbox(&root).set("PATH", bin.as_os_str());
    let (_app, webview) = launcher_app(mock_context(noop_assets()));
    let together: Vec<_> = (0..4)
        .map(|_| {
            let webview = webview.clone();
            std::thread::spawn(move || call(&webview, APP_ORIGIN))
        })
        .collect();
    for request in together {
        assert_eq!(request.join().unwrap(), Ok(serde_json::json!("path")));
    }
    // And one a moment later, while it is still starting.
    assert_eq!(call(&webview, APP_ORIGIN), Ok(serde_json::json!("path")));
    std::thread::sleep(Duration::from_millis(500));
    let starts = std::fs::read_to_string(&log).unwrap_or_default();
    assert_eq!(starts.lines().count(), 1, "Spotify was started {starts:?}");
}
