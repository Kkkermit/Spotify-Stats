//! Edge cases for `spotify_app::plan`, the pure part of "start Spotify hidden": which program
//! it picks for an environment and a set of existing files, and which paths it probes.
//!
//! `plan` uses the host's path rules (`std::env::split_paths`, `Path::is_absolute`,
//! `Path::join`), so the Linux PATH cases are only meaningful on a Unix host; they are
//! `#[cfg(unix)]`. The Windows and macOS cases build their expectations with the host's
//! `join`, so they hold on any host.

use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

use spotify_stats_lib::spotify_app::{plan, LaunchPlan};

fn env_of(pairs: &[(&str, &str)]) -> impl Fn(&str) -> Option<String> {
    let map: HashMap<String, String> = pairs
        .iter()
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect();
    move |k: &str| map.get(k).cloned()
}

fn files<P: AsRef<Path>>(paths: &[P]) -> impl Fn(&Path) -> bool {
    let set: HashSet<PathBuf> = paths.iter().map(|p| p.as_ref().to_path_buf()).collect();
    move |p: &Path| set.contains(p)
}

/// Every path `plan` asks about, in order, with `present` deciding the answers.
fn probes(os: &str, env: &dyn Fn(&str) -> Option<String>, present: &[&str]) -> Vec<PathBuf> {
    let asked = RefCell::new(Vec::new());
    let present = files(present);
    let _ = plan(os, env, &|p: &Path| {
        asked.borrow_mut().push(p.to_path_buf());
        present(p)
    });
    asked.into_inner()
}

const SYSTEM_FLATPAK: &str = "/var/lib/flatpak/exports/bin/com.spotify.Client";
const USER_FLATPAK: &str = "/home/me/.local/share/flatpak/exports/bin/com.spotify.Client";
const SNAP: &str = "/snap/bin/spotify";

fn win_installer(appdata: &str) -> PathBuf {
    Path::new(appdata).join("Spotify").join("Spotify.exe")
}

fn win_store(localappdata: &str) -> PathBuf {
    Path::new(localappdata)
        .join("Microsoft")
        .join("WindowsApps")
        .join("Spotify.exe")
}

// ---------------------------------------------------------------- Windows

#[test]
fn windows_paths_with_spaces_are_kept_whole() {
    let appdata = r"C:\Users\John Smith\AppData\Roaming";
    let local = r"C:\Users\John Smith\AppData\Local";
    let env = env_of(&[("APPDATA", appdata), ("LOCALAPPDATA", local)]);
    let p = plan("windows", &env, &files(&[win_installer(appdata)])).unwrap();
    assert_eq!(
        p,
        LaunchPlan {
            program: win_installer(appdata),
            args: vec!["--minimized"],
            via: "installer",
        }
    );
    assert!(p.program.to_str().unwrap().contains("John Smith"));
    let p = plan("windows", &env, &files(&[win_store(local)])).unwrap();
    assert_eq!((p.program, p.via), (win_store(local), "store"));
}

#[test]
fn windows_with_both_installs_prefers_the_installer() {
    let env = env_of(&[("APPDATA", r"C:\A"), ("LOCALAPPDATA", r"C:\L")]);
    let both = files(&[win_installer(r"C:\A"), win_store(r"C:\L")]);
    assert_eq!(plan("windows", &env, &both).unwrap().via, "installer");
    // Even when every path "exists", the order holds.
    assert_eq!(plan("windows", &env, &|_| true).unwrap().via, "installer");
}

#[test]
fn windows_empty_or_blank_variables_are_ignored() {
    for blank in ["", " ", "\t", "  \n"] {
        let env = env_of(&[("APPDATA", blank), ("LOCALAPPDATA", r"C:\L")]);
        // A blank APPDATA must not turn into the relative path "Spotify\Spotify.exe".
        let p = plan("windows", &env, &|_| true).unwrap();
        assert_eq!(
            (p.program, p.via),
            (win_store(r"C:\L"), "store"),
            "APPDATA={blank:?}"
        );

        let env = env_of(&[("APPDATA", blank), ("LOCALAPPDATA", blank)]);
        assert_eq!(plan("windows", &env, &|_| true), None, "both {blank:?}");
    }
    assert_eq!(plan("windows", &env_of(&[]), &|_| true), None);
}

#[test]
fn windows_probes_the_installer_then_the_store_aliases_only() {
    let env = env_of(&[("APPDATA", r"C:\A"), ("LOCALAPPDATA", r"C:\L")]);
    // The short Store alias, then the per-package one (it still works when the short alias
    // is turned off in Settings).
    let package = PathBuf::from(r"C:\L")
        .join("Microsoft")
        .join("WindowsApps")
        .join("SpotifyAB.SpotifyMusic_zpdnekdrzrea0")
        .join("Spotify.exe");
    assert_eq!(
        probes("windows", &env, &[]),
        vec![win_installer(r"C:\A"), win_store(r"C:\L"), package.clone()]
    );
    let p = plan("windows", &env, &|q: &Path| q == package).unwrap();
    assert_eq!((p.program, p.via), (package, "store"));
    // Found first time: the store alias isn't checked.
    let installer = win_installer(r"C:\A");
    assert_eq!(
        probes("windows", &env, &[installer.to_str().unwrap()]),
        vec![installer.clone()]
    );
}

#[test]
fn windows_env_values_only_change_which_file_is_checked() {
    // Quotes and shell metacharacters are taken literally (no shell is involved), and the
    // arguments never depend on the environment.
    let weird = r#"C:\x" & calc & "\--remote-debugging-port=9222"#;
    let env = env_of(&[("APPDATA", weird)]);
    let p = plan("windows", &env, &|_| true).unwrap();
    assert_eq!(p.program, win_installer(weird));
    assert_eq!(p.args, vec!["--minimized"]);
}

// ---------------------------------------------------------------- macOS

#[test]
fn macos_finds_the_app_in_either_applications_folder() {
    let open = |p: Option<LaunchPlan>| p.map(|p| (p.program, p.args, p.via));
    let expected = Some((
        PathBuf::from("/usr/bin/open"),
        vec!["-g", "-j", "-a", "Spotify"],
        "app",
    ));
    let home = env_of(&[("HOME", "/Users/me")]);
    // Only ~/Applications.
    assert_eq!(
        open(plan(
            "macos",
            &home,
            &files(&["/Users/me/Applications/Spotify.app"])
        )),
        expected
    );
    // Only /Applications, with or without HOME.
    for env in [
        env_of(&[("HOME", "/Users/me")]),
        env_of(&[]),
        env_of(&[("HOME", " ")]),
    ] {
        assert_eq!(
            open(plan("macos", &env, &files(&["/Applications/Spotify.app"]))),
            expected
        );
    }
    // ~/Applications can't be found without a HOME.
    for env in [
        env_of(&[]),
        env_of(&[("HOME", "")]),
        env_of(&[("HOME", "  ")]),
    ] {
        assert_eq!(
            plan(
                "macos",
                &env,
                &files(&["/Users/me/Applications/Spotify.app"])
            ),
            None
        );
    }
}

#[test]
fn macos_probes_system_then_user_applications() {
    let env = env_of(&[("HOME", "/Users/me")]);
    assert_eq!(
        probes("macos", &env, &[]),
        vec![
            PathBuf::from("/Applications/Spotify.app"),
            PathBuf::from("/Users/me/Applications/Spotify.app")
        ]
    );
    assert_eq!(
        probes("macos", &env, &["/Applications/Spotify.app"]),
        vec![PathBuf::from("/Applications/Spotify.app")]
    );
}

#[test]
fn macos_home_never_reaches_the_command_line() {
    let env = env_of(&[("HOME", "/Users/me; rm -rf ~")]);
    let p = plan("macos", &env, &|_| true).unwrap();
    assert_eq!(p.program, PathBuf::from("/usr/bin/open"));
    assert_eq!(p.args, vec!["-g", "-j", "-a", "Spotify"]);
}

// ---------------------------------------------------------------- Linux

#[cfg(unix)]
#[test]
fn linux_empty_and_relative_path_entries_are_never_used() {
    // An empty entry means "the working folder" to a shell; plan never searches it, nor
    // any other relative entry, even when a `spotify` is there.
    let decoys = [
        "spotify",
        "bin/spotify",
        "./bin/spotify",
        "~/bin/spotify",
        " /spotify",
    ];
    for path in [
        "",
        ":",
        "::",
        "bin",
        "./bin",
        "~/bin",
        " ",
        ":bin:./bin:~/bin:",
    ] {
        let env = env_of(&[("PATH", path)]);
        assert_eq!(plan("linux", &env, &files(&decoys)), None, "PATH={path:?}");
    }
    let env = env_of(&[("PATH", "::bin:/usr/bin:")]);
    let p = plan(
        "linux",
        &env,
        &files(&["spotify", "bin/spotify", "/usr/bin/spotify"]),
    )
    .unwrap();
    assert_eq!(
        (p.program, p.via),
        (PathBuf::from("/usr/bin/spotify"), "path")
    );
}

#[cfg(unix)]
#[test]
fn linux_relative_entries_are_not_even_probed() {
    let env = env_of(&[("PATH", ":bin:/usr/bin"), ("HOME", "/home/me")]);
    assert_eq!(
        probes("linux", &env, &[]),
        vec![
            PathBuf::from("/usr/bin/spotify"),
            PathBuf::from(SYSTEM_FLATPAK),
            PathBuf::from(USER_FLATPAK),
            PathBuf::from(SNAP),
        ]
    );
}

#[cfg(unix)]
#[test]
fn linux_quoted_path_entries_are_literal() {
    // A shell doesn't strip quotes from PATH entries either: `"/usr/bin"` is a relative
    // folder whose name starts with a quote, so it is skipped.
    let env = env_of(&[("PATH", "\"/usr/bin\"")]);
    assert_eq!(
        plan(
            "linux",
            &env,
            &files(&["\"/usr/bin\"/spotify", "/usr/bin/spotify"])
        ),
        None
    );
    // A quote in the middle of an absolute entry is just part of the name.
    let env = env_of(&[("PATH", "/opt/my \"apps\"/bin")]);
    let p = plan("linux", &env, &files(&["/opt/my \"apps\"/bin/spotify"])).unwrap();
    assert_eq!(p.program, PathBuf::from("/opt/my \"apps\"/bin/spotify"));
}

#[cfg(unix)]
#[test]
fn linux_dot_dot_and_trailing_slashes_in_absolute_entries() {
    // `..` in an absolute entry is fine (the kernel resolves it); the path is kept as given.
    let env = env_of(&[("PATH", "/opt/spotify/../../usr/bin")]);
    let candidate = "/opt/spotify/../../usr/bin/spotify";
    let p = plan("linux", &env, &files(&[candidate])).unwrap();
    assert_eq!(p.program, PathBuf::from(candidate));
    let env = env_of(&[("PATH", "/usr/bin/")]);
    let p = plan("linux", &env, &files(&["/usr/bin/spotify"])).unwrap();
    assert_eq!(p.program, PathBuf::from("/usr/bin/spotify"));
}

#[cfg(unix)]
#[test]
fn linux_first_path_match_wins_like_a_shell() {
    // A user folder early on the PATH shadows /usr/bin, as it would in a terminal.
    let env = env_of(&[("PATH", "/home/me/.local/bin:/usr/bin")]);
    let p = plan(
        "linux",
        &env,
        &files(&["/home/me/.local/bin/spotify", "/usr/bin/spotify"]),
    )
    .unwrap();
    assert_eq!(p.program, PathBuf::from("/home/me/.local/bin/spotify"));
}

#[cfg(unix)]
#[test]
fn linux_path_beats_flatpak_beats_snap() {
    let env = env_of(&[("PATH", "/usr/bin"), ("HOME", "/home/me")]);
    let all = ["/usr/bin/spotify", SYSTEM_FLATPAK, USER_FLATPAK, SNAP];
    assert_eq!(plan("linux", &env, &files(&all)).unwrap().via, "path");
    let p = plan("linux", &env, &files(&all[1..])).unwrap();
    assert_eq!(
        (p.program, p.via),
        (PathBuf::from(SYSTEM_FLATPAK), "flatpak")
    );
    let p = plan("linux", &env, &files(&[USER_FLATPAK, SNAP])).unwrap();
    assert_eq!((p.program, p.via), (PathBuf::from(USER_FLATPAK), "flatpak"));
    let p = plan("linux", &env, &files(&[SNAP])).unwrap();
    assert_eq!(
        (p.program, p.args, p.via),
        (PathBuf::from(SNAP), vec!["--minimized"], "snap")
    );
}

#[test]
fn linux_system_and_user_flatpak() {
    // Without a PATH or HOME only the fixed paths are possible.
    assert_eq!(
        plan("linux", &env_of(&[]), &files(&[SYSTEM_FLATPAK]))
            .unwrap()
            .program,
        PathBuf::from(SYSTEM_FLATPAK)
    );
    for env in [
        env_of(&[]),
        env_of(&[("HOME", "")]),
        env_of(&[("HOME", "   ")]),
    ] {
        assert_eq!(plan("linux", &env, &files(&[USER_FLATPAK])), None);
    }
    let env = env_of(&[("HOME", "/home/me")]);
    assert_eq!(
        plan("linux", &env, &files(&[USER_FLATPAK, SYSTEM_FLATPAK]))
            .unwrap()
            .program,
        PathBuf::from(SYSTEM_FLATPAK)
    );
    let p = plan("linux", &env, &files(&[USER_FLATPAK])).unwrap();
    assert_eq!(
        (p.program, p.args),
        (PathBuf::from(USER_FLATPAK), vec!["--minimized"])
    );
}

/// `plan` takes whatever `exists` says: a folder named `spotify` on the PATH counts as
/// installed if the check says so. The command passes `Path::exists`, which is true for
/// folders, so this is how the bug in `spotify_launch_ipc.rs` comes about.
#[cfg(unix)]
#[test]
fn linux_a_folder_named_spotify_counts_if_exists_says_so() {
    let root = std::env::temp_dir().join(format!("statsify-plan-dir-{}", std::process::id()));
    std::fs::create_dir_all(root.join("spotify")).unwrap();
    let env = env_of(&[("PATH", root.to_str().unwrap())]);
    let with_exists = plan("linux", &env, &|p: &Path| p.exists());
    let with_is_file = plan("linux", &env, &|p: &Path| p.is_file());
    std::fs::remove_dir_all(&root).ok();
    assert_eq!(with_exists.map(|p| p.program), Some(root.join("spotify")));
    // A file-and-executable check would skip it (the absolute Flatpak/Snap paths aside).
    assert!(with_is_file.is_none_or(|p| p.via != "path"));
}

/// Hardening: PATH entries must be absolute, but the folders taken from HOME (Linux user
/// Flatpak) and APPDATA / LOCALAPPDATA (Windows) are not checked, so a relative value makes
/// `plan` return a program relative to Statsify's working folder.
#[test]
fn base_folders_from_the_environment_must_be_absolute() {
    let home = env_of(&[("HOME", "me")]);
    let user_flatpak = Path::new("me").join(".local/share/flatpak/exports/bin/com.spotify.Client");
    assert_eq!(plan("linux", &home, &files(&[user_flatpak])), None);
    let win = env_of(&[("APPDATA", "Roaming"), ("LOCALAPPDATA", "Local")]);
    assert_eq!(plan("windows", &win, &|_| true), None);
}

// ---------------------------------------------------------------- everywhere

#[test]
fn unknown_platforms_get_nothing_and_probe_nothing() {
    let env = env_of(&[
        ("PATH", "/usr/bin"),
        ("HOME", "/home/me"),
        ("APPDATA", r"C:\A"),
    ]);
    for os in [
        "", "freebsd", "openbsd", "android", "ios", "Windows", "Linux", "darwin",
    ] {
        assert_eq!(plan(os, &env, &|_| true), None, "{os}");
        assert!(probes(os, &env, &[]).is_empty(), "{os}");
    }
}

#[test]
fn arguments_are_fixed_whatever_the_environment() {
    // Absolute for each OS, so they are used as folders, and full of shell syntax and flags.
    let unix = "/x; rm -rf / #`id` $(id) --remote-debugging-port=9222";
    let windows = r#"C:\x" & calc & " --remote-debugging-port=9222 %COMSPEC%"#;
    for os in ["windows", "macos", "linux"] {
        let nasty = if os == "windows" { windows } else { unix };
        let env = env_of(&[
            ("PATH", nasty),
            ("HOME", nasty),
            ("APPDATA", nasty),
            ("LOCALAPPDATA", nasty),
        ]);
        let p = plan(os, &env, &|_| true).unwrap();
        let allowed: &[&str] = if os == "macos" {
            &["-g", "-j", "-a", "Spotify"]
        } else {
            &["--minimized"]
        };
        assert_eq!(p.args, allowed, "{os}");
    }
}
