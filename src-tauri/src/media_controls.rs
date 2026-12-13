//! System media controls.
//!
//! Publishes the current track to macOS Now Playing (Control Center, the lock
//! screen, the menu-bar media widget) and turns media keys, AirPods and
//! Control Center buttons into `media-control` events for the frontend, which
//! stays the single owner of playback.

use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, State};

/// Event emitted to the frontend when the user presses a system media control.
pub const MEDIA_CONTROL_EVENT: &str = "media-control";
/// Event sent to the menu bar popover and the immersive windows whenever the current track
/// or its state changes.
pub const NOW_PLAYING_EVENT: &str = "now-playing";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NowPlayingInfo {
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    /// Seconds. Zero or less while the player has not reported a duration yet.
    pub duration: f64,
    /// Seconds. macOS extrapolates from this and the playback rate, so it only
    /// needs resending on play/pause, seeks and track changes.
    pub position: f64,
    pub is_playing: bool,
    /// Playback speed while playing (1.0 = normal); older senders leave it out.
    #[serde(default)]
    pub rate: Option<f64>,
    pub artwork_url: Option<String>,
    /// Lets the menu bar popover look up lyrics for the track.
    #[serde(default)]
    pub video_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "action", rename_all = "camelCase")]
pub enum MediaControlAction {
    Play,
    Pause,
    Toggle,
    Next,
    Previous,
    Seek { position: f64 },
}

/// The last published track, for the menu bar popover. `updated_at_ms` is when `position`
/// was sampled, so the popover can extrapolate progress the same way macOS does.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NowPlayingSnapshot {
    #[serde(flatten)]
    pub info: NowPlayingInfo,
    pub updated_at_ms: u64,
}

#[derive(Default)]
pub struct LastNowPlaying(pub Mutex<Option<NowPlayingSnapshot>>);

/// Registers the remote command handlers. Must run on the main thread.
pub fn init(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    macos::register_remote_commands(app);
    #[cfg(windows)]
    crate::smtc::register(app);
    #[cfg(target_os = "linux")]
    linux::init(app);
    #[cfg(not(any(target_os = "macos", windows, target_os = "linux")))]
    let _ = app;
}

/// Publishes `info` as the system's Now Playing item, or clears it when `None`.
#[tauri::command]
pub async fn set_now_playing(app: AppHandle, info: Option<NowPlayingInfo>) -> Result<(), String> {
    let snapshot = info.clone().map(|info| NowPlayingSnapshot {
        info,
        updated_at_ms: SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0),
    });
    *app.state::<LastNowPlaying>().0.lock().unwrap() = snapshot.clone();
    // Broadcast: the popover and every immersive window listen (Tauri delivers to any window
    // listening for the event anyway, so one emit avoids duplicates).
    let _ = app.emit(NOW_PLAYING_EVENT, &snapshot);
    crate::tray::refresh_menu(&app, snapshot.as_ref().map(|s| &s.info));
    crate::remote::publish_now_playing(&app, snapshot.as_ref());

    #[cfg(target_os = "macos")]
    {
        let artwork_url = info.as_ref().and_then(|i| i.artwork_url.clone());
        app.run_on_main_thread(move || macos::publish(info))
            .map_err(|e| e.to_string())?;

        // Artwork arrives after the text so the title updates without waiting
        // on the network.
        if let Some(url) = artwork_url.filter(|url| macos::claim_artwork_fetch(url)) {
            match fetch_artwork(&url).await {
                Ok(bytes) => {
                    app.run_on_main_thread(move || macos::set_artwork(url, bytes))
                        .map_err(|e| e.to_string())?;
                }
                Err(error) => {
                    macos::release_artwork_fetch(&url);
                    log::warn!("Now Playing artwork fetch failed: {error}");
                }
            }
        }
    }
    #[cfg(windows)]
    app.run_on_main_thread(move || crate::smtc::publish(info))
        .map_err(|e| e.to_string())?;
    #[cfg(target_os = "linux")]
    {
        let _ = &app;
        linux::publish(info);
    }
    #[cfg(not(any(target_os = "macos", windows, target_os = "linux")))]
    let _ = (app, info);
    Ok(())
}

/// The current track, for the popover when it first loads.
#[tauri::command]
pub fn get_now_playing(state: State<'_, LastNowPlaying>) -> Option<NowPlayingSnapshot> {
    state.0.lock().unwrap().clone()
}

/// Lets the menu bar popover drive playback through the same path as media keys.
#[tauri::command]
pub fn tray_media_control(app: AppHandle, action: MediaControlAction) {
    emit_action(&app, action);
}

pub fn emit_action(app: &AppHandle, action: MediaControlAction) {
    let _ = app.emit(MEDIA_CONTROL_EVENT, action);
}

#[cfg(target_os = "macos")]
async fn fetch_artwork(url: &str) -> Result<Vec<u8>, String> {
    let response = crate::ytmusic::HTTP_CLIENT
        .get(url)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !response.status().is_success() {
        return Err(format!("HTTP {}", response.status()));
    }
    let bytes = response.bytes().await.map_err(|e| e.to_string())?;
    Ok(bytes.to_vec())
}

#[cfg(target_os = "macos")]
mod macos {
    use super::{MediaControlAction, NowPlayingInfo, MEDIA_CONTROL_EVENT};
    use block2::RcBlock;
    use objc2::rc::Retained;
    use objc2::runtime::AnyObject;
    use objc2::AnyThread;
    use objc2_app_kit::NSImage;
    use objc2_core_foundation::CGSize;
    use objc2_foundation::{NSData, NSMutableDictionary, NSNumber, NSString};
    use objc2_media_player::{
        MPChangePlaybackPositionCommandEvent, MPMediaItemArtwork, MPMediaItemPropertyAlbumTitle,
        MPMediaItemPropertyArtist, MPMediaItemPropertyArtwork, MPMediaItemPropertyPlaybackDuration,
        MPMediaItemPropertyTitle, MPNowPlayingInfoCenter, MPNowPlayingInfoMediaType,
        MPNowPlayingInfoPropertyElapsedPlaybackTime, MPNowPlayingInfoPropertyMediaType,
        MPNowPlayingInfoPropertyPlaybackRate, MPNowPlayingPlaybackState, MPRemoteCommand,
        MPRemoteCommandCenter, MPRemoteCommandEvent, MPRemoteCommandHandlerStatus,
    };
    use std::cell::RefCell;
    use std::ptr::NonNull;
    use std::sync::Mutex;
    use tauri::{AppHandle, Emitter};

    thread_local! {
        // AppKit objects are not Send, so these live on the main thread only.
        static CURRENT: RefCell<Option<NowPlayingInfo>> = const { RefCell::new(None) };
        static ARTWORK: RefCell<Option<(String, Retained<MPMediaItemArtwork>)>> = const { RefCell::new(None) };
    }

    /// The artwork URL already fetched or being fetched, so repeated updates for
    /// the same track don't download it again.
    static ARTWORK_URL: Mutex<Option<String>> = Mutex::new(None);

    pub fn claim_artwork_fetch(url: &str) -> bool {
        let mut claimed = ARTWORK_URL.lock().unwrap();
        if claimed.as_deref() == Some(url) {
            return false;
        }
        *claimed = Some(url.to_string());
        true
    }

    pub fn release_artwork_fetch(url: &str) {
        let mut claimed = ARTWORK_URL.lock().unwrap();
        if claimed.as_deref() == Some(url) {
            *claimed = None;
        }
    }

    pub fn register_remote_commands(app: &AppHandle) {
        let center = unsafe { MPRemoteCommandCenter::sharedCommandCenter() };

        let bind = |command: &MPRemoteCommand, action: MediaControlAction| {
            let app = app.clone();
            let handler = RcBlock::new(move |_event: NonNull<MPRemoteCommandEvent>| {
                let _ = app.emit(MEDIA_CONTROL_EVENT, action.clone());
                MPRemoteCommandHandlerStatus::Success
            });
            unsafe {
                command.setEnabled(true);
                command.addTargetWithHandler(&handler);
            }
        };

        unsafe {
            bind(&center.playCommand(), MediaControlAction::Play);
            bind(&center.pauseCommand(), MediaControlAction::Pause);
            bind(&center.togglePlayPauseCommand(), MediaControlAction::Toggle);
            bind(&center.nextTrackCommand(), MediaControlAction::Next);
            bind(&center.previousTrackCommand(), MediaControlAction::Previous);
        }

        // Scrubbing the Control Center progress bar.
        let app = app.clone();
        let seek = RcBlock::new(move |event: NonNull<MPRemoteCommandEvent>| {
            let event = unsafe { event.cast::<MPChangePlaybackPositionCommandEvent>().as_ref() };
            let position = unsafe { event.positionTime() };
            let _ = app.emit(MEDIA_CONTROL_EVENT, MediaControlAction::Seek { position });
            MPRemoteCommandHandlerStatus::Success
        });
        unsafe {
            let command = center.changePlaybackPositionCommand();
            command.setEnabled(true);
            command.addTargetWithHandler(&seek);
        }
    }

    pub fn publish(info: Option<NowPlayingInfo>) {
        CURRENT.with_borrow_mut(|current| *current = info);
        CURRENT.with_borrow(|current| apply(current.as_ref()));
    }

    pub fn set_artwork(url: String, bytes: Vec<u8>) {
        // A slow fetch for a song already skipped past must not replace the current artwork.
        if ARTWORK_URL.lock().unwrap().as_deref() != Some(url.as_str()) {
            return;
        }
        let data = NSData::with_bytes(&bytes);
        let Some(image) = NSImage::initWithData(NSImage::alloc(), &data) else {
            release_artwork_fetch(&url);
            return;
        };
        let size = image.size();
        let handler = RcBlock::new(move |_size: CGSize| NonNull::from(&*image));
        let artwork = unsafe {
            MPMediaItemArtwork::initWithBoundsSize_requestHandler(
                MPMediaItemArtwork::alloc(),
                size,
                &handler,
            )
        };
        ARTWORK.with_borrow_mut(|cached| *cached = Some((url, artwork)));
        CURRENT.with_borrow(|current| apply(current.as_ref()));
    }

    fn apply(info: Option<&NowPlayingInfo>) {
        let center = unsafe { MPNowPlayingInfoCenter::defaultCenter() };
        let Some(info) = info else {
            unsafe {
                center.setNowPlayingInfo(None);
                center.setPlaybackState(MPNowPlayingPlaybackState::Stopped);
            }
            return;
        };

        let dict = NSMutableDictionary::<NSString, AnyObject>::new();
        let put = |key: &NSString, value: &AnyObject| dict.insert(key, value);

        unsafe {
            put(MPMediaItemPropertyTitle, &NSString::from_str(&info.title));
            put(MPMediaItemPropertyArtist, &NSString::from_str(&info.artist));
            if let Some(album) = info.album.as_deref().filter(|a| !a.is_empty()) {
                put(MPMediaItemPropertyAlbumTitle, &NSString::from_str(album));
            }
            if info.duration > 0.0 {
                put(MPMediaItemPropertyPlaybackDuration, &NSNumber::new_f64(info.duration));
            }
            put(MPNowPlayingInfoPropertyElapsedPlaybackTime, &NSNumber::new_f64(info.position.max(0.0)));
            put(
                MPNowPlayingInfoPropertyPlaybackRate,
                &NSNumber::new_f64(if info.is_playing {
                    info.rate.filter(|r| r.is_finite() && *r > 0.0).unwrap_or(1.0)
                } else {
                    0.0
                }),
            );
            put(
                MPNowPlayingInfoPropertyMediaType,
                &NSNumber::new_usize(MPNowPlayingInfoMediaType::Audio.0),
            );
        }

        // Only attach artwork that belongs to this track; a stale cover is worse than none.
        ARTWORK.with_borrow(|cached| {
            if let Some((url, artwork)) = cached {
                if info.artwork_url.as_deref() == Some(url.as_str()) {
                    unsafe { put(MPMediaItemPropertyArtwork, artwork) };
                }
            }
        });

        unsafe {
            center.setNowPlayingInfo(Some(&dict));
            // macOS can't infer this from an audio session, so it must be set explicitly.
            center.setPlaybackState(if info.is_playing {
                MPNowPlayingPlaybackState::Playing
            } else {
                MPNowPlayingPlaybackState::Paused
            });
        }
    }
}

/// Linux: MPRIS, the standard media interface every desktop (and Omarchy's media widget)
/// speaks. The player is exposed on the session bus as `org.mpris.MediaPlayer2.dotmusic`,
/// and the buttons of media keys, the desktop widget and `playerctl` come back into the
/// app as the same `media-control` events macOS and Windows use.
#[cfg(target_os = "linux")]
mod linux {
    use super::{MediaControlAction, NowPlayingInfo};
    use mpris_server::{Metadata, PlaybackStatus, Player, Time, TrackId};
    use std::sync::OnceLock;
    use std::time::{Duration, Instant};
    use tauri::AppHandle;
    use tokio::sync::mpsc;

    enum Command {
        Publish(Option<NowPlayingInfo>),
    }

    /// The MPRIS player owns `Rc`s and must be polled on one thread, so it lives on its own
    /// thread with a single-threaded runtime; updates arrive over this channel.
    static COMMANDS: OnceLock<mpsc::UnboundedSender<Command>> = OnceLock::new();

    pub fn init(app: &AppHandle) {
        let (sender, receiver) = mpsc::unbounded_channel();
        if COMMANDS.set(sender).is_err() {
            return;
        }
        let app = app.clone();
        let spawned = std::thread::Builder::new()
            .name("dot-music-mpris".into())
            .spawn(move || {
                let runtime = match tokio::runtime::Builder::new_current_thread().enable_all().build() {
                    Ok(runtime) => runtime,
                    Err(error) => {
                        log::warn!("MPRIS runtime unavailable: {error}");
                        return;
                    }
                };
                runtime.block_on(run(app, receiver));
            });
        if let Err(error) = spawned {
            log::warn!("MPRIS thread unavailable: {error}");
        }
    }

    pub fn publish(info: Option<NowPlayingInfo>) {
        if let Some(sender) = COMMANDS.get() {
            let _ = sender.send(Command::Publish(info));
        }
    }

    async fn run(app: AppHandle, mut commands: mpsc::UnboundedReceiver<Command>) {
        let player = match Player::builder("dotmusic")
            .identity("dot(.)music")
            .desktop_entry("dot-music")
            .can_raise(true)
            .can_play(true)
            .can_pause(true)
            .can_go_next(true)
            .can_go_previous(true)
            .can_seek(true)
            .minimum_rate(0.25)
            .maximum_rate(4.0)
            .build()
            .await
        {
            Ok(player) => player,
            Err(error) => {
                log::warn!("MPRIS unavailable: {error}");
                return;
            }
        };

        connect(&app, &player);

        // `run` is the D-Bus dispatcher; the ticker keeps `Position` moving while the
        // frontend is not sending updates (MPRIS clients read it when they need it).
        let runner = player.run();
        tokio::pin!(runner);
        let mut ticker = tokio::time::interval(Duration::from_secs(1));
        ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        let mut timeline: Option<Timeline> = None;

        loop {
            tokio::select! {
                _ = &mut runner => break,
                command = commands.recv() => match command {
                    Some(Command::Publish(info)) => timeline = apply(&player, info, timeline.as_ref()).await,
                    None => break,
                },
                _ = ticker.tick() => {
                    if let Some(timeline) = &timeline {
                        player.set_position(Time::from_micros(seconds_to_micros(timeline.position())));
                    }
                }
            }
        }
    }

    fn connect(app: &AppHandle, player: &Player) {
        let emit = {
            let app = app.clone();
            move |action| super::emit_action(&app, action)
        };

        player.connect_play({
            let emit = emit.clone();
            move |_| emit(MediaControlAction::Play)
        });
        player.connect_pause({
            let emit = emit.clone();
            move |_| emit(MediaControlAction::Pause)
        });
        player.connect_play_pause({
            let emit = emit.clone();
            move |_| emit(MediaControlAction::Toggle)
        });
        player.connect_stop({
            let emit = emit.clone();
            move |_| emit(MediaControlAction::Pause)
        });
        player.connect_next({
            let emit = emit.clone();
            move |_| emit(MediaControlAction::Next)
        });
        player.connect_previous({
            let emit = emit.clone();
            move |_| emit(MediaControlAction::Previous)
        });
        player.connect_seek({
            let emit = emit.clone();
            move |player, offset| {
                let position = micros_to_seconds(player.position().as_micros()) + micros_to_seconds(offset.as_micros());
                emit(MediaControlAction::Seek { position: position.max(0.0) });
            }
        });
        player.connect_set_position({
            let emit = emit.clone();
            move |_player, _track, position| {
                emit(MediaControlAction::Seek { position: micros_to_seconds(position.as_micros()).max(0.0) });
            }
        });

        // Clicking the player's name in a media widget brings the app back.
        let app = app.clone();
        player.connect_raise(move |_| crate::tray::show_main(&app));
    }

    /// A position sampled at `updated_at`, so it can be projected forward the way MPRIS
    /// clients expect (`Rate` plus periodic `Position`).
    struct Timeline {
        updated_at: Instant,
        position: f64,
        is_playing: bool,
        rate: f64,
    }

    impl Timeline {
        fn position(&self) -> f64 {
            let elapsed = if self.is_playing {
                self.updated_at.elapsed().as_secs_f64() * self.rate
            } else {
                0.0
            };
            (self.position + elapsed).max(0.0)
        }
    }

    /// How far the reported position may sit from the projected one before it counts as a
    /// seek (the frontend resyncs drift within a couple of seconds, so this stays clear of it).
    const SEEK_THRESHOLD_S: f64 = 2.5;

    async fn apply(player: &Player, info: Option<NowPlayingInfo>, previous: Option<&Timeline>) -> Option<Timeline> {
        let Some(info) = info else {
            let _ = player.set_playback_status(PlaybackStatus::Stopped).await;
            let _ = player
                .set_metadata(Metadata::builder().trackid(TrackId::NO_TRACK).build())
                .await;
            player.set_position(Time::ZERO);
            return None;
        };

        let mut metadata = Metadata::builder()
            .trackid(TrackId::try_from(track_path(&info)).unwrap_or(TrackId::NO_TRACK))
            .title(info.title.clone());
        if !info.artist.trim().is_empty() {
            metadata = metadata.artist([info.artist.clone()]);
        }
        if let Some(album) = info.album.as_ref().filter(|album| !album.trim().is_empty()) {
            metadata = metadata.album(album.clone());
        }
        if info.duration.is_finite() && info.duration > 0.0 {
            metadata = metadata.length(Time::from_micros(seconds_to_micros(info.duration)));
        }
        if let Some(artwork) = info.artwork_url.as_ref().filter(|url| !url.trim().is_empty()) {
            metadata = metadata.art_url(artwork.clone());
        }
        let _ = player.set_metadata(metadata.build()).await;

        let _ = player
            .set_playback_status(if info.is_playing { PlaybackStatus::Playing } else { PlaybackStatus::Paused })
            .await;

        let rate = info.rate.filter(|rate| rate.is_finite() && *rate > 0.0).unwrap_or(1.0);
        let rate = rate.clamp(0.25, 4.0);
        let _ = player.set_rate(rate).await;

        let position = info.position.max(0.0);
        player.set_position(Time::from_micros(seconds_to_micros(position)));

        // A jump the clock can't explain is a seek the listener made in the app; tell the
        // clients so their progress bars snap instead of easing to the new spot.
        if let Some(previous) = previous {
            if (position - previous.position()).abs() > SEEK_THRESHOLD_S {
                let _ = player.seeked(Time::from_micros(seconds_to_micros(position))).await;
            }
        }

        Some(Timeline { updated_at: Instant::now(), position, is_playing: info.is_playing, rate })
    }

    /// MPRIS needs a D-Bus object path, which may only hold letters, digits and underscores.
    fn track_path(info: &NowPlayingInfo) -> String {
        let id = info.video_id.as_deref().unwrap_or(&info.title);
        let safe: String = id
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() || c == '_' { c } else { '_' })
            .take(64)
            .collect();
        let safe = if safe.is_empty() { "unknown".to_string() } else { safe };
        format!("/com/anshbhatt/dotmusic/track/{safe}")
    }

    fn seconds_to_micros(seconds: f64) -> i64 {
        (seconds.clamp(0.0, i64::MAX as f64 / 1_000_000.0) * 1_000_000.0).round() as i64
    }

    fn micros_to_seconds(micros: i64) -> f64 {
        micros as f64 / 1_000_000.0
    }
}
