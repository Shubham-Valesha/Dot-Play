//! Desktop manners: the window remembers where it was, a song can announce itself, the app
//! can open at login, and playback keys can work while another app is in front.

use crate::media_controls::{emit_action, MediaControlAction};
use tauri::plugin::TauriPlugin;
use std::sync::Mutex;
use tauri::{AppHandle, Manager, Runtime, State, Wry};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_window_state::StateFlags;

/// The label Tauri gives the app's one main window.
const MAIN_WINDOW: &str = "main";

/// Remembers the main window's size and position between launches. Only those: whether it
/// was hidden or full screen is not restored, so the app always opens as a visible window.
/// The sign-in, menu-bar and immersive windows place themselves and are left alone.
pub(crate) fn window_state_plugin<R: Runtime>() -> TauriPlugin<R> {
    tauri_plugin_window_state::Builder::default()
        .with_state_flags(StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED)
        .with_filter(|label| label == MAIN_WINDOW)
        .build()
}

/// Opens the app at login when the listener asks for it (a Launch Agent on the Mac, a
/// `.desktop` file in `~/.config/autostart` on Linux). On Linux it starts hidden, in the tray
/// and the Omarchy bar, instead of covering the desktop right after login.
pub(crate) fn autostart_plugin<R: Runtime>() -> TauriPlugin<R> {
    #[cfg(target_os = "linux")]
    let args = Some(vec!["--hidden"]);
    #[cfg(not(target_os = "linux"))]
    let args = None;
    tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, args)
}

/// Whether system-wide keys can be registered here. `global-hotkey` only knows X11: under
/// Wayland its grabs never see keys pressed in native windows, and on a session without
/// XWayland it cannot even start. Media keys do not use it (they come through MPRIS).
pub(crate) fn global_shortcuts_supported() -> bool {
    #[cfg(target_os = "linux")]
    {
        std::env::var_os("WAYLAND_DISPLAY").is_none() && std::env::var_os("DISPLAY").is_some()
    }
    #[cfg(not(target_os = "linux"))]
    {
        true
    }
}

#[tauri::command]
pub(crate) fn get_launch_at_login(app: AppHandle) -> bool {
    app.autolaunch().is_enabled().unwrap_or(false)
}

#[tauri::command]
pub(crate) fn set_launch_at_login(app: AppHandle, enabled: bool) -> Result<(), String> {
    let launcher = app.autolaunch();
    if launcher.is_enabled().unwrap_or(false) == enabled {
        return Ok(());
    }
    let changed = if enabled { launcher.enable() } else { launcher.disable() };
    changed.map_err(|e| format!("Couldn't change opening at login: {e}"))
}

/// What the system-wide keys do, in the order the app sends its chosen keys.
const GLOBAL_ACTIONS: [MediaControlAction; 3] =
    [MediaControlAction::Toggle, MediaControlAction::Next, MediaControlAction::Previous];

/// The keys when the listener has chosen none: Control and Option (Alt) with Space, N and P.
/// The letters match the app's own N and P.
const DEFAULT_GLOBAL_KEYS: [&str; 3] = ["Control+Alt+Space", "Control+Alt+KeyN", "Control+Alt+KeyP"];

/// The system-wide keys held right now, each with what it does.
#[derive(Default)]
pub(crate) struct GlobalKeys(Mutex<Vec<(Shortcut, MediaControlAction)>>);

/// Turns the chosen keys ("Control+Alt+Space"; "" for an action left without one) into
/// shortcuts. A key needs Control, Option/Alt or Command with it: a bare key, or one with
/// only Shift, would be taken from every other app's typing.
fn chosen_shortcuts(keys: Option<Vec<String>>) -> Result<Vec<(Shortcut, MediaControlAction)>, String> {
    let keys = keys.unwrap_or_else(|| DEFAULT_GLOBAL_KEYS.iter().map(|key| key.to_string()).collect());
    if keys.len() != GLOBAL_ACTIONS.len() {
        return Err("Couldn't read the chosen shortcuts.".to_string());
    }
    let mut chosen: Vec<(Shortcut, MediaControlAction)> = Vec::new();
    for (key, action) in keys.iter().zip(GLOBAL_ACTIONS) {
        let key = key.trim();
        if key.is_empty() {
            continue;
        }
        let shortcut: Shortcut = key.parse().map_err(|_| format!("{key} can't be used as a system-wide shortcut."))?;
        if !shortcut.mods.intersects(Modifiers::CONTROL | Modifiers::ALT | Modifiers::SUPER) {
            return Err("A system-wide shortcut needs Control, Option/Alt or Command with the key.".to_string());
        }
        if chosen.iter().any(|(other, _)| *other == shortcut) {
            return Err("Two system-wide shortcuts use the same keys.".to_string());
        }
        chosen.push((shortcut, action));
    }
    Ok(chosen)
}

/// System-wide keys drive playback through the same path as the keyboard's media keys.
/// Nothing is registered until the listener turns them on.
pub(crate) fn global_shortcut_plugin() -> TauriPlugin<Wry> {
    tauri_plugin_global_shortcut::Builder::new()
        .with_handler(|app, shortcut, event| {
            if event.state() != ShortcutState::Pressed {
                return;
            }
            let action = app
                .state::<GlobalKeys>()
                .0
                .lock()
                .ok()
                .and_then(|held| held.iter().find(|(key, _)| key == shortcut).map(|(_, action)| action.clone()));
            if let Some(action) = action {
                emit_action(app, action);
            }
        })
        .build()
}

/// Takes or gives back the system-wide keys: the listener's chosen ones, or the usual three.
/// If another app already holds one of them, none are kept and the listener is told.
#[tauri::command]
pub(crate) fn set_global_shortcuts(
    app: AppHandle,
    held: State<'_, GlobalKeys>,
    enabled: bool,
    keys: Option<Vec<String>>,
) -> Result<(), String> {
    if !global_shortcuts_supported() {
        // The global-shortcut plugin is not registered here (see `run`), so return before
        // asking for it. Turning them off is always fine; there is nothing to release.
        if !enabled {
            held.0.lock().map_err(|_| "Couldn't change the shortcuts.".to_string())?.clear();
            return Ok(());
        }
        return Err("System-wide keys aren't available under Wayland. Use the media keys or Omarchy's media widget instead.".to_string());
    }
    let chosen = if enabled { chosen_shortcuts(keys)? } else { Vec::new() };
    let registry = app.global_shortcut();
    let _ = registry.unregister_all();
    let mut held = held.0.lock().map_err(|_| "Couldn't change the shortcuts.".to_string())?;
    held.clear();
    for (shortcut, _) in &chosen {
        if let Err(e) = registry.register(*shortcut) {
            log::warn!("global shortcut {shortcut:?} not registered: {e}");
            let _ = registry.unregister_all();
            return Err("Another app is already using one of these shortcuts.".to_string());
        }
    }
    *held = chosen;
    Ok(())
}

/// The longest title or artist a notification shows.
const MAX_NOTIFICATION_TEXT: usize = 120;

/// One line of a notification: trimmed, and cut short with an ellipsis when very long.
fn notification_line(text: &str) -> String {
    let text = text.trim();
    if text.chars().count() <= MAX_NOTIFICATION_TEXT {
        return text.to_string();
    }
    let cut: String = text.chars().take(MAX_NOTIFICATION_TEXT - 1).collect();
    format!("{}…", cut.trim_end())
}

/// Shows a system notification for the song that just started. The app asks for this only
/// when the listener turned notifications on and the window is not in front.
#[tauri::command]
pub(crate) fn notify_song(app: AppHandle, title: String, artist: String) -> Result<(), String> {
    let title = notification_line(&title);
    if title.is_empty() {
        return Err("No song to announce".to_string());
    }
    let mut notification = app.notification().builder().title(title);
    let artist = notification_line(&artist);
    if !artist.is_empty() {
        notification = notification.body(artist);
    }
    notification.show().map_err(|e| format!("Couldn't show the notification: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_usual_keys_each_do_something_different() {
        let chosen = chosen_shortcuts(None).expect("the default keys");
        let mut actions: Vec<String> = chosen.iter().map(|(_, action)| format!("{action:?}")).collect();
        actions.sort();
        actions.dedup();
        assert_eq!(actions.len(), GLOBAL_ACTIONS.len());
        let mut keys: Vec<String> = chosen.iter().map(|(key, _)| format!("{key:?}")).collect();
        keys.sort();
        keys.dedup();
        assert_eq!(keys.len(), GLOBAL_ACTIONS.len());
    }

    #[test]
    fn chosen_keys_are_read_and_an_empty_one_is_left_out() {
        let keys = vec!["Command+Shift+KeyJ".to_string(), String::new(), "Control+Alt+ArrowLeft".to_string()];
        let chosen = chosen_shortcuts(Some(keys)).expect("valid keys");
        let actions: Vec<String> = chosen.iter().map(|(_, action)| format!("{action:?}")).collect();
        assert_eq!(actions, ["Toggle", "Previous"]);
    }

    #[test]
    fn keys_that_would_break_typing_or_clash_are_refused() {
        let keys = |a: &str, b: &str, c: &str| Some(vec![a.to_string(), b.to_string(), c.to_string()]);
        assert!(chosen_shortcuts(keys("Space", "", "")).is_err());
        assert!(chosen_shortcuts(keys("Shift+KeyN", "", "")).is_err());
        assert!(chosen_shortcuts(keys("Control+Alt+KeyN", "Alt+Control+KeyN", "")).is_err());
        assert!(chosen_shortcuts(keys("Control+Alt+Nonsense", "", "")).is_err());
        assert!(chosen_shortcuts(Some(vec!["Control+Alt+KeyN".to_string()])).is_err());
    }

    #[test]
    fn short_lines_are_only_trimmed() {
        assert_eq!(notification_line("  One More Time "), "One More Time");
        assert_eq!(notification_line("   "), "");
    }

    #[test]
    fn long_lines_are_cut_with_an_ellipsis() {
        let line = notification_line(&"é".repeat(300));
        assert_eq!(line.chars().count(), MAX_NOTIFICATION_TEXT);
        assert!(line.ends_with('…'));
    }
}
