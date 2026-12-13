# dot(.)music on Linux / Omarchy

The Linux build is a normal GTK/WebKitGTK app:

- **MPRIS** — media keys, `playerctl`, and Omarchy's media widget see
  `org.mpris.MediaPlayer2.dotmusic`.
- **Tray** — the StatusNotifierItem appears in Omarchy's bar tray (or any
  AppIndicator host). Left/right click opens the menu; "Show dot(.)music" brings
  the window back.
- **Single instance** — opening the app again focuses the running one.
- **Autostart** — Settings → Connections → Open at login writes
  `~/.config/autostart/dot-music.desktop` and starts hidden (`--hidden`).
- **Notifications** — song announcements use the desktop's notification daemon.
- **Updates** — the Tauri updater is disabled; update with `pacman -Syu`.

## Install

```sh
packaging/linux/build-package.sh
```

This builds the frontend and Rust app, wraps the binary, `.desktop` file and
icon in a small `dot-music-bin` pacman package, and installs it with `pkexec`.
Afterwards launch **dot(.)music** from the app launcher, or run `dot-music`.

Remove it with:

```sh
sudo pacman -R dot-music-bin
```

## Runtime packages

`webkit2gtk-4.1`, `gtk3`, `libayatana-appindicator`, `librsvg`, `gstreamer`,
`gst-plugins-base`, `gst-plugins-good` and `gst-libav` are required. The
GStreamer plugins are what actually decode YouTube's audio/video in WebKitGTK;
without them the player stays silent or shows a black frame.

## What is not available

- System-wide custom playback shortcuts: `global-hotkey` is X11-only. Media
  keys still work through MPRIS; use the Omarchy media widget or the tray menu.
- macOS Immersive extras (system-audio beat sync, lyric alternates) are macOS
  APIs and remain unavailable, as on Windows.
