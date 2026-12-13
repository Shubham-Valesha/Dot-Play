mod artist;
mod audio_probe;
mod beat;
mod beat_engine;
mod credits;
mod desktop;
mod discord;
mod feed;
mod fsutil;
mod genre;
mod haptics;
mod import;
mod immersive;
mod library;
mod lyrics;
mod media_controls;
mod models;
mod moods;
mod playback;
mod player_server;
mod playlist;
mod queue_session;
mod recommendations;
mod remote;
mod scrobble;
mod search;
mod session;
mod shortcuts;
#[cfg(windows)]
mod smtc;
mod thumbnails;
mod tray;
mod updater;
mod ytmusic;

/// The flags every window's web view starts with on Windows. They are the web view
/// library's own defaults (which setting any flag replaces) plus `HardwareMediaKeyHandling`
/// off, so the keyboard's media keys and the system media panel belong to the app
/// (`smtc.rs`) instead of to the page inside the web view. Web views that share a data
/// folder must share these exactly, or Windows refuses to open the second one: the main
/// window gets them from `tauri.windows.conf.json`, every other window from
/// `same_webview_flags`.
pub(crate) const WEBVIEW2_ARGS: &str =
    "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,HardwareMediaKeyHandling --autoplay-policy=no-user-gesture-required";

/// Gives a window made in code the same web view flags as the main window (Windows only).
pub(crate) fn same_webview_flags<'a, R: tauri::Runtime, M: tauri::Manager<R>>(
    builder: tauri::WebviewWindowBuilder<'a, R, M>,
) -> tauri::WebviewWindowBuilder<'a, R, M> {
    if cfg!(windows) {
        builder.additional_browser_args(WEBVIEW2_ARGS)
    } else {
        builder
    }
}

use player_server::{start_player_server, PlayerServerState};
use session::SessionState;
use tauri::Manager;
#[cfg(not(debug_assertions))]
use tauri::{ipc::CapabilityBuilder, Url};

/// Mirrors capabilities/default.json (a test keeps them in sync).
#[cfg_attr(debug_assertions, allow(dead_code))]
const MAIN_WINDOW_PERMISSIONS: &[&str] = &[
    "core:default",
    "core:event:default",
    "core:window:allow-is-fullscreen",
    "core:window:allow-set-fullscreen",
    "core:window:allow-minimize",
    "allow-search-tracks",
    "allow-search-all",
    "allow-search-more",
    "allow-search-suggestions",
    "allow-open-login-window",
    "allow-get-auth-status",
    "allow-logout",
    "allow-get-home-feed",
    "allow-get-home-feed-continuation",
    "allow-get-playlist-details",
    "allow-get-artist",
    "allow-get-playlist-continuation",
    "allow-get-highres-thumbnails",
    "allow-get-user-profile",
    "allow-get-history",
    "allow-get-library-playlists",
    "allow-get-library-tab",
    "allow-record-playback",
    "allow-save-queue-session",
    "allow-get-queue-session",
    "allow-get-related-recommendations",
    "allow-get-song-album",
    "allow-get-song-credits",
    "allow-get-song",
    "allow-get-radio",
    "allow-notify-song",
    "allow-get-launch-at-login",
    "allow-set-launch-at-login",
    "allow-set-global-shortcuts",
    "allow-set-playlist-saved",
    "allow-set-artist-subscribed",
    "allow-edit-playlist",
    "allow-delete-playlist",
    "allow-move-playlist-song",
    "allow-get-mood-mix",
    "allow-get-for-you-mix",
    "allow-get-player-server-url",
    "allow-get-lyrics",
    "allow-get-lyrics-candidates",
    "allow-lyrics-providers",
    "allow-romanize-lyrics",
    "allow-translate-lyrics",
    "allow-perform-haptic",
    "allow-set-now-playing",
    "allow-discord-presence-available",
    "allow-set-discord-activity",
    "allow-stop-discord-presence",
    "allow-scrobble-status",
    "allow-lastfm-connect",
    "allow-lastfm-cancel-connect",
    "allow-lastfm-disconnect",
    "allow-listenbrainz-connect",
    "allow-listenbrainz-disconnect",
    "allow-scrobble-now-playing",
    "allow-scrobble-listen",
    "allow-get-now-playing",
    "allow-tray-media-control",
    "allow-get-like-status",
    "allow-rate-song",
    "allow-get-playlists-for-song",
    "allow-set-song-in-playlist",
    "allow-create-playlist",
    "allow-show-main-window",
    "allow-hide-tray-popover",
    "allow-get-pending-update",
    "allow-check-for-update",
    "allow-install-update",
    "allow-open-immersive",
    "allow-close-immersive",
    "allow-set-immersive-idle",
    "allow-list-immersive-displays",
    "allow-set-immersive-screens",
    "allow-set-immersive-display",
    "allow-leave-immersive-to-player",
    "allow-fetch-external-playlist",
    "allow-match-track",
    "allow-list-local-playlists",
    "allow-get-local-playlist",
    "allow-save-local-playlist",
    "allow-delete-local-playlist",
    "allow-get-remote-status",
    "allow-set-remote-enabled",
    "allow-answer-pair-request",
    "allow-forget-remote-device",
    "allow-set-remote-state",
    "allow-audio-tap-probe",
    "allow-beat-sync-start",
    "allow-beat-sync-stop",
    "allow-beat-sync-status",
];

/// Mirrors capabilities/aux-windows.json (a test keeps them in sync).
#[cfg_attr(debug_assertions, allow(dead_code))]
const AUX_WINDOW_PERMISSIONS: &[&str] = &[
    "core:default",
    "core:event:default",
    "allow-get-now-playing",
    "allow-tray-media-control",
    "allow-show-main-window",
    "allow-hide-tray-popover",
    "allow-open-immersive",
    "allow-close-immersive",
    "allow-set-immersive-idle",
    "allow-list-immersive-displays",
    "allow-set-immersive-screens",
    "allow-set-immersive-display",
    "allow-leave-immersive-to-player",
    "allow-get-lyrics",
    "allow-get-lyrics-candidates",
    "allow-lyrics-providers",
    "allow-romanize-lyrics",
    "allow-translate-lyrics",
    "allow-beat-sync-start",
    "allow-beat-sync-stop",
    "allow-beat-sync-status",
];

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let player_port = start_player_server();
    let local_app_port = if cfg!(debug_assertions) {
        None
    } else {
        Some(portpicker::pick_unused_port().expect("Failed to find an available localhost port"))
    };

    let builder = tauri::Builder::default()
        .manage(SessionState::default())
        .manage(PlayerServerState(player_port))
        .manage(media_controls::LastNowPlaying::default())
        .manage(updater::PendingUpdate::default())
        .manage(desktop::GlobalKeys::default())
        .manage(remote::RemoteHub::default());

    // Must be the first plugin: a second launch hands its arguments to the running app and
    // exits before any other plugin is set up. Opening the app again brings it back.
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
        // Autostart launches with --hidden: a second hidden launch (a session already
        // running, say) must not pop the window up.
        if args.iter().any(|arg| arg == "--hidden") {
            return;
        }
        tray::show_main(app);
    }));

    let builder = builder
        // Info and up only: the default (trace) logs every websocket frame and window event, to the
        // terminal, the log file and the web views, which slows the app down.
        .plugin(tauri_plugin_log::Builder::default().level(log::LevelFilter::Info).build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_notification::init())
        .plugin(desktop::window_state_plugin())
        .plugin(desktop::autostart_plugin());

    // global-hotkey speaks X11 only; on Wayland its keys would silently do nothing (and it
    // could keep the app from starting at all without XWayland). Media keys still arrive
    // through MPRIS, so the plugin is left out and Settings says why.
    let builder = if desktop::global_shortcuts_supported() {
        builder.plugin(desktop::global_shortcut_plugin())
    } else {
        builder
    };

    let builder = if let Some(port) = local_app_port {
        builder.plugin(
            tauri_plugin_localhost::Builder::new(port)
                .host("localhost")
                .on_request(|_, response| {
                    response.add_header("Referrer-Policy", "strict-origin-when-cross-origin");
                })
                .build(),
        )
    } else {
        builder
    };

    builder
        .setup(move |app| {
            media_controls::init(app.handle());

            #[cfg(debug_assertions)]
            let tray_url: Option<tauri::Url> = None;
            #[cfg(not(debug_assertions))]
            let mut tray_url: Option<tauri::Url> = None;

            #[cfg(not(debug_assertions))]
            if let Some(port) = local_app_port {
                let app_url: Url = format!("http://localhost:{port}")
                    .parse()
                    .map_err(|error| format!("Invalid local app URL: {error}"))?;

                // Same split as capabilities/*.json, which only cover the dev server: the main
                // window gets every command, the popover and immersive screens only what they use.
                let mut main_window = CapabilityBuilder::new("localhost-main")
                    .remote(app_url.to_string())
                    .local(false)
                    .window("main");
                for permission in MAIN_WINDOW_PERMISSIONS {
                    main_window = main_window.permission(*permission);
                }
                app.add_capability(main_window)?;

                let mut aux_windows = CapabilityBuilder::new("localhost-aux-windows")
                    .remote(app_url.to_string())
                    .local(false)
                    .window(tray::POPOVER_LABEL)
                    .window("immersive-*");
                for permission in AUX_WINDOW_PERMISSIONS {
                    aux_windows = aux_windows.permission(*permission);
                }
                app.add_capability(aux_windows)?;
                tray_url = Some(app_url.clone());

                app.get_webview_window("main")
                    .ok_or("Main window was not available")?
                    .navigate(app_url)?;
            }

            immersive::init(app.handle(), tray_url.clone());
            tray::init(app.handle(), tray_url)?;
            shortcuts::init(app.handle());
            updater::init(app.handle());

            // Autostart passes --hidden so the app starts in the tray/Omarchy bar rather
            // than throwing a window in front of the desktop at login.
            #[cfg(target_os = "linux")]
            if std::env::args().any(|arg| arg == "--hidden") {
                if let Some(window) = app.get_webview_window("main") {
                    let _ = window.hide();
                }
            }

            session::restore_saved_state(app);
            remote::init(app.handle());
            scrobble::init(app.handle());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            search::search_tracks,
            search::search_all,
            search::search_more,
            search::search_suggestions,
            session::open_login_window,
            session::get_auth_status,
            session::logout,
            feed::get_home_feed,
            moods::get_mood_mix,
            moods::get_for_you_mix,
            feed::get_home_feed_continuation,
            playlist::get_playlist_details,
            playlist::get_playlist_continuation,
            artist::get_artist,
            thumbnails::get_highres_thumbnails,
            session::get_user_profile,
            feed::get_history,
            feed::get_library_playlists,
            feed::get_library_tab,
            playback::record_playback,
            queue_session::save_queue_session,
            queue_session::get_queue_session,
            recommendations::get_related_recommendations,
            recommendations::get_song_album,
            credits::get_song_credits,
            recommendations::get_song,
            recommendations::get_radio,
            desktop::notify_song,
            desktop::get_launch_at_login,
            desktop::set_launch_at_login,
            desktop::set_global_shortcuts,
            library::set_playlist_saved,
            library::set_artist_subscribed,
            library::edit_playlist,
            library::delete_playlist,
            library::move_playlist_song,
            player_server::get_player_server_url,
            lyrics::get_lyrics,
            lyrics::get_lyrics_candidates,
            lyrics::lyrics_providers,
            genre::song_tags,
            lyrics::alternates::romanize_lyrics,
            lyrics::alternates::translate_lyrics,
            haptics::perform_haptic,
            media_controls::set_now_playing,
            discord::discord_presence_available,
            discord::set_discord_activity,
            discord::stop_discord_presence,
            scrobble::scrobble_status,
            scrobble::lastfm_connect,
            scrobble::lastfm_cancel_connect,
            scrobble::lastfm_disconnect,
            scrobble::listenbrainz_connect,
            scrobble::listenbrainz_disconnect,
            scrobble::scrobble_now_playing,
            scrobble::scrobble_listen,
            media_controls::get_now_playing,
            media_controls::tray_media_control,
            library::get_like_status,
            library::rate_song,
            library::get_playlists_for_song,
            library::set_song_in_playlist,
            library::create_playlist,
            tray::show_main_window,
            tray::hide_tray_popover,
            updater::get_pending_update,
            updater::check_for_update,
            updater::install_update,
            immersive::open_immersive,
            immersive::close_immersive,
            immersive::set_immersive_idle,
            immersive::list_immersive_displays,
            immersive::set_immersive_screens,
            immersive::set_immersive_display,
            immersive::leave_immersive_to_player,
            import::fetch_external_playlist,
            import::match_track,
            import::list_local_playlists,
            import::get_local_playlist,
            import::save_local_playlist,
            import::delete_local_playlist,
            remote::get_remote_status,
            remote::set_remote_enabled,
            remote::answer_pair_request,
            remote::forget_remote_device,
            remote::set_remote_state,
            audio_probe::audio_tap_probe,
            beat_engine::beat_sync_start,
            beat_engine::beat_sync_stop,
            beat_engine::beat_sync_status
        ])
        // Closing the main window keeps the music playing; the menu bar icon controls it.
        // Quit from the tray menu or with Cmd+Q.
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit) {
                tray::prepare_exit(app);
                beat_engine::stop();
            }
            // Clicking the Dock icon brings the hidden window back.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = event {
                tray::show_main(app);
            }
            #[cfg(not(target_os = "macos"))]
            let _ = (app, event);
        });
}

#[cfg(test)]
mod tests {
    use super::{AUX_WINDOW_PERMISSIONS, MAIN_WINDOW_PERMISSIONS, WEBVIEW2_ARGS};

    fn config(file: &str) -> serde_json::Value {
        let path = format!("{}/{file}", env!("CARGO_MANIFEST_DIR"));
        serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
    }

    /// The Windows config repeats the main window (a platform config replaces the whole
    /// list) to add the web view flags. The copy must not drift from the original.
    #[test]
    fn the_windows_main_window_is_the_same_window_with_the_shared_flags() {
        let base = config("tauri.conf.json")["app"]["windows"].clone();
        let mut windows = config("tauri.windows.conf.json")["app"]["windows"].clone();
        assert_eq!(windows.as_array().map(Vec::len), Some(1));
        let flags = windows[0].as_object_mut().unwrap().remove("additionalBrowserArgs");
        assert_eq!(flags.as_ref().and_then(|f| f.as_str()), Some(WEBVIEW2_ARGS));
        assert_eq!(windows, base);
    }

    #[test]
    fn the_web_view_flags_keep_autoplay_and_the_library_defaults() {
        for part in ["msWebOOUI", "msPdfOOUI", "msSmartScreenProtection", "HardwareMediaKeyHandling", "--autoplay-policy=no-user-gesture-required"] {
            assert!(WEBVIEW2_ARGS.contains(part), "missing {part}");
        }
    }

    fn permissions_in(file: &str) -> Vec<String> {
        let path = format!("{}/capabilities/{file}", env!("CARGO_MANIFEST_DIR"));
        let json: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        json["permissions"].as_array().unwrap().iter().map(|p| p.as_str().unwrap().to_string()).collect()
    }

    #[test]
    fn release_capabilities_match_the_dev_files() {
        assert_eq!(permissions_in("default.json"), MAIN_WINDOW_PERMISSIONS);
        assert_eq!(permissions_in("aux-windows.json"), AUX_WINDOW_PERMISSIONS);
        assert!(!MAIN_WINDOW_PERMISSIONS.contains(&"allow-save-session"));
    }
}
