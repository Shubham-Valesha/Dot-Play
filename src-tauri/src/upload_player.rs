//! Plays the listener's own uploaded songs.
//!
//! YouTube's embedded player refuses private uploads, and their audio addresses only answer
//! YouTube's own player. So an upload plays on the real YouTube Music page, in a hidden window
//! signed in with the app's saved session, and the app drives that page: it tells it to play,
//! pause and seek, and the page reports where it is.
//!
//! The page gets no access to the app. It reports by setting its document title (which the app
//! is told about), and is driven by scripts the app runs in it. The window is private: nothing
//! it stores outlives it. It exists only while an upload plays, so listeners who never play one
//! pay nothing for it.

use crate::session::SessionState;
use crate::ytmusic::{attach_youtube_auth, web_remix_context, with_ytm_headers, HTTP_CLIENT};
use std::collections::hash_map::DefaultHasher;
use std::collections::HashMap;
use std::hash::{Hash, Hasher};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

/// What the main window listens for: the page's state, with the deck it belongs to.
const STATE_EVENT: &str = "upload-player-state";
/// The page's reports start with this, so YouTube Music's own titles are told apart.
const TITLE_PREFIX: &str = "dot-state:";
/// Every host the page talks to gets the session's cookies (a ".youtube.com" cookie doesn't
/// reach the window as one for all of them).
const COOKIE_HOSTS: [&str; 4] = ["music.youtube.com", "www.youtube.com", "youtube.com", "accounts.youtube.com"];

/// Runs in the page. It reads how to start from the address ("#dot=start,autoplay,volume,muted,
/// rate"), holds the page's player to that, stops it moving on to another song when the upload
/// ends, and reports through the document title.
const PAGE_SCRIPT: &str = r#"
(function () {
  if (location.hostname !== "music.youtube.com" || window.__dotUpload) return;
  var found = /#dot=([^&]*)/.exec(location.hash);
  if (!found) return;
  window.__dotUpload = true;
  var parts = found[1].split(",");
  var want = {
    start: parseFloat(parts[0]) || 0,
    autoplay: parts[1] === "1",
    volume: parseFloat(parts[2]),
    muted: parts[3] === "1",
    rate: parseFloat(parts[4]) || 1
  };
  if (!(want.volume >= 0)) want.volume = 100;
  var songId = function () { return new URLSearchParams(location.search).get("v") || ""; };
  var myId = songId();
  var ready = false, ended = false, failed = false, hooked = null, began = Date.now(), last = "";
  // Asked to play but not playing yet: the page's own start-up can undo a single play(), so it
  // is asked again until the song is really moving (for up to ten seconds).
  var starting = want.autoplay, startingSince = Date.now();

  function report(state, v) {
    var length = v && isFinite(v.duration) ? v.duration : 0;
    var text = "dot-state:" + JSON.stringify({
      videoId: myId,
      state: state,
      position: v ? v.currentTime || 0 : want.start,
      duration: length,
      buffered: v && v.buffered.length && length ? v.buffered.end(v.buffered.length - 1) / length : 0
    });
    if (text !== last) { last = text; document.title = text; }
  }
  function apply(v) {
    var volume = Math.min(1, Math.max(0, want.volume / 100));
    if (Math.abs(v.volume - volume) > 0.005) v.volume = volume;
    if (v.muted !== want.muted) v.muted = want.muted;
    if (v.playbackRate !== want.rate) v.playbackRate = want.rate;
  }
  function tick() {
    if (failed) return;
    var v = document.querySelector("video");
    // YouTube Music moved on to another song: the upload is over.
    if (v && songId() !== myId) { ended = true; v.pause(); }
    if (!v || !(v.readyState >= 1) || !(v.duration > 0)) {
      if (Date.now() - began > 25000) { failed = true; report("error", null); }
      else report("buffering", null);
      return;
    }
    if (hooked !== v) {
      hooked = v;
      ["timeupdate", "play", "playing", "pause", "waiting", "seeked", "ended", "ratechange", "volumechange"].forEach(function (name) {
        v.addEventListener(name, tick);
      });
    }
    if (!ready) {
      ready = true;
      if (want.start > 0) v.currentTime = want.start;
      apply(v);
      if (want.autoplay) v.play(); else v.pause();
    }
    apply(v);
    if (starting && !ended) {
      if (!v.paused && v.readyState >= 3) starting = false;
      else if (Date.now() - startingSince > 10000) starting = false;
      else if (v.paused) { var asked = v.play(); if (asked && asked.catch) asked.catch(function () {}); }
    }
    if (!ended && (v.ended || v.currentTime >= v.duration - 0.35)) { ended = true; starting = false; v.pause(); }
    report(ended ? "ended" : starting ? "buffering" : v.paused ? "paused" : v.readyState < 3 ? "buffering" : "playing", v);
  }
  window.__dotDo = function (action, value) {
    if (action === "volume") want.volume = value;
    if (action === "muted") want.muted = !!value;
    if (action === "rate") want.rate = value;
    var v = document.querySelector("video");
    if (!v || !ready) {
      if (action === "play") { want.autoplay = true; starting = true; startingSince = Date.now(); }
      if (action === "pause") { want.autoplay = false; starting = false; }
      if (action === "seek") want.start = value;
      return;
    }
    if (action === "play") { ended = false; starting = true; startingSince = Date.now(); }
    if (action === "pause") { starting = false; v.pause(); }
    if (action === "seek") { ended = false; v.currentTime = value; }
    tick();
  };
  // Timers slow down in a window nobody sees; the player's own events (hooked above) keep the
  // reports coming while a song plays.
  setInterval(tick, 100);
})();
"#;

/// The session each deck's window was last signed in with (a hash, to notice a new sign-in).
#[derive(Default)]
pub(crate) struct UploadPlayers(Mutex<HashMap<u8, u64>>);

/// Makes each load's address different, so the same song loaded again is a fresh page.
static LOADS: AtomicU64 = AtomicU64::new(0);

fn label(deck: u8) -> String {
    format!("upload_player_{deck}")
}

fn valid_video_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn valid_deck(deck: u8) -> Result<(), String> {
    if deck < 2 {
        Ok(())
    } else {
        Err("No such deck".into())
    }
}

/// The address that plays `video_id` and tells the page script how to start.
fn page_url(video_id: &str, start_seconds: f64, autoplay: bool, volume: f64, muted: bool, rate: f64, load: u64) -> String {
    let start = if start_seconds.is_finite() { start_seconds.max(0.0) } else { 0.0 };
    let volume = if volume.is_finite() { volume.clamp(0.0, 100.0) } else { 100.0 };
    let rate = if rate.is_finite() { rate.clamp(0.25, 2.0) } else { 1.0 };
    format!(
        "https://music.youtube.com/watch?v={video_id}&dot_load={load}#dot={start:.2},{},{volume:.0},{},{rate:.2}",
        u8::from(autoplay),
        u8::from(muted),
    )
}

/// The script that passes one instruction to the page; `None` for anything it doesn't know.
fn control_script(action: &str, value: f64) -> Option<String> {
    if !matches!(action, "play" | "pause" | "seek" | "volume" | "muted" | "rate") {
        return None;
    }
    let value = if value.is_finite() { value } else { 0.0 };
    Some(format!("window.__dotDo && window.__dotDo(\"{action}\", {value})"))
}

/// The page's report (what follows the prefix in its title) as the event the main window gets.
fn state_event(deck: u8, title: &str) -> Option<serde_json::Value> {
    let mut report: serde_json::Value = serde_json::from_str(title.strip_prefix(TITLE_PREFIX)?).ok()?;
    report.as_object_mut()?.insert("deck".into(), deck.into());
    Some(report)
}

fn session_mark(cookies: &str) -> u64 {
    let mut hasher = DefaultHasher::new();
    cookies.hash(&mut hasher);
    hasher.finish()
}

/// The deck's hidden window, signed in with `cookies`; made (or made again after a new sign-in)
/// when needed.
async fn window_for(app: &AppHandle, players: &UploadPlayers, deck: u8, cookies: &str) -> Result<WebviewWindow, String> {
    let mark = session_mark(cookies);
    let known = players.0.lock().unwrap_or_else(|e| e.into_inner()).get(&deck).copied();
    if let Some(window) = app.get_webview_window(&label(deck)) {
        if known == Some(mark) {
            return Ok(window);
        }
        let _ = window.destroy();
    }

    let blank: tauri::Url = "about:blank".parse().map_err(|e| format!("{e}"))?;
    let events = app.clone();
    let builder = crate::same_webview_flags(WebviewWindowBuilder::new(app, label(deck), WebviewUrl::External(blank)))
        .title("DOT Music uploads")
        .inner_size(480.0, 360.0)
        .visible(false)
        .focused(false)
        .skip_taskbar(true)
        .incognito(true)
        .initialization_script(PAGE_SCRIPT)
        .on_document_title_changed(move |_window, title| {
            if let Some(report) = state_event(deck, &title) {
                let _ = events.emit(STATE_EVENT, report);
            }
        });
    #[cfg(target_os = "macos")]
    let builder = builder.user_agent(crate::ytmusic::SAFARI_USER_AGENT);
    let window = builder.build().map_err(|e| format!("Couldn't start the uploads player: {e}"))?;

    // The saved session is "name=value; name=value".
    for part in cookies.split(';') {
        let Some((name, value)) = part.trim().split_once('=') else { continue };
        for host in COOKIE_HOSTS {
            let mut cookie = tauri::webview::cookie::Cookie::new(name.trim().to_string(), value.trim().to_string());
            cookie.set_path("/");
            cookie.set_secure(true);
            cookie.set_domain(host);
            let _ = window.set_cookie(cookie);
        }
    }
    // Give the window's cookie store a moment before a page asks for them.
    tokio::time::sleep(std::time::Duration::from_millis(400)).await;
    players.0.lock().unwrap_or_else(|e| e.into_inner()).insert(deck, mark);
    Ok(window)
}

/// Whether `video_id` is one of the signed-in listener's own uploads that can play; its length
/// in seconds when it is. Anything else is an error.
#[tauri::command]
pub(crate) async fn check_own_upload(state: State<'_, SessionState>, video_id: String) -> Result<u64, String> {
    if !valid_video_id(&video_id) {
        return Err("Not a song id".into());
    }
    let maybe_cookies = state.cookies.lock().unwrap().clone();
    if maybe_cookies.is_none() {
        return Err("Sign in to play your uploads".into());
    }
    let body = serde_json::json!({ "context": web_remix_context(), "videoId": video_id });
    let request = with_ytm_headers(HTTP_CLIENT.post("https://music.youtube.com/youtubei/v1/player"));
    let json: serde_json::Value = attach_youtube_auth(request, &maybe_cookies)
        .json(&body)
        .send()
        .await
        .and_then(|res| res.error_for_status())
        .map_err(|e| format!("Player request failed: {e}"))?
        .json()
        .await
        .map_err(|e| format!("Player answer unreadable: {e}"))?;
    own_upload(&json)
}

fn own_upload(json: &serde_json::Value) -> Result<u64, String> {
    let text = |pointer: &str| json.pointer(pointer).and_then(|v| v.as_str()).unwrap_or("");
    if text("/videoDetails/musicVideoType") != "MUSIC_VIDEO_TYPE_PRIVATELY_OWNED_TRACK" {
        return Err("Not one of your uploads".into());
    }
    if text("/playabilityStatus/status") != "OK" {
        let reason = text("/playabilityStatus/reason");
        return Err(if reason.is_empty() { "This upload can't be played".into() } else { reason.to_string() });
    }
    Ok(text("/videoDetails/lengthSeconds").parse().unwrap_or(0))
}

/// Starts an upload on a deck's hidden YouTube Music page.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub(crate) async fn upload_player_load(
    app: AppHandle,
    state: State<'_, SessionState>,
    players: State<'_, UploadPlayers>,
    deck: u8,
    video_id: String,
    start_seconds: f64,
    autoplay: bool,
    volume: f64,
    muted: bool,
    rate: f64,
) -> Result<(), String> {
    valid_deck(deck)?;
    if !valid_video_id(&video_id) {
        return Err("Not a song id".into());
    }
    let cookies = state.cookies.lock().unwrap().clone().ok_or("Sign in to play your uploads")?;
    let window = window_for(&app, &players, deck, &cookies).await?;
    let load = LOADS.fetch_add(1, Ordering::Relaxed);
    let url: tauri::Url = page_url(&video_id, start_seconds, autoplay, volume, muted, rate, load).parse().map_err(|e| format!("{e}"))?;
    window.navigate(url).map_err(|e| format!("Couldn't open the upload: {e}"))
}

/// Passes play, pause, seek, volume, muted or rate to a deck's page.
#[tauri::command]
pub(crate) async fn upload_player_control(app: AppHandle, deck: u8, action: String, value: f64) -> Result<(), String> {
    valid_deck(deck)?;
    let script = control_script(&action, value).ok_or("Unknown instruction")?;
    match app.get_webview_window(&label(deck)) {
        Some(window) => window.eval(script).map_err(|e| e.to_string()),
        None => Ok(()),
    }
}

/// Stops a deck's page and closes its window. The page is a whole web app (a few hundred MB),
/// so it only exists while an upload is playing; the next upload opens a new one.
#[tauri::command]
pub(crate) async fn upload_player_stop(app: AppHandle, players: State<'_, UploadPlayers>, deck: u8) -> Result<(), String> {
    valid_deck(deck)?;
    players.0.lock().unwrap_or_else(|e| e.into_inner()).remove(&deck);
    if let Some(window) = app.get_webview_window(&label(deck)) {
        window.destroy().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_the_listeners_own_playable_uploads_pass() {
        let upload = json!({
            "playabilityStatus": { "status": "OK" },
            "videoDetails": { "musicVideoType": "MUSIC_VIDEO_TYPE_PRIVATELY_OWNED_TRACK", "lengthSeconds": "123" },
        });
        assert_eq!(own_upload(&upload), Ok(123));
        let song = json!({ "playabilityStatus": { "status": "OK" }, "videoDetails": { "musicVideoType": "MUSIC_VIDEO_TYPE_ATV" } });
        assert_eq!(own_upload(&song).unwrap_err(), "Not one of your uploads");
        let blocked = json!({
            "playabilityStatus": { "status": "ERROR", "reason": "This video is unavailable" },
            "videoDetails": { "musicVideoType": "MUSIC_VIDEO_TYPE_PRIVATELY_OWNED_TRACK" },
        });
        assert_eq!(own_upload(&blocked).unwrap_err(), "This video is unavailable");
    }

    #[test]
    fn the_page_address_carries_how_to_start() {
        assert_eq!(
            page_url("0JlHihU3DP0", 12.345, true, 80.0, false, 1.25, 7),
            "https://music.youtube.com/watch?v=0JlHihU3DP0&dot_load=7#dot=12.35,1,80,0,1.25"
        );
        // Nonsense numbers fall back to a normal start.
        assert_eq!(
            page_url("abc", f64::NAN, false, 500.0, true, 9.0, 0),
            "https://music.youtube.com/watch?v=abc&dot_load=0#dot=0.00,0,100,1,2.00"
        );
    }

    #[test]
    fn only_known_instructions_and_plain_ids_reach_the_page() {
        assert_eq!(control_script("seek", 42.5).as_deref(), Some("window.__dotDo && window.__dotDo(\"seek\", 42.5)"));
        assert_eq!(control_script("pause", f64::INFINITY).as_deref(), Some("window.__dotDo && window.__dotDo(\"pause\", 0)"));
        assert!(control_script("alert(1)", 0.0).is_none());
        assert!(valid_video_id("0JlHihU3DP0"));
        assert!(!valid_video_id("abc\"&x=1"));
        assert!(!valid_video_id(""));
        assert!(valid_deck(1).is_ok() && valid_deck(2).is_err());
    }

    #[test]
    fn a_page_report_becomes_an_event_for_its_deck() {
        let event = state_event(1, "dot-state:{\"videoId\":\"abc\",\"state\":\"playing\",\"position\":3.5}").unwrap();
        assert_eq!(event, json!({ "videoId": "abc", "state": "playing", "position": 3.5, "deck": 1 }));
        // YouTube Music's own titles, and broken reports, are ignored.
        assert!(state_event(0, "problem.mp3 - YouTube Music").is_none());
        assert!(state_event(0, "dot-state:not json").is_none());
        assert!(state_event(0, "dot-state:[1]").is_none());
    }
}
