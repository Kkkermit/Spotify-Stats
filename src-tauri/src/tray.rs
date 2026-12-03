//! System tray icon: show the window and control playback without opening it.
//! Playback actions are forwarded to the UI as `tray-action` events, which call the
//! Spotify Web API with the signed-in session.

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Runtime};

const TRAY_ID: &str = "main";

pub fn create(app: &AppHandle) -> tauri::Result<()> {
    let show = MenuItem::with_id(app, "show", "Open Statsify", true, None::<&str>)?;
    let play_pause = MenuItem::with_id(app, "play-pause", "Play / Pause", true, None::<&str>)?;
    let next = MenuItem::with_id(app, "next", "Next track", true, None::<&str>)?;
    let previous = MenuItem::with_id(app, "previous", "Previous track", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let separator_a = PredefinedMenuItem::separator(app)?;
    let separator_b = PredefinedMenuItem::separator(app)?;

    let menu = Menu::with_items(
        app,
        &[
            &show,
            &separator_a,
            &play_pause,
            &next,
            &previous,
            &separator_b,
            &quit,
        ],
    )?;

    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip("Statsify")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "show" => crate::show_main_window(app),
            "quit" => app.exit(0),
            action => {
                let _ = app.emit("tray-action", action.to_string());
            }
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                crate::show_main_window(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }

    builder.build(app)?;
    Ok(())
}

/// Longest tooltip, in UTF-16 code units.
const MAX_TOOLTIP: usize = 120;

/// `text` cut to MAX_TOOLTIP UTF-16 code units, between characters (never half a surrogate pair).
/// Windows holds a tray tooltip in 128 units, ending NUL included, so counting characters isn't
/// enough: a name full of emoji (two units each) would overflow it.
fn clip_tooltip(text: &str) -> String {
    let mut units = 0;
    text.chars()
        .take_while(|c| {
            units += c.len_utf16();
            units <= MAX_TOOLTIP
        })
        .collect()
}

/// Show the current track in the tray tooltip.
#[tauri::command]
pub fn set_tray_tooltip<R: Runtime>(app: AppHandle<R>, text: String) {
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let _ = tray.set_tooltip(Some(clip_tooltip(&text)));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tooltips_fit_windows_with_room_for_the_terminating_nul() {
        assert_eq!(clip_tooltip("Song · Artist"), "Song · Artist");
        let plain = "a".repeat(300);
        assert_eq!(clip_tooltip(&plain).encode_utf16().count(), MAX_TOOLTIP);
        // 🎵 is two UTF-16 units: 100 of them are 200 units, far past Windows' 128.
        let emoji = clip_tooltip(&"🎵".repeat(100));
        assert_eq!(emoji.encode_utf16().count(), MAX_TOOLTIP);
        assert_eq!(emoji.chars().count(), MAX_TOOLTIP / 2);
        // Never half a pair: one unit short of a whole emoji leaves it out.
        let odd = clip_tooltip(&format!("a{}", "🎵".repeat(100)));
        assert_eq!(odd.encode_utf16().count(), MAX_TOOLTIP - 1);
        // At the edge: an emoji that ends exactly on the limit stays, one past it goes.
        let fits = format!("{}🎵", "a".repeat(MAX_TOOLTIP - 2));
        assert_eq!(clip_tooltip(&fits), fits);
        let over = format!("{}🎵", "a".repeat(MAX_TOOLTIP - 1));
        assert_eq!(clip_tooltip(&over), "a".repeat(MAX_TOOLTIP - 1));
        // Units, not bytes: "€" is three bytes but one unit.
        assert_eq!(clip_tooltip(&"€".repeat(200)), "€".repeat(MAX_TOOLTIP));
        assert_eq!(clip_tooltip(""), "");
    }
}
