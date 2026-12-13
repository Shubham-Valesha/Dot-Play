import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ChevronDown,
  ChevronUp,
  Disc3,
  HardDrive,
  Info,
  Keyboard,
  Link2,
  Mic2,
  MonitorPlay,
  Palette,
  Settings,
} from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { Modal } from "./Modal";
import type { FeedbackPrefs } from "../../lib/feedback";
import { IDLE_CHOICES, IS_LINUX, IS_MAC, openImmersive, type IdleMinutes } from "../../lib/immersive";
import { ImmersiveDisplays } from "./ImmersiveDisplays";
import { PhoneRemoteSettings } from "./PhoneRemoteSettings";
import { ScrobbleSettings } from "./ScrobbleSettings";
import { CROSSFADE_CHOICES, setCrossfadeSeconds, useCrossfadeSeconds } from "../../lib/crossfade";
import { BEAT_OFFSET_LIMIT_MS, setBeatOffsetMs, setBeatSyncEnabled, useBeatOffsetMs, useBeatSyncEnabled } from "../../lib/beatSync";
import { isTauriEnvironment } from "../../lib/search";
import { unblockArtist, useBlockedArtists } from "../../lib/blockedArtists";
import { ShortcutSettings } from "./ShortcutSettings";
import {
  getLaunchAtLogin,
  globalShortcutsHint,
  setGlobalShortcutsEnabled,
  setLaunchAtLogin,
  useChosenGlobalKeys,
  useGlobalShortcutsEnabled,
} from "../../lib/desktopSettings";
import {
  DEFAULT_PROVIDERS,
  readProviderSettings,
  resetProviderSettings,
  writeProviderSettings,
  type ProviderSetting,
} from "../../lib/lyricsPrefs";
import {
  setDiscordPresenceEnabled,
  useDiscordPresenceAvailable,
  useDiscordPresenceEnabled,
  useDiscordPresenceStatus,
  type DiscordPresenceStatus,
} from "../../lib/discordPresence";
import { setSongNotificationsEnabled, useSongNotificationsEnabled } from "../../lib/songNotifications";
import { setMeshBackdrop, setThemeMode, useMeshBackdrop, useThemeMode } from "../../lib/artworkTheme";

interface SettingsModalProps {
  feedbackPrefs: FeedbackPrefs;
  onFeedbackChange: (patch: Partial<FeedbackPrefs>) => void;
  immersiveIdle: IdleMinutes;
  onImmersiveIdleChange: (minutes: IdleMinutes) => void;
  isLoggedIn: boolean;
  accountEmail: string | undefined;
  onSignOut: () => void;
  onClose: () => void;
}

interface SwitchRowProps {
  label: string;
  description: string;
  checked: boolean;
  onToggle: () => void;
  disabled?: boolean;
}

function SwitchRow({ label, description, checked, onToggle, disabled }: SwitchRowProps) {
  return (
    <div className="settings-row">
      <div className="settings-row-text">
        <span className="settings-label">{label}</span>
        <span className="settings-desc">{description}</span>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        className={`settings-switch ${checked ? "on" : ""}`}
        onClick={onToggle}
        disabled={disabled}
      >
        <span className="settings-switch-knob" />
      </button>
    </div>
  );
}

function clearArtworkCache() {
  localStorage.removeItem("dot_verified_artwork_cache");
  localStorage.removeItem("dot_music_track_metadata_cache");
  window.location.reload();
}

type SettingsPage = "playback" | "appearance" | "lyrics" | "shortcuts" | "connections" | "immersive" | "storage" | "about";

const SETTINGS_PAGES: { id: SettingsPage; label: string; icon: ReactNode }[] = [
  { id: "playback", label: "Playback", icon: <Disc3 size={16} strokeWidth={2} /> },
  { id: "appearance", label: "Appearance", icon: <Palette size={16} strokeWidth={2} /> },
  { id: "lyrics", label: "Lyrics", icon: <Mic2 size={16} strokeWidth={2} /> },
  { id: "shortcuts", label: "Shortcuts", icon: <Keyboard size={16} strokeWidth={2} /> },
  { id: "connections", label: "Connections", icon: <Link2 size={16} strokeWidth={2} /> },
  { id: "immersive", label: "Immersive", icon: <MonitorPlay size={16} strokeWidth={2} /> },
  { id: "storage", label: "Storage & Account", icon: <HardDrive size={16} strokeWidth={2} /> },
  { id: "about", label: "About", icon: <Info size={16} strokeWidth={2} /> },
];

export function SettingsModal({
  feedbackPrefs,
  onFeedbackChange,
  immersiveIdle,
  onImmersiveIdleChange,
  isLoggedIn,
  accountEmail,
  onSignOut,
  onClose,
}: SettingsModalProps) {
  const [page, setPage] = useState<SettingsPage>("playback");

  return (
    <Modal
      title="Settings"
      icon={<Settings size={18} strokeWidth={2} className="modal-title-icon" />}
      onClose={onClose}
      className="settings-modal"
    >
      <nav className="settings-nav" aria-label="Settings sections">
        {SETTINGS_PAGES.map((p) => (
          <button
            key={p.id}
            type="button"
            className={`settings-nav-item ${page === p.id ? "is-on" : ""}`}
            aria-current={page === p.id ? "page" : undefined}
            onClick={() => setPage(p.id)}
          >
            <span className="settings-nav-icon">{p.icon}</span>
            <span className="settings-nav-label">{p.label}</span>
          </button>
        ))}
      </nav>
      <div className="settings-pane" key={page}>
        <h4 className="settings-pane-title">{SETTINGS_PAGES.find((p) => p.id === page)?.label}</h4>
        {page === "playback" && (
          <>
            <div className="settings-section">
              <span className="settings-section-title">Audio engine</span>
              <div className="settings-row">
                <div className="settings-row-text">
                  <span className="settings-label">Stream Quality</span>
                  <span className="settings-desc">
                    YouTube's player picks the audio stream for each song. DOT Music can't choose it or see its bitrate.
                  </span>
                </div>
                <span className="settings-badge">SET BY YOUTUBE</span>
              </div>
            </div>

            <div className="settings-section">
              <span className="settings-section-title">Player</span>
              <CrossfadeRow />
              <SwitchRow
                label="Player sounds"
                description="Clicks on the player-style wheel, and the Cassette deck's keys, motor and tape"
                checked={feedbackPrefs.sound}
                onToggle={() => onFeedbackChange({ sound: !feedbackPrefs.sound })}
              />
              {IS_MAC && (
                <SwitchRow
                  label="Trackpad haptics"
                  description="Feel each notch on a Force Touch trackpad"
                  checked={feedbackPrefs.haptics}
                  onToggle={() => onFeedbackChange({ haptics: !feedbackPrefs.haptics })}
                />
              )}
              {IS_MAC && isTauriEnvironment() && <BeatSyncRow />}
            </div>

            <BlockedArtists />
          </>
        )}
        {page === "appearance" && <AppearanceSettings />}
        {page === "lyrics" && <LyricsSources />}
        {page === "shortcuts" && <ShortcutSettings />}
        {page === "connections" && (
          <>
            <SongNotificationSettings />
            <DesktopSettings />
            <DiscordSettings />
            <ScrobbleSettings />
            <PhoneRemoteSettings />
          </>
        )}
        {page === "immersive" && (
          <div className="settings-section">
            <span className="settings-section-title">Immersive mode</span>
            <div className="settings-row">
              <div className="settings-row-text">
                <span className="settings-label">Clock and song on your displays</span>
                <span className="settings-desc">Its key works anywhere in the app (Settings, Shortcuts shows it). Esc steps back to the player.</span>
              </div>
              <button
                type="button"
                className="settings-action-btn"
                onClick={() => {
                  onClose();
                  openImmersive();
                }}
              >
                Start
              </button>
            </div>
            <ImmersiveDisplays />
            {IS_MAC && (
              <div className="settings-row">
                <div className="settings-row-text">
                  <span className="settings-label">Start when idle</span>
                  <span className="settings-desc">Like a screensaver, while music plays. Any key or mouse move ends it.</span>
                </div>
                <div className="settings-segmented" role="radiogroup" aria-label="Start when idle">
                  {IDLE_CHOICES.map((minutes) => (
                    <button
                      key={minutes}
                      type="button"
                      role="radio"
                      aria-checked={immersiveIdle === minutes}
                      className={immersiveIdle === minutes ? "is-on" : undefined}
                      onClick={() => onImmersiveIdleChange(minutes)}
                    >
                      {minutes === 0 ? "Off" : `${minutes}m`}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
        {page === "storage" && (
          <>
            <div className="settings-section">
              <span className="settings-section-title">Data & storage</span>
              <div className="settings-row">
                <div className="settings-row-text">
                  <span className="settings-label">Track & Artwork Cache</span>
                  <span className="settings-desc">Optimized WebP local cache for fast loading</span>
                </div>
                <button type="button" className="settings-action-btn" onClick={clearArtworkCache}>
                  Clear Cache
                </button>
              </div>
            </div>

            <div className="settings-section">
              <span className="settings-section-title">Account</span>
              <div className="settings-row">
                <div className="settings-row-text">
                  <span className="settings-label">Status</span>
                  <span className="settings-desc">
                    {isLoggedIn ? accountEmail || "Connected to YouTube Music" : "Offline (Guest Mode)"}
                  </span>
                </div>
                {isLoggedIn ? (
                  <button
                    type="button"
                    className="settings-action-btn"
                    onClick={() => {
                      onClose();
                      onSignOut();
                    }}
                    style={{ color: "var(--red-primary, #ff0055)" }}
                  >
                    Sign Out
                  </button>
                ) : (
                  <span className="settings-status-pill offline">OFFLINE</span>
                )}
              </div>
            </div>
          </>
        )}
        {page === "about" && (
          <div className="settings-section">
            <span className="settings-section-title">About</span>
            <div className="settings-about-box">
              <span className="about-app-name">dot(.)music</span>
              <span className="about-app-ver">Version {__APP_VERSION__} • Apple × Nothing design</span>
            </div>
            {isTauriEnvironment() &&
              (IS_LINUX ? (
                <div className="settings-row">
                  <div className="settings-row-text">
                    <span className="settings-label">Updates</span>
                    <span className="settings-desc">
                      Managed by your package manager. Update dot(.)music with the rest of your system (<code>pacman -Syu</code>).
                    </span>
                  </div>
                </div>
              ) : (
                <UpdateCheck />
              ))}
            {IS_MAC && isTauriEnvironment() && <BeatSyncProbe />}
            {IS_MAC && isTauriEnvironment() && <BeatSyncLive />}
          </div>
        )}
      </div>
    </Modal>
  );
}

/** Checks for a new version on request. One that is found also brings up the update prompt. */
function UpdateCheck() {
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  const check = () => {
    setChecking(true);
    setResult(null);
    invoke<{ version: string } | null>("check_for_update")
      .then((update) =>
        setResult(
          update
            ? `Version ${update.version} is available. Close Settings to install it.`
            : "You have the latest version.",
        ),
      )
      .catch((reason: unknown) =>
        setResult(typeof reason === "string" ? reason : "Couldn't check for updates."),
      )
      .finally(() => setChecking(false));
  };

  return (
    <div className="settings-row">
      <div className="settings-row-text">
        <span className="settings-label">Updates</span>
        <span className="settings-desc" role="status" aria-live="polite">
          {checking ? "Checking…" : (result ?? "dot(.)music also checks by itself every few hours.")}
        </span>
      </div>
      <button type="button" className="settings-action-btn" onClick={check} disabled={checking}>
        Check for updates
      </button>
    </div>
  );
}

/** Spike: taps the app's own audio for 15 s and shows the probe's JSON report. */
function BeatSyncProbe() {
  const [running, setRunning] = useState(false);
  const [report, setReport] = useState<string | null>(null);

  const run = () => {
    setRunning(true);
    setReport(null);
    invoke<unknown>("audio_tap_probe", { seconds: 15 })
      .then((result) => setReport(JSON.stringify(result, null, 2)))
      .catch((err: unknown) => setReport(`Error: ${String(err)}`))
      .finally(() => setRunning(false));
  };

  return (
    <>
      <div className="settings-row">
        <div className="settings-row-text">
          <span className="settings-label">Beat sync probe (experimental)</span>
          <span className="settings-desc">
            Play a song with a clear beat, then run. Takes 15 seconds; macOS may ask for System Audio Recording permission.
          </span>
        </div>
        <button type="button" className="settings-action-btn" onClick={run} disabled={running}>
          {running ? "Listening…" : "Run"}
        </button>
      </div>
      {report !== null && (
        <div className="settings-row" style={{ flexDirection: "column", alignItems: "stretch", gap: 8 }}>
          <pre
            style={{
              maxHeight: 260,
              overflow: "auto",
              margin: 0,
              fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
              fontSize: 11,
              whiteSpace: "pre-wrap",
              wordBreak: "break-word",
              userSelect: "text",
            }}
          >
            {report}
          </pre>
          <button
            type="button"
            className="settings-action-btn"
            style={{ alignSelf: "flex-end" }}
            onClick={() => void navigator.clipboard.writeText(report).catch(() => undefined)}
          >
            Copy report
          </button>
        </div>
      )}
    </>
  );
}

/** One "beat-frame" event from src-tauri/src/beat_engine.rs. */
type BeatFrame = {
  bpm: number | null;
  confidence: number;
  beatIndex: number;
  onset: boolean;
  bass: number;
  mid: number;
  high: number;
  nextBeatIn: number | null;
  nowAge: number;
};

/** Temporary debug readout of the live beat engine: tempo, confidence, a beat dot and band levels. */
function BeatSyncLive() {
  const [running, setRunning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState<BeatFrame | null>(null);
  const dot = useRef<HTMLSpanElement | null>(null);
  const latest = useRef<BeatFrame | null>(null);
  const unlisten = useRef<UnlistenFn | null>(null);
  const beatTimer = useRef<number | undefined>(undefined);
  /** The beat index the pending flash was aimed from. */
  const scheduled = useRef<number | null>(null);

  const teardown = () => {
    unlisten.current?.();
    unlisten.current = null;
    window.clearTimeout(beatTimer.current);
    scheduled.current = null;
    latest.current = null;
  };

  // Show the newest frame at most 10 times a second.
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setShown(latest.current), 100);
    return () => window.clearInterval(id);
  }, [running]);

  // Stop listening and stop the tap when the page closes.
  useEffect(
    () => () => {
      if (!unlisten.current) return;
      teardown();
      void invoke("beat_sync_stop").catch(() => undefined);
    },
    [],
  );

  const onFrame = (frame: BeatFrame) => {
    latest.current = frame;
    if (frame.nextBeatIn === null) {
      scheduled.current = null;
      return;
    }
    // Re-aim the one pending flash when the beat count moves or a prediction first appears.
    if (scheduled.current === frame.beatIndex) return;
    scheduled.current = frame.beatIndex;
    window.clearTimeout(beatTimer.current);
    beatTimer.current = window.setTimeout(
      () => dot.current?.animate([{ opacity: 1 }, { opacity: 0.25 }], { duration: 150, easing: "ease-out" }),
      Math.max(0, frame.nextBeatIn * 1000),
    );
  };

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      unlisten.current = await listen<BeatFrame>("beat-frame", (event) => onFrame(event.payload));
      await invoke("beat_sync_start");
      setRunning(true);
    } catch (err: unknown) {
      teardown();
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  const stop = async () => {
    setBusy(true);
    teardown();
    setRunning(false);
    setShown(null);
    await invoke("beat_sync_stop").catch(() => undefined);
    setBusy(false);
  };

  const bar = (label: string, value: number) => (
    <span title={`${label} ${value.toFixed(3)}`} style={{ display: "inline-flex", alignItems: "flex-end", height: 18, width: 6, background: "rgba(255,255,255,0.12)", borderRadius: 2 }}>
      <span style={{ width: "100%", height: `${Math.min(100, value * 100)}%`, background: "currentColor", borderRadius: 2 }} />
    </span>
  );

  return (
    <div className="settings-row">
      <div className="settings-row-text">
        <span className="settings-label">Live beat (debug)</span>
        <span className="settings-desc">
          {error ??
            (running
              ? `${shown?.bpm != null ? shown.bpm.toFixed(1) : "—"} BPM · ${Math.round((shown?.confidence ?? 0) * 100)}% confident`
              : "Taps dot-music's own audio and tracks the beat live.")}
        </span>
      </div>
      {running && (
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6, marginRight: 10 }}>
          <span ref={dot} style={{ width: 10, height: 10, borderRadius: "50%", background: "currentColor", opacity: 0.25 }} />
          {bar("bass", shown?.bass ?? 0)}
          {bar("mid", shown?.mid ?? 0)}
          {bar("high", shown?.high ?? 0)}
        </span>
      )}
      <button type="button" className="settings-action-btn" onClick={() => void (running ? stop() : start())} disabled={busy}>
        {running ? "Stop" : "Start"}
      </button>
    </div>
  );
}

/** The order lyrics providers are tried in, and which ones are on. */
function LyricsSources() {
  const [known, setKnown] = useState<string[]>(DEFAULT_PROVIDERS);
  const [settings, setSettings] = useState<ProviderSetting[]>(() => readProviderSettings(DEFAULT_PROVIDERS));

  useEffect(() => {
    if (!isTauriEnvironment()) return;
    let cancelled = false;
    void invoke<string[]>("lyrics_providers")
      .then((names) => {
        if (cancelled || !Array.isArray(names)) return;
        const list = names.filter((name): name is string => typeof name === "string" && name.length > 0);
        if (list.length === 0) return;
        setKnown(list);
        setSettings(readProviderSettings(list));
      })
      .catch((err: unknown) => {
        console.warn("[DOT Music] lyrics_providers failed, using the default order:", err);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const enabledCount = settings.filter((setting) => setting.on).length;

  const update = (next: ProviderSetting[]) => {
    setSettings(next);
    writeProviderSettings(next);
  };

  const toggle = (index: number) => {
    const setting = settings[index];
    if (!setting || (setting.on && enabledCount <= 1)) return;
    update(settings.map((item, i) => (i === index ? { ...item, on: !item.on } : item)));
  };

  const move = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= settings.length) return;
    const next = [...settings];
    [next[index], next[target]] = [next[target], next[index]];
    update(next);
  };

  const reset = () => {
    resetProviderSettings();
    setSettings(readProviderSettings(known));
  };

  return (
    <div className="settings-section">
      <span className="settings-section-title">Sources</span>
      <span className="settings-note">Tried in this order when a song's lyrics load. At least one stays on.</span>
      {settings.map((setting, index) => (
        <div className="settings-row settings-lyrics-source" key={setting.name}>
          <div className="settings-row-text">
            <span className="settings-label">{setting.name}</span>
          </div>
          <div className="settings-lyrics-actions">
            <button
              type="button"
              className="settings-icon-btn"
              onClick={() => move(index, -1)}
              disabled={index === 0}
              aria-label={`Move ${setting.name} up`}
              title="Move up"
            >
              <ChevronUp size={16} />
            </button>
            <button
              type="button"
              className="settings-icon-btn"
              onClick={() => move(index, 1)}
              disabled={index === settings.length - 1}
              aria-label={`Move ${setting.name} down`}
              title="Move down"
            >
              <ChevronDown size={16} />
            </button>
            <button
              type="button"
              role="switch"
              aria-checked={setting.on}
              aria-label={`${setting.name} lyrics source`}
              className={`settings-switch ${setting.on ? "on" : ""}`}
              disabled={setting.on && enabledCount <= 1}
              onClick={() => toggle(index)}
            >
              <span className="settings-switch-knob" />
            </button>
          </div>
        </div>
      ))}
      <div className="settings-lyrics-reset">
        <button type="button" className="settings-action-btn" onClick={reset}>
          Reset to default
        </button>
      </div>
    </div>
  );
}

/** A system notification when a new song starts in the background. Off by default. */
function SongNotificationSettings() {
  const enabled = useSongNotificationsEnabled();
  return (
    <div className="settings-section">
      <span className="settings-section-title">Notifications</span>
      <SwitchRow
        label="Announce each new song"
        description="A notification with the song and artist when a new song starts while DOT Music is not in front."
        checked={enabled}
        onToggle={() => setSongNotificationsEnabled(!enabled)}
      />
    </div>
  );
}

/** Opening at login and system-wide playback keys. Both off by default. */
function DesktopSettings() {
  const shortcutsOn = useGlobalShortcutsEnabled();
  const chosenGlobalKeys = useChosenGlobalKeys();
  const [shortcutProblem, setShortcutProblem] = useState<string | null>(null);
  const [atLogin, setAtLogin] = useState(false);
  useEffect(() => {
    let live = true;
    void getLaunchAtLogin().then((on) => {
      if (live) setAtLogin(on);
    });
    return () => {
      live = false;
    };
  }, []);
  if (!isTauriEnvironment()) return null;
  return (
    <div className="settings-section">
      <span className="settings-section-title">Desktop</span>
      <SwitchRow
        label="Open at login"
        description={`DOT Music opens by itself when you sign in to this ${IS_MAC ? "Mac" : "computer"}.`}
        checked={atLogin}
        onToggle={() => {
          const next = !atLogin;
          setAtLogin(next);
          void setLaunchAtLogin(next).catch(() => setAtLogin(!next));
        }}
      />
      <SwitchRow
        label="System-wide playback keys"
        description={shortcutProblem ?? globalShortcutsHint(IS_MAC, chosenGlobalKeys)}
        checked={shortcutsOn}
        onToggle={() => void setGlobalShortcutsEnabled(!shortcutsOn).then(setShortcutProblem)}
      />
    </div>
  );
}

/** Discord status: what's playing, shown on the listener's Discord profile. Off by default. */
function DiscordSettings() {
  const available = useDiscordPresenceAvailable();
  const enabled = useDiscordPresenceEnabled();
  const status = useDiscordPresenceStatus();
  if (available === null) return null;
  return (
    <div className="settings-section">
      <span className="settings-section-title">Discord</span>
      {available ? (
        <SwitchRow
          label="Show what you're listening to"
          description={enabled ? discordStatusText(status) : `Your Discord profile shows the song while it plays, through the Discord app on this ${IS_MAC ? "Mac" : "PC"}. Pausing clears it.`}
          checked={enabled}
          onToggle={() => setDiscordPresenceEnabled(!enabled)}
        />
      ) : (
        <div className="settings-row">
          <div className="settings-row-text">
            <span className="settings-label">Show what you're listening to</span>
            <span className="settings-desc">Not available in this build.</span>
          </div>
        </div>
      )}
    </div>
  );
}

/** What the Discord row says while the switch is on, so a missing status explains itself. */
function discordStatusText(status: DiscordPresenceStatus): string {
  switch (status.kind) {
    case "shown":
      return `Showing “${status.title}” on your Discord profile.`;
    case "cleared":
      return "Connected to Discord. The status shows while a song plays.";
    case "no-discord":
      return "Couldn't reach the Discord app. Open Discord; DOT Music tries again every 30 seconds.";
    case "error":
      return `Discord didn't accept the status: ${status.message}`;
    default:
      return "Play a song to show it on your Discord profile.";
  }
}

/** Beat sync for Kinetic lyrics; off on systems the tap can't run on. */
function BeatSyncRow() {
  const enabled = useBeatSyncEnabled();
  const offset = useBeatOffsetMs();
  const [supported, setSupported] = useState(true);
  useEffect(() => {
    let live = true;
    void invoke<{ running: boolean; supported: boolean }>("beat_sync_status")
      .then((status) => live && setSupported(status.supported))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, []);
  return (
    <>
      <SwitchRow
        label="Sync visuals to the beat"
        description={
          supported
            ? "Kinetic lyrics move with the music's real beat. Listens only to dot-music's own playback, on your Mac. macOS asks for System Audio Recording permission the first time."
            : "Kinetic lyrics move with the music's real beat. Needs macOS 14.2 or later."
        }
        checked={enabled && supported}
        onToggle={() => setBeatSyncEnabled(!enabled)}
        disabled={!supported}
      />
      {enabled && supported && (
        <div className="settings-row">
          <div className="settings-row-text">
            <span className="settings-label">Beat timing</span>
            <span className="settings-desc">
              Visuals landing before the beat: move them later. After it: earlier. Bluetooth headphones usually need later.
            </span>
          </div>
          <div className="settings-lyrics-actions" role="group" aria-label="Beat timing">
            <button
              type="button"
              className="settings-icon-btn"
              aria-label="Earlier"
              title="Earlier"
              disabled={offset <= -BEAT_OFFSET_LIMIT_MS}
              onClick={() => setBeatOffsetMs(offset - 10)}
            >
              −
            </button>
            <button
              type="button"
              className="settings-action-btn"
              style={{ minWidth: 84, fontVariantNumeric: "tabular-nums" }}
              title="Reset"
              onClick={() => setBeatOffsetMs(0)}
            >
              {offset === 0 ? "On time" : `${offset > 0 ? "+" : ""}${offset} ms`}
            </button>
            <button
              type="button"
              className="settings-icon-btn"
              aria-label="Later"
              title="Later"
              disabled={offset >= BEAT_OFFSET_LIMIT_MS}
              onClick={() => setBeatOffsetMs(offset + 10)}
            >
              +
            </button>
          </div>
        </div>
      )}
    </>
  );
}

/** Artists kept out of radio, autoplay and Home (blocked from a song's menu), with a way back. */
function BlockedArtists() {
  const artists = useBlockedArtists();
  return (
    <div className="settings-section">
      <span className="settings-section-title">Artists you don't want played</span>
      {artists.length === 0 ? (
        <span className="settings-note">
          None. Right-click a song and choose "Don't Play" to keep its artist out of radio, autoplay and Home.
        </span>
      ) : (
        artists.map((artist) => (
          <div key={artist.browseId || artist.name} className="settings-row">
            <div className="settings-row-text">
              <span className="settings-label">{artist.name}</span>
            </div>
            <button type="button" className="settings-action-btn" onClick={() => unblockArtist(artist)}>
              Allow
            </button>
          </div>
        ))
      )}
    </div>
  );
}

function CrossfadeRow() {
  const seconds = useCrossfadeSeconds();
  return (
    <div className="settings-row">
      <div className="settings-row-text">
        <span className="settings-label">Crossfade</span>
        <span className="settings-desc">Blend the end of each song into the next. Not with repeat one or "stop after this song".</span>
      </div>
      <div className="settings-segmented" role="radiogroup" aria-label="Crossfade">
        {CROSSFADE_CHOICES.map((choice) => (
          <button
            key={choice}
            type="button"
            role="radio"
            aria-checked={seconds === choice}
            className={seconds === choice ? "is-on" : undefined}
            onClick={() => setCrossfadeSeconds(choice)}
          >
            {choice === 0 ? "Off" : `${choice}s`}
          </button>
        ))}
      </div>
    </div>
  );
}

function AppearanceSettings() {
  const mode = useThemeMode();
  const mesh = useMeshBackdrop();
  return (
    <div className="settings-section">
      <span className="settings-section-title">Theme</span>
      <div className="settings-row">
        <div className="settings-row-text">
          <span className="settings-label">App colours</span>
          <span className="settings-desc">
            Artwork tints the whole app with the colours of the song that's playing. Fixed keeps black and Nothing red.
          </span>
        </div>
        <div className="settings-segmented" role="radiogroup" aria-label="App colours">
          <button
            type="button"
            role="radio"
            aria-checked={mode === "artwork"}
            className={mode === "artwork" ? "is-on" : undefined}
            onClick={() => setThemeMode("artwork")}
          >
            Artwork
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={mode === "fixed"}
            className={mode === "fixed" ? "is-on" : undefined}
            onClick={() => setThemeMode("fixed")}
          >
            Fixed
          </button>
        </div>
      </div>
      <SwitchRow
        label="Moving colour backdrop"
        description="Soft shapes in the album's colours drift slowly behind the app. Stays still with Reduce Motion."
        checked={mesh}
        onToggle={() => setMeshBackdrop(!mesh)}
      />
    </div>
  );
}
