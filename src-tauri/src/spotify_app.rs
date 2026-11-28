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
    let var = |name: &str| {
        env(name)
            .filter(|v| !v.trim().is_empty())
            .map(PathBuf::from)
    };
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
            let store = var("LOCALAPPDATA")
                .map(|d| d.join("Microsoft").join("WindowsApps").join("Spotify.exe"));
            store.filter(|p| exists(p)).map(|p| LaunchPlan {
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
                for dir in std::env::split_paths(&path) {
                    let candidate = dir.join("spotify");
                    if dir.is_absolute() && exists(&candidate) {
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
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP: no console, not tied to Statsify.
        cmd.creation_flags(0x0000_0008 | 0x0000_0200);
    }
    let mut child = cmd.spawn()?;
    // Reap it when it exits (`open` returns at once; Spotify itself may run for hours).
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

/// Start Spotify hidden. Ok(which install) or Err("not_installed") / Err(reason).
#[tauri::command]
pub fn spotify_launch_hidden() -> Result<String, String> {
    let env = |name: &str| std::env::var(name).ok();
    let exists = |p: &Path| p.exists();
    let Some(plan) = plan(std::env::consts::OS, &env, &exists) else {
        return Err("not_installed".into());
    };
    spawn(&plan).map_err(|e| format!("Couldn't start Spotify: {e}"))?;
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

    #[test]
    fn other_platforms_are_not_supported() {
        assert_eq!(plan("android", &env_of(&[]), &|_| true), None);
    }
}
