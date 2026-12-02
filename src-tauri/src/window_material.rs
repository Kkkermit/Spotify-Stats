//! The material Windows draws behind the see-through window: Mica, Acrylic or none
//! (`window_set_material`), kept drawn while another window is the active one.
//!
//! - **Inactive windows.** Mica and Acrylic are DWM system backdrops (`DWMWA_SYSTEMBACKDROP_TYPE`
//!   on Windows 11 22H2 and later). DWM draws them only while the window's frame is drawn active
//!   and paints a flat, dark colour otherwise, so clicking another app or another monitor would
//!   turn the window into a dark slab. While a material is on, a window subclass passes the real
//!   deactivation on (tao's focus events and `is_focused` stay true) and then has the frame drawn
//!   active again, which is what DWM keys the backdrop on. The one visible cost: the thin window
//!   border and shadow keep their active look. The UI never switches materials on focus.
//! - **Switching.** Each material's mechanism is removed before another is applied, in the same
//!   main-thread task. window-vibrancy uses a different one per Windows build (an accent policy
//!   for Acrylic on Windows 10, an undocumented attribute for Mica on 21H2), and Tauri's
//!   `set_effects` doesn't remove one before applying the next, so effects would stack (a
//!   blur-behind accent under Acrylic is dark, and flickers whenever windows move).
//! - **Re-asserting.** After the events where Windows might drop a backdrop (focus back, a move or
//!   resize settling, full screen left, restore), the UI asks again with `reassert`: the backdrop
//!   Windows reports is compared with the one wanted and applied again only if they differ, and the
//!   frame is drawn active again if the window isn't. Nothing changes on screen when all is well.
//!
//! On macOS and Linux the command does nothing (the UI hides the setting there).

use std::sync::Mutex;

use serde::Deserialize;
use tauri::{Runtime, State, WebviewWindow};

/// The material behind the window, as the UI names it (`DesktopEffect` in `app/lib/platform.ts`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Material {
    /// "Clear": nothing behind the see-through page but the desktop itself.
    #[serde(rename = "none")]
    Clear,
    Acrylic,
    Mica,
}

/// Which mechanism to remove before applying the wanted material.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Remove {
    Nothing,
    Only(Material),
    /// What was applied is unknown (the first request): remove every mechanism.
    All,
}

/// What one request does to the window, decided from what was applied before it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Plan {
    pub wanted: Material,
    pub remove: Remove,
    /// Apply `wanted` (it isn't there yet).
    pub apply: bool,
    /// Compare what Windows draws with `wanted` and apply it again only if they differ.
    pub verify: bool,
    /// Keep the frame drawn active while the window isn't, so the material stays drawn.
    pub keep_active: bool,
}

/// The steps for a request: `applied` is what the last request set (None before the first).
pub fn plan(applied: Option<Material>, wanted: Material, reassert: bool) -> Plan {
    let has_material = wanted != Material::Clear;
    let (remove, apply, verify) = match applied {
        Some(previous) if previous == wanted => (Remove::Nothing, false, reassert && has_material),
        Some(Material::Clear) => (Remove::Nothing, has_material, false),
        Some(previous) => (Remove::Only(previous), has_material, false),
        None => (Remove::All, has_material, false),
    };
    Plan {
        wanted,
        remove,
        apply,
        verify,
        keep_active: has_material,
    }
}

/// The material the last request set, so the next one knows what to remove.
#[derive(Default)]
pub struct MaterialState {
    applied: Mutex<Option<Material>>,
}

/// Set the window's material, or (`reassert`) make sure the one set is still drawn.
#[tauri::command]
pub fn window_set_material<R: Runtime>(
    window: WebviewWindow<R>,
    state: State<'_, MaterialState>,
    material: Material,
    reassert: bool,
) -> Result<(), String> {
    let plan = {
        // A panic elsewhere can't leave this in a state worth refusing over.
        let mut applied = state.applied.lock().unwrap_or_else(|e| e.into_inner());
        let plan = plan(*applied, material, reassert);
        *applied = Some(material);
        plan
    };
    carry_out(&window, plan)
}

#[cfg(not(windows))]
fn carry_out<R: Runtime>(_window: &WebviewWindow<R>, _plan: Plan) -> Result<(), String> {
    Ok(())
}

#[cfg(windows)]
fn carry_out<R: Runtime>(window: &WebviewWindow<R>, plan: Plan) -> Result<(), String> {
    // Window calls and the subclass belong to the thread that owns the window.
    let target = window.clone();
    window
        .run_on_main_thread(move || native::carry_out(&target, plan))
        .map_err(|e| format!("Couldn't change the window material: {e}"))
}

#[cfg(windows)]
mod native {
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::OnceLock;

    use tauri::{Runtime, WebviewWindow};
    use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, S_OK, WPARAM};
    use windows_sys::Win32::Graphics::Dwm::{
        DwmGetWindowAttribute, DWMSBT_MAINWINDOW, DWMSBT_TRANSIENTWINDOW,
        DWMWA_SYSTEMBACKDROP_TYPE, DWM_SYSTEMBACKDROP_TYPE,
    };
    use windows_sys::Win32::UI::Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        DefWindowProcW, GetForegroundWindow, RegisterWindowMessageA, WM_NCACTIVATE, WM_NCDESTROY,
    };

    use super::{Material, Plan, Remove};

    /// A material is on: keep the frame drawn active while the window isn't.
    static KEEP_ACTIVE: AtomicBool = AtomicBool::new(false);
    /// Identifies this subclass on the window ("Stat").
    const SUBCLASS_ID: usize = 0x5374_6174;

    pub fn carry_out<R: Runtime>(window: &WebviewWindow<R>, plan: Plan) {
        let Ok(handle) = window.hwnd() else {
            return;
        };
        let hwnd = handle.0 as HWND;
        match plan.remove {
            Remove::Nothing => {}
            Remove::Only(material) => remove(window, material),
            Remove::All => {
                // The accent policy too: nothing should be stacked under the new material.
                let _ = window_vibrancy::clear_blur(window);
                remove(window, Material::Acrylic);
                remove(window, Material::Mica);
            }
        }
        if plan.apply || (plan.verify && !drawn(hwnd, plan.wanted)) {
            apply(window, plan.wanted);
        }
        keep_active(hwnd, plan.keep_active);
    }

    fn apply<R: Runtime>(window: &WebviewWindow<R>, material: Material) {
        // Unsupported on this Windows version: the page stays see-through without a material.
        let _ = match material {
            Material::Clear => Ok(()),
            Material::Acrylic => window_vibrancy::apply_acrylic(window, None),
            Material::Mica => window_vibrancy::apply_mica(window, None),
        };
    }

    fn remove<R: Runtime>(window: &WebviewWindow<R>, material: Material) {
        let _ = match material {
            Material::Clear => Ok(()),
            Material::Acrylic => window_vibrancy::clear_acrylic(window),
            Material::Mica => window_vibrancy::clear_mica(window),
        };
    }

    /// Whether DWM reports the wanted backdrop. False when it can't say (builds before 22H2,
    /// which use other mechanisms), so the material is applied again: doing so is harmless.
    fn drawn(hwnd: HWND, material: Material) -> bool {
        let expected = match material {
            Material::Clear => return true,
            Material::Acrylic => DWMSBT_TRANSIENTWINDOW,
            Material::Mica => DWMSBT_MAINWINDOW,
        };
        let mut value: DWM_SYSTEMBACKDROP_TYPE = 0;
        // SAFETY: `value` is a live i32 and the size passed is its size.
        let result = unsafe {
            DwmGetWindowAttribute(
                hwnd,
                DWMWA_SYSTEMBACKDROP_TYPE as u32,
                &mut value as *mut DWM_SYSTEMBACKDROP_TYPE as *mut _,
                std::mem::size_of::<DWM_SYSTEMBACKDROP_TYPE>() as u32,
            )
        };
        result == S_OK && value == expected
    }

    fn is_foreground(hwnd: HWND) -> bool {
        // SAFETY: no arguments; returns a handle or null.
        unsafe { GetForegroundWindow() == hwnd }
    }

    /// Turn keeping the frame drawn active on or off, and draw the frame as it should look now
    /// if the window isn't the active one.
    fn keep_active(hwnd: HWND, on: bool) {
        // SAFETY: called on the window's own thread (run_on_main_thread). Installing the same
        // procedure with the same id again only updates its data, so this is idempotent.
        unsafe { SetWindowSubclass(hwnd, Some(subclass), SUBCLASS_ID, 0) };
        let was = KEEP_ACTIVE.swap(on, Ordering::SeqCst);
        if (on || was) && !is_foreground(hwnd) {
            // SAFETY: WM_NCACTIVATE only changes how the frame is drawn; it activates nothing.
            unsafe { DefWindowProcW(hwnd, WM_NCACTIVATE, WPARAM::from(on), 0) };
        }
    }

    /// The message tao sends a window to apply a theme. Its handler redraws the frame inactive
    /// when the window isn't active (tao's dark_mode.rs), bypassing this subclass.
    fn tao_theme_message() -> u32 {
        static ID: OnceLock<u32> = OnceLock::new();
        // SAFETY: a NUL-terminated ASCII string; the same name always gives the same id.
        *ID.get_or_init(|| unsafe { RegisterWindowMessageA(c"Tao::ChangeTheme".as_ptr().cast()) })
    }

    unsafe extern "system" fn subclass(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
        id: usize,
        _data: usize,
    ) -> LRESULT {
        let keep = KEEP_ACTIVE.load(Ordering::SeqCst);
        if msg == WM_NCACTIVATE && wparam == 0 && keep {
            // tao handles the real deactivation (focus events, is_focused)...
            DefSubclassProc(hwnd, msg, wparam, lparam);
            // ...and the frame is drawn active again, which keeps DWM drawing the backdrop.
            // Returning TRUE lets the deactivation proceed.
            return DefWindowProcW(hwnd, WM_NCACTIVATE, 1, 0);
        }
        if msg == WM_NCDESTROY {
            RemoveWindowSubclass(hwnd, Some(subclass), id);
        }
        let result = DefSubclassProc(hwnd, msg, wparam, lparam);
        if msg == tao_theme_message() && keep && !is_foreground(hwnd) {
            DefWindowProcW(hwnd, WM_NCACTIVATE, 1, 0);
        }
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use Material::*;

    const ALL: [Material; 3] = [Clear, Acrylic, Mica];

    #[test]
    fn the_first_request_removes_every_mechanism_and_applies_the_material() {
        for wanted in ALL {
            for reassert in [false, true] {
                let p = plan(None, wanted, reassert);
                assert_eq!(p.remove, Remove::All);
                assert_eq!(p.apply, wanted != Clear);
                assert!(!p.verify, "nothing to verify before anything was applied");
                assert_eq!(p.keep_active, wanted != Clear);
            }
        }
    }

    #[test]
    fn switching_removes_the_previous_material_before_applying_the_next() {
        assert_eq!(
            plan(Some(Acrylic), Mica, false),
            Plan {
                wanted: Mica,
                remove: Remove::Only(Acrylic),
                apply: true,
                verify: false,
                keep_active: true
            }
        );
        assert_eq!(plan(Some(Mica), Acrylic, false).remove, Remove::Only(Mica));
        // Turning the material off removes it and stops keeping the frame active.
        let off = plan(Some(Acrylic), Clear, false);
        assert_eq!(
            (off.remove, off.apply, off.keep_active),
            (Remove::Only(Acrylic), false, false)
        );
        // From Clear there is nothing to remove.
        let on = plan(Some(Clear), Mica, false);
        assert_eq!(
            (on.remove, on.apply, on.keep_active),
            (Remove::Nothing, true, true)
        );
    }

    #[test]
    fn the_same_material_again_changes_nothing_unless_reasserted() {
        for material in ALL {
            let again = plan(Some(material), material, false);
            assert_eq!(
                (again.remove, again.apply, again.verify),
                (Remove::Nothing, false, false)
            );
            let reasserted = plan(Some(material), material, true);
            assert_eq!(reasserted.remove, Remove::Nothing);
            assert!(
                !reasserted.apply,
                "a reassert never removes or blindly re-applies"
            );
            assert_eq!(reasserted.verify, material != Clear);
            assert_eq!(reasserted.keep_active, material != Clear);
        }
    }

    #[test]
    fn a_material_is_never_removed_and_applied_in_the_same_request_when_it_stays() {
        for previous in ALL {
            for wanted in ALL {
                for reassert in [false, true] {
                    let p = plan(Some(previous), wanted, reassert);
                    if previous == wanted {
                        assert_eq!(p.remove, Remove::Nothing, "{previous:?} → {wanted:?}");
                    }
                    assert_ne!(p.remove, Remove::Only(Clear));
                    assert_ne!(p.remove, Remove::Only(wanted), "{previous:?} → {wanted:?}");
                }
            }
        }
    }

    #[test]
    fn materials_are_read_by_the_names_the_ui_sends() {
        let read = |s: &str| serde_json::from_str::<Material>(s);
        assert_eq!(read("\"none\"").unwrap(), Clear);
        assert_eq!(read("\"acrylic\"").unwrap(), Acrylic);
        assert_eq!(read("\"mica\"").unwrap(), Mica);
        for bad in [
            "\"blur\"",
            "\"Clear\"",
            "\"clear\"",
            "\"tabbed\"",
            "1",
            "null",
        ] {
            assert!(read(bad).is_err(), "{bad} should be refused");
        }
    }
}
