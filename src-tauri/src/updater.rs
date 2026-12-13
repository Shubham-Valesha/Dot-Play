//! Automatic updates from GitHub Releases.
//!
//! Release builds check `latest.json` on the latest GitHub release shortly after launch and
//! then every few hours. A newer, correctly signed version is announced to the main window
//! (`update-available`); the user picks "Restart to update" and `install_update` downloads it,
//! swaps the app bundle and relaunches. The signature is checked against the public key in
//! `tauri.conf.json` before anything is installed.
//!
//! The check runs here rather than from JavaScript so the localhost-served frontend needs no
//! updater permissions, only the two commands below.

use serde::Serialize;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};

/// Let launch-time work (session restore, the first home feed) settle before checking.
const FIRST_CHECK_AFTER: Duration = Duration::from_secs(8);
const CHECK_EVERY: Duration = Duration::from_secs(6 * 60 * 60);
const AVAILABLE_EVENT: &str = "update-available";
// Only the non-Linux download path emits progress; Linux installs update through pacman.
#[cfg(not(target_os = "linux"))]
const PROGRESS_EVENT: &str = "update-progress";

/// The update found by the last check, kept until it is installed.
#[derive(Default)]
pub struct PendingUpdate(Mutex<Option<Update>>);

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    version: String,
    current_version: String,
    notes: Option<String>,
}

impl From<&Update> for UpdateInfo {
    fn from(update: &Update) -> Self {
        Self {
            version: update.version.clone(),
            current_version: update.current_version.clone(),
            notes: update.body.clone(),
        }
    }
}

/// Starts the background checks. Debug builds skip them: their version is the one being
/// developed, and a dev run should never replace itself with a release.
///
/// Mac and Windows release separately: macOS reads `latest.json` on the latest GitHub release
/// (`scripts/release.sh`), Windows reads it from the rolling `windows-latest` release
/// (`.github/workflows/windows-release.yml`, endpoint set in `tauri.windows.conf.json`).
pub fn init(app: &AppHandle) {
    // Linux installs are managed by the distro's package manager (pacman on Omarchy); the
    // signed Tauri bundle cannot replace a package-managed binary, so do not check at all.
    if cfg!(debug_assertions) || cfg!(target_os = "linux") {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(FIRST_CHECK_AFTER).await;
        loop {
            if let Err(error) = check(&app).await {
                log::warn!("update check failed: {error}");
            }
            tokio::time::sleep(CHECK_EVERY).await;
        }
    });
}

/// Looks for a newer release. One that is found is kept, announced to the main window, and returned.
async fn check(app: &AppHandle) -> tauri_plugin_updater::Result<Option<UpdateInfo>> {
    let Some(update) = app.updater()?.check().await? else {
        return Ok(None);
    };
    let info = UpdateInfo::from(&update);
    *app.state::<PendingUpdate>().0.lock().unwrap() = Some(update);
    let _ = app.emit_to("main", AVAILABLE_EVENT, info.clone());
    Ok(Some(info))
}

/// Checks now, for the "Check for updates" button in Settings. `None` means this is the latest
/// version. A newer one is also announced as usual, so the update prompt appears.
#[tauri::command]
pub async fn check_for_update(app: AppHandle) -> Result<Option<UpdateInfo>, String> {
    if cfg!(debug_assertions) {
        return Err("Updates are off in development builds.".into());
    }
    #[cfg(target_os = "linux")]
    {
        let _ = &app;
        return Err("Updates come with your system: run `pacman -Syu` to update dot(.)music.".into());
    }
    #[cfg(not(target_os = "linux"))]
    check(&app).await.map_err(|error| {
        log::warn!("manual update check failed: {error}");
        "Couldn't check for updates. Check your internet connection and try again.".to_string()
    })
}

/// The update found so far, for a window that loaded after the announcement.
#[tauri::command]
pub fn get_pending_update(state: tauri::State<'_, PendingUpdate>) -> Option<UpdateInfo> {
    state.0.lock().unwrap().as_ref().map(UpdateInfo::from)
}

/// Downloads and installs the pending update, then relaunches into it.
#[tauri::command]
pub async fn install_update(app: AppHandle) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    {
        let _ = &app;
        Err("Updates come with your system: run `pacman -Syu` to update dot(.)music.".into())
    }
    #[cfg(not(target_os = "linux"))]
    {
        let update = app
            .state::<PendingUpdate>()
            .0
            .lock()
            .unwrap()
            .clone()
            .ok_or("No update is pending")?;

        let mut downloaded: u64 = 0;
        let progress_app = app.clone();
        update
            .download_and_install(
                move |chunk, total| {
                    downloaded += chunk as u64;
                    let _ = progress_app.emit_to(
                        "main",
                        PROGRESS_EVENT,
                        serde_json::json!({ "downloaded": downloaded, "total": total }),
                    );
                },
                || {},
            )
            .await
            .map_err(|error| error.to_string())?;

        // restart() skips the run loop's exit events, so put the menu bar panel back first.
        crate::tray::prepare_exit(&app);
        app.restart();
    }
}
