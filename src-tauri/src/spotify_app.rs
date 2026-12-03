//! Start the Spotify app hidden, so Statsify can play music without Spotify's window.
//!
//! Statsify is a remote: music plays in the Spotify app (Spotify Connect). When Play is
//! pressed and no Spotify device is online, the UI asks for the app to be started in the
//! background, waits for it to come online and moves playback to it.
//!
//! - Windows: the spotify.com installer (`%APPDATA%\Spotify\Spotify.exe`) or the Microsoft
//!   Store app (its `Spotify.exe` alias in `%LOCALAPPDATA%\Microsoft\WindowsApps`), started
//!   with `--minimized` (the flag Spotify's own "open at login, minimised" option uses).
//! - macOS: `open -g -j -a Spotify` (in the background, hidden).
//! - Linux: `spotify` on the PATH, the Flatpak or the Snap.
//!
//! Nothing from the UI reaches the command line: the program and arguments are fixed here.

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Mutex, PoisonError};
use std::time::{Duration, Instant};

/// How to start Spotify on this machine.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LaunchPlan {
    pub program: PathBuf,
    pub args: Vec<&'static str>,
    /// Which install was found, for the UI and logs.
    pub via: &'static str,
}

/// Work out how to start Spotify hidden. Pure: the environment and file checks are passed in,
/// so every platform's rules can be tested anywhere.
pub fn plan(
    os: &str,
    env: &dyn Fn(&str) -> Option<String>,
    exists: &dyn Fn(&Path) -> bool,
) -> Option<LaunchPlan> {
    // Folders from the environment must be absolute for the target OS (checked by hand,
    // not with the host's `Path::is_absolute`, so every platform's rules test anywhere).
    let absolute = |v: &str| match os {
        "windows" => {
            let b = v.as_bytes();
            v.starts_with(r"\\")
                || (b.len() >= 3
                    && b[0].is_ascii_alphabetic()
                    && b[1] == b':'
                    && matches!(b[2], b'\\' | b'/'))
        }
        _ => v.starts_with('/'),
    };
    let var = |name: &str| env(name).filter(|v| absolute(v)).map(PathBuf::from);
    match os {
        "windows" => {
            let installer = var("APPDATA").map(|d| d.join("Spotify").join("Spotify.exe"));
            if let Some(p) = installer.filter(|p| exists(p)) {
                return Some(LaunchPlan {
                    program: p,
                    args: vec!["--minimized"],
                    via: "installer",
                });
            }
            // The Store app: its app execution alias, then the per-package alias (which keeps
            // working when the user turns the short alias off in Settings).
            let apps = var("LOCALAPPDATA").map(|d| d.join("Microsoft").join("WindowsApps"));
            let store = apps.into_iter().flat_map(|d| {
                [
                    d.join("Spotify.exe"),
                    d.join("SpotifyAB.SpotifyMusic_zpdnekdrzrea0")
                        .join("Spotify.exe"),
                ]
            });
            store.into_iter().find(|p| exists(p)).map(|p| LaunchPlan {
                program: p,
                args: vec!["--minimized"],
                via: "store",
            })
        }
        "macos" => {
            let system = PathBuf::from("/Applications/Spotify.app");
            let user = var("HOME").map(|h| h.join("Applications").join("Spotify.app"));
            let found = exists(&system) || user.as_deref().is_some_and(exists);
            found.then(|| LaunchPlan {
                program: PathBuf::from("/usr/bin/open"),
                args: vec!["-g", "-j", "-a", "Spotify"],
                via: "app",
            })
        }
        "linux" => {
            if let Some(path) = env("PATH") {
                for dir in path.split(':').filter(|d| d.starts_with('/')) {
                    let candidate = Path::new(dir).join("spotify");
                    if exists(&candidate) {
                        return Some(LaunchPlan {
                            program: candidate,
                            args: vec!["--minimized"],
                            via: "path",
                        });
                    }
                }
            }
            let mut flatpaks = vec![PathBuf::from(
                "/var/lib/flatpak/exports/bin/com.spotify.Client",
            )];
            if let Some(home) = var("HOME") {
                flatpaks.push(home.join(".local/share/flatpak/exports/bin/com.spotify.Client"));
            }
            if let Some(p) = flatpaks.into_iter().find(|p| exists(p)) {
                return Some(LaunchPlan {
                    program: p,
                    args: vec!["--minimized"],
                    via: "flatpak",
                });
            }
            let snap = PathBuf::from("/snap/bin/spotify");
            exists(&snap).then(|| LaunchPlan {
                program: snap,
                args: vec!["--minimized"],
                via: "snap",
            })
        }
        _ => None,
    }
}

/// Start the plan's program detached from Statsify (it keeps running if Statsify closes).
fn spawn(plan: &LaunchPlan) -> std::io::Result<()> {
    let mut cmd = Command::new(&plan.program);
    cmd.args(&plan.args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    // Not Statsify's working folder (on Windows that would keep Statsify's install folder
    // in use for as long as Spotify runs).
    if let Some(dir) = plan.program.parent() {
        cmd.current_dir(dir);
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        // Its own process group: Ctrl+C or closing the terminal Statsify was started from
        // doesn't take Spotify down with it.
        cmd.process_group(0);
    }
    #[cfg(target_os = "linux")]
    strip_appimage_env(&mut cmd);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP: no console, not tied to Statsify.
        cmd.creation_flags(0x0000_0008 | 0x0000_0200);
    }
    let mut child = cmd.spawn()?;
    if plan.program == Path::new("/usr/bin/open") {
        // `open` returns as soon as it has asked Spotify to start: a failure shows at once
        // instead of the UI waiting for a device that never comes.
        let status = child.wait()?;
        if !status.success() {
            return Err(std::io::Error::other(format!("open exited with {status}")));
        }
        return Ok(());
    }
    // Reap it when it exits (Spotify itself may run for hours).
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

/// Is Spotify already running? Then it isn't started again: a second launch can bring its
/// window to the front (and `open -j` would hide a window the user is looking at). It may just
/// be signed out or still starting; the UI waits for it either way.
#[cfg(target_os = "linux")]
fn spotify_running() -> bool {
    let Ok(entries) = std::fs::read_dir("/proc") else {
        return false;
    };
    // The program actually running, not just the process name: a script called `spotify`
    // runs as its shell. Only this user's processes can be read, which is what we want.
    entries.flatten().any(|e| {
        e.file_name()
            .to_str()
            .is_some_and(|n| n.bytes().all(|b| b.is_ascii_digit()))
            && std::fs::read_link(e.path().join("exe"))
                .is_ok_and(|exe| exe.file_name().is_some_and(|f| f == "spotify"))
    })
}

#[cfg(target_os = "macos")]
fn spotify_running() -> bool {
    Command::new("/usr/bin/pgrep")
        .args(["-xq", "Spotify"])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .is_ok_and(|s| s.success())
}

#[cfg(windows)]
fn spotify_running() -> bool {
    use std::os::windows::process::CommandExt;
    // CREATE_NO_WINDOW: tasklist is a console program; without it a console would flash.
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    // A relative value would run a tasklist.exe from the working folder.
    let root = std::env::var("SystemRoot")
        .ok()
        .filter(|r| Path::new(r).is_absolute())
        .unwrap_or_else(|| r"C:\Windows".into());
    Command::new(Path::new(&root).join("System32").join("tasklist.exe"))
        .args(["/FI", "IMAGENAME eq Spotify.exe", "/NH", "/FO", "CSV"])
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .is_ok_and(|o| {
            String::from_utf8_lossy(&o.stdout)
                .to_ascii_lowercase()
                .contains("\"spotify.exe\"")
        })
}

#[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
fn spotify_running() -> bool {
    false
}

/// The AppImage's GTK hook sets these for Statsify's own bundled GTK; Spotify must get the
/// desktop's. List variables only lose their entries inside the AppImage.
#[cfg(target_os = "linux")]
fn strip_appimage_env(cmd: &mut Command) {
    let Some(appdir) =
        std::env::var_os("APPDIR").filter(|_| std::env::var_os("APPIMAGE").is_some())
    else {
        return;
    };
    for name in [
        "APPDIR",
        "APPIMAGE",
        "ARGV0",
        "OWD",
        "GDK_BACKEND",
        "GTK_THEME",
        "GTK_DATA_PREFIX",
        "GTK_EXE_PREFIX",
        "GTK_PATH",
        "GTK_IM_MODULE_FILE",
        "GDK_PIXBUF_MODULE_FILE",
        "GIO_EXTRA_MODULES",
        "GSETTINGS_SCHEMA_DIR",
        "GI_TYPELIB_PATH",
    ] {
        cmd.env_remove(name);
    }
    let appdir = PathBuf::from(appdir);
    for name in ["PATH", "XDG_DATA_DIRS", "LD_LIBRARY_PATH"] {
        if let Some(value) = std::env::var_os(name) {
            let kept: Vec<PathBuf> = std::env::split_paths(&value)
                .filter(|p| !p.starts_with(&appdir))
                .collect();
            match std::env::join_paths(kept) {
                Ok(v) if !v.is_empty() => cmd.env(name, v),
                _ => cmd.env_remove(name),
            };
        }
    }
}

/// On Linux only an executable file counts (a folder or a plain file named `spotify` on the
/// PATH is skipped, as a shell would). macOS checks for the Spotify.app folder; on Windows
/// `exists` also sees Microsoft Store execution aliases (std falls back to the link itself).
fn installed(p: &Path) -> bool {
    #[cfg(target_os = "linux")]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::metadata(p).is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
    }
    #[cfg(not(target_os = "linux"))]
    p.exists()
}

/// Start Spotify hidden. Ok(which install, or "running") or Err("not_installed") / Err(reason).
/// The checks wait on child processes (tasklist, pgrep, open), so they run on a blocking
/// worker thread, never the main (UI) thread.
#[tauri::command]
pub async fn spotify_launch_hidden() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(launch_hidden)
        .await
        .map_err(|e| format!("Couldn't start Spotify: {e}"))?
}

/// The installs Statsify started lately, and when. Spotify can take a few seconds to show up
/// as running (a launcher script, a sandbox), so a request in that time is told it is starting
/// rather than starting a second copy, which could bring its window up.
static STARTED: Mutex<Vec<(PathBuf, Instant)>> = Mutex::new(Vec::new());
const STARTING: Duration = Duration::from_secs(10);

fn launch_hidden() -> Result<String, String> {
    // One launch at a time, so requests arriving together can't all find Spotify not running
    // and each start it. Nothing else takes this lock.
    let mut started = STARTED.lock().unwrap_or_else(PoisonError::into_inner);
    if spotify_running() {
        return Ok("running".into());
    }
    // Lossy: one folder named in another encoding mustn't hide the rest of the PATH.
    let env = |name: &str| std::env::var_os(name).map(|v| v.to_string_lossy().into_owned());
    let exists = |p: &Path| installed(p);
    let Some(plan) = plan(std::env::consts::OS, &env, &exists) else {
        return Err("not_installed".into());
    };
    started.retain(|(_, at)| at.elapsed() < STARTING);
    if started.iter().any(|(program, _)| *program == plan.program) {
        return Ok(plan.via.into());
    }
    spawn(&plan).map_err(|e| format!("Couldn't start Spotify: {e}"))?;
    started.push((plan.program.clone(), Instant::now()));
    Ok(plan.via.into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::{HashMap, HashSet};

    fn env_of(pairs: &[(&str, &str)]) -> impl Fn(&str) -> Option<String> {
        let map: HashMap<String, String> = pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect();
        move |k: &str| map.get(k).cloned()
    }

    fn files(paths: &[&str]) -> impl Fn(&Path) -> bool {
        let set: HashSet<PathBuf> = paths.iter().map(PathBuf::from).collect();
        move |p: &Path| set.contains(p)
    }

    #[test]
    fn windows_prefers_the_installer_then_the_store_app() {
        let env = env_of(&[
            ("APPDATA", "C:/Users/me/AppData/Roaming"),
            ("LOCALAPPDATA", "C:/Users/me/AppData/Local"),
        ]);
        let installer = "C:/Users/me/AppData/Roaming/Spotify/Spotify.exe";
        let store = "C:/Users/me/AppData/Local/Microsoft/WindowsApps/Spotify.exe";
        let p = plan("windows", &env, &files(&[installer, store])).unwrap();
        assert_eq!(
            (p.program, p.args, p.via),
            (PathBuf::from(installer), vec!["--minimized"], "installer")
        );
        let p = plan("windows", &env, &files(&[store])).unwrap();
        assert_eq!((p.program, p.via), (PathBuf::from(store), "store"));
        assert_eq!(plan("windows", &env, &files(&[])), None);
        assert_eq!(plan("windows", &env_of(&[]), &files(&[installer])), None);
    }

    #[test]
    fn macos_opens_the_app_hidden_in_the_background() {
        let p = plan(
            "macos",
            &env_of(&[("HOME", "/Users/me")]),
            &files(&["/Users/me/Applications/Spotify.app"]),
        )
        .unwrap();
        assert_eq!(p.program, PathBuf::from("/usr/bin/open"));
        assert_eq!(p.args, vec!["-g", "-j", "-a", "Spotify"]);
        assert_eq!(
            plan("macos", &env_of(&[("HOME", "/Users/me")]), &files(&[])),
            None
        );
    }

    #[test]
    fn linux_checks_the_path_then_flatpak_then_snap() {
        let env = env_of(&[
            ("PATH", "relative/bin:/usr/local/bin:/usr/bin"),
            ("HOME", "/home/me"),
        ]);
        assert_eq!(
            plan("linux", &env, &files(&["/usr/bin/spotify"]))
                .unwrap()
                .via,
            "path"
        );
        // A relative PATH entry is never used.
        assert_eq!(plan("linux", &env, &files(&["relative/bin/spotify"])), None);
        assert_eq!(
            plan(
                "linux",
                &env,
                &files(&["/home/me/.local/share/flatpak/exports/bin/com.spotify.Client"])
            )
            .unwrap()
            .via,
            "flatpak"
        );
        assert_eq!(
            plan("linux", &env, &files(&["/snap/bin/spotify"]))
                .unwrap()
                .via,
            "snap"
        );
        assert_eq!(plan("linux", &env, &files(&[])), None);
    }

    /// A real program called `spotify` counts as running; a script with that name doesn't
    /// (it runs as its shell), so tests and scripts can't fool the check.
    #[cfg(target_os = "linux")]
    #[test]
    fn running_check_looks_at_the_program_not_the_name() {
        let dir = std::env::temp_dir().join(format!("ss-running-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        // A real program, from no system tool (some systems' coreutils pick their tool from the
        // file name): this test binary itself, copied as `spotify`, running the helper below.
        let fake = dir.join("spotify");
        std::fs::copy(std::env::current_exe().unwrap(), &fake).unwrap();
        assert!(
            !spotify_running(),
            "no real Spotify should be running during tests"
        );
        let mut child = Command::new(&fake)
            .args([
                "--exact",
                "spotify_app::tests::sleep_helper",
                "--test-threads=1",
            ])
            .env("SS_SLEEP_HELPER", "1")
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        let seen = (0..100).any(|_| {
            std::thread::sleep(std::time::Duration::from_millis(20));
            spotify_running()
        });
        child.kill().unwrap();
        child.wait().unwrap();
        assert!(seen, "a program named spotify is seen");

        let script = dir.join("script").join("spotify");
        std::fs::create_dir_all(script.parent().unwrap()).unwrap();
        std::fs::write(&script, "#!/bin/sh\nsleep 5\n").unwrap();
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&script, std::fs::Permissions::from_mode(0o755)).unwrap();
        let mut child = Command::new(&script).spawn().unwrap();
        std::thread::sleep(std::time::Duration::from_millis(200));
        let fooled = spotify_running();
        child.kill().unwrap();
        child.wait().unwrap();
        let _ = std::fs::remove_dir_all(&dir);
        assert!(!fooled, "a script named spotify isn't");
    }

    /// Does nothing in a normal run; the running-check test starts a copy of this binary with
    /// SS_SLEEP_HELPER set, so it stays alive for a while as a program called spotify.
    #[test]
    fn sleep_helper() {
        if std::env::var_os("SS_SLEEP_HELPER").is_some() {
            std::thread::sleep(std::time::Duration::from_secs(10));
        }
    }

    #[test]
    fn other_platforms_are_not_supported() {
        assert_eq!(plan("android", &env_of(&[]), &|_| true), None);
    }
}
