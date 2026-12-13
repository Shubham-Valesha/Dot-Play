# dot(.)music: a YouTube Music desktop app for Mac, Windows and Linux

![dot(.)music, a YouTube Music desktop player, showing synced lyrics](docs/social-preview.png)

**dot(.)music is a free, open-source YouTube Music desktop app for macOS, Windows and Linux.** It plays your YouTube Music library in its own small, fast window, with word-synced lyrics, four player styles (including a spinning vinyl and a cassette deck), a phone remote, and Listen Together rooms for listening with friends in sync.

[**Download for Mac or Windows**](https://dot-music.anshbhatt.space/#install) · [Website](https://dot-music.anshbhatt.space) · [Latest release](https://github.com/ansh-logics/Dot-Play/releases/latest) · [Report an issue](https://github.com/ansh-logics/Dot-Play/issues)

If you like it, a star helps other people find it.

## Features

- **Word-synced lyrics.** Lyrics light up word by word as the song plays. Songs without real timing show as plain text.
- **Kinetic lyrics.** Lyrics cut like a music video, moving on the beat, in five styles (Edit, Fade, Lens, Dust and Typewriter) with a look picked from the song's genre.
- **Four player styles.** Apple (frosted glass in your album's colours), Nothing (dot matrix), Vinyl (a record that spins up and coasts to a stop) and Cassette (a hi-fi deck with a tape counter).
- **Listen Together.** Start a room, send a link, and up to 15 friends hear the same second of the same song, each in their own app. No audio is sent between you.
- **Phone Remote.** Scan a QR code and control the player from your phone's browser over any network. End-to-end encrypted, nothing to install.
- **Playlist import.** Paste a public playlist or album link from Spotify, Apple Music, Deezer or YouTube, or a plain list of songs, and each song is matched on YouTube Music.
- **Immersive mode.** A full-screen clock, big synced lyrics or the artwork across as many displays as you like. It can start by itself as a screensaver on Mac.
- **Menu bar mini player.** One click away, and it uses no memory while it is closed.
- **Native controls.** Media keys, AirPods, Control Center and the lock screen.
- **Small and fast.** Built with Tauri and Rust instead of a bundled browser: the app is about 17 MB and the download about 6 MB.
- **Automatic updates** on Mac and Windows; on Linux the package manager handles them.

| Apple style | Vinyl style |
| --- | --- |
| ![dot(.)music in the Apple style with synced lyrics](site/public/shots/app-apple.jpg) | ![dot(.)music in the Vinyl style with a spinning record](site/public/shots/app-vinyl.jpg) |

| Cassette style | Immersive mode |
| --- | --- |
| ![dot(.)music in the Cassette style, a hi-fi tape deck](site/public/shots/app-cassette.jpg) | ![Immersive mode showing big synced lyrics on a second display](site/public/shots/immersive-lyrics.jpg) |

## Install

### macOS

Requires a Mac with Apple silicon (M1 or later) and macOS 13 Ventura or newer.

The fastest way is one command in Terminal. It downloads the latest release from GitHub, checks it, puts it in Applications and opens it:

```bash
curl -fsSL https://dot-music.anshbhatt.space/install.sh | sh
```

You can [read the script](site/public/install.sh) first. Or download the `.dmg` from the [latest release](https://github.com/ansh-logics/Dot-Play/releases/latest) and drag dot-music into Applications. The app is not yet signed with a paid Apple Developer ID, so the first launch is blocked: open it once, then go to **System Settings → Privacy & Security** and click **Open Anyway**.

### Windows

Requires 64-bit Windows 10 or 11.

Download the installer (`.exe`) from the newest `windows-v*` entry on the [releases page](https://github.com/ansh-logics/Dot-Play/releases) and run it. The installer is not code-signed yet, so SmartScreen may stop it: click **More info**, then **Run anyway**. Updates install themselves after that.

### Linux

Requires a GTK/WebKitGTK desktop (built and tested on Omarchy/Hyprland under Wayland). There is no prebuilt release yet; build it from source:

```bash
npm ci
packaging/linux/build-package.sh
```

That builds the app and installs it as a small pacman package, so **dot(.)music** shows up in the app launcher with its icon and updates with the rest of your system. See [`packaging/linux/README.md`](packaging/linux/README.md) for the runtime packages and what the Linux build does and does not support.

## FAQ

**Is it free?** Yes. dot(.)music is free and the code is in this repository.

**Do I need a YouTube Music account?** You sign in with your own YouTube Music account inside the app, so your library, playlists and history come with you.

**Is this an official YouTube Music app?** No. dot(.)music is an independent project and is not affiliated with or endorsed by YouTube or Google.

**Is there a Linux or Intel Mac version?** Linux runs from source today (see [Install → Linux](#linux)): MPRIS media keys, the tray and the desktop launcher all work, while a few macOS-only extras (system-audio beat sync, lyric alternates) do not. There is no Intel Mac version.

More answers are on the [website](https://dot-music.anshbhatt.space/#faq).

## Guides

- [YouTube Music desktop app for Mac](https://dot-music.anshbhatt.space/youtube-music-desktop-app-mac)
- [YouTube Music desktop app for Windows](https://dot-music.anshbhatt.space/youtube-music-desktop-app-windows)
- [Synced lyrics for YouTube Music](https://dot-music.anshbhatt.space/youtube-music-synced-lyrics)
- [Listen to YouTube Music together](https://dot-music.anshbhatt.space/listen-to-youtube-music-together)
- [Import a Spotify playlist into YouTube Music](https://dot-music.anshbhatt.space/import-spotify-playlist-to-youtube-music)
- [Control YouTube Music from your phone](https://dot-music.anshbhatt.space/youtube-music-phone-remote)

## How it works

```text
React interface
  -> Tauri commands for desktop search and library data
  -> normalized track and playlist data
  -> YouTube IFrame Player API for playback
  -> player events synchronized back into React state
```

The visible player is dot(.)music's own interface. A hidden YouTube player is the playback engine: it supplies the real playback state, current time, duration and error events. dot(.)music does not host music files or bypass content restrictions; what can be played remains subject to YouTube's embedding and rights rules.

## Tech stack

| Layer | Technology |
| --- | --- |
| Desktop application | Tauri 2 |
| Frontend | React 19, TypeScript, Vite |
| Native layer | Rust |
| Playback | YouTube IFrame Player API |
| Website | Vite and React, in [`site/`](site) |

## Build from source

### Prerequisites

- Node.js 20 or newer
- Rust toolchain
- Xcode Command Line Tools on macOS
- `webkit2gtk-4.1`, `gtk3`, `libayatana-appindicator` and the GStreamer plugin packages on Linux (see [`packaging/linux/README.md`](packaging/linux/README.md))

### Run in the browser

```bash
npm install
npm run dev
```

### Run as the desktop app

```bash
npm run tauri dev
```

### Validate a production build

```bash
npm run build
npm run lint
npm test
cargo check --manifest-path src-tauri/Cargo.toml
```

## Releases and auto-update

Installed apps update themselves from GitHub Releases (`tauri-plugin-updater`). A release build
checks `releases/latest/download/latest.json` shortly after launch and every 6 hours, verifies the
download against the public key in `src-tauri/tauri.conf.json`, and offers "Restart to update".

To publish a release:

1. Bump `version` in `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml`, then commit.
2. Write the release notes to a Markdown file.
3. Run `scripts/release.sh notes.md`. It builds, signs the update, writes `latest.json` and
   creates the GitHub release with the `.dmg` (first installs) and the `.app.tar.gz` (updates).

The private signing key lives at `~/.tauri/dot-music.key` and is never committed. Keep a backup:
without it, installed apps can't be updated, and a new key means everyone reinstalls by hand.

## Contributing

Bug reports and ideas are very welcome: [open an issue](https://github.com/ansh-logics/Dot-Play/issues).

## License

[MIT](LICENSE). Song titles, lyrics and cover art belong to their artists and labels.

## Author

**Ansh Bhatt**

Full-stack developer and builder of dot(.)music

Email: [anshbhatt140@icloud.com](mailto:anshbhatt140@icloud.com)

## Acknowledgements

dot(.)music uses the YouTube IFrame Player API for playback. YouTube and YouTube Music are trademarks of their respective owners. dot(.)music is an independent project and is not affiliated with or endorsed by YouTube or Google.
