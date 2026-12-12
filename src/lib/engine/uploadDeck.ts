import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { DeckError, DeckStats, DeckTrack, PlaybackDeck, PlaybackState } from "./deck";

/**
 * Playing the listener's own uploads. YouTube's embedded player refuses private uploads (it
 * reports them as "embedding not allowed"), so they play on the real YouTube Music page in a
 * hidden window that the app drives (src-tauri/src/upload_player.rs). `hybridDeck` makes one
 * deck out of the YouTube player and that page: every song goes to YouTube first unless it's a
 * known upload, and a song YouTube refuses is tried as an upload before the error is passed on.
 */

// ---- Which songs are uploads ------------------------------------------------------------

const KNOWN_KEY = "dot_upload_ids";
const MAX_KNOWN = 2000;
let known: Set<string> | null = null;

function knownUploads(): Set<string> {
  if (known) return known;
  known = new Set();
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KNOWN_KEY) ?? "[]");
    if (Array.isArray(saved)) saved.forEach((id) => typeof id === "string" && known!.add(id));
  } catch {
    /* start empty */
  }
  return known;
}

/** A song already seen in the Uploads tab, or played as an upload before. */
export function isKnownUpload(videoId: string): boolean {
  return knownUploads().has(videoId);
}

/** Remembers uploads, so they skip the attempt on YouTube's player next time. */
export function rememberUploads(videoIds: string[]): void {
  const set = knownUploads();
  const before = set.size;
  videoIds.forEach((id) => id && set.add(id));
  if (set.size === before) return;
  try {
    localStorage.setItem(KNOWN_KEY, JSON.stringify([...set].slice(-MAX_KNOWN)));
  } catch {
    /* kept for this run only */
  }
}

/** Asks YouTube Music whether a song is one of the listener's own uploads; rejects when not. */
export const checkOwnUpload = (videoId: string) => invoke<number>("check_own_upload", { videoId });

// ---- The hidden YouTube Music page ----------------------------------------------------------

/** The little the hybrid deck needs from whatever plays an upload (the page, or a test's fake). */
export interface UploadEngine {
  start(videoId: string, startSeconds: number, autoplay: boolean): void;
  stop(): void;
  play(): void;
  pause(): void;
  seek(seconds: number): void;
  position(): number;
  duration(): number;
  /** 0–100. */
  setVolume(volume: number): void;
  setMuted(muted: boolean): void;
  setRate(rate: number): void;
  loadedFraction(): number | null;
}

/** What the page reports (the "upload-player-state" event). */
interface PageReport {
  deck: number;
  videoId: string;
  state: "buffering" | "playing" | "paused" | "ended" | "error";
  position: number;
  duration: number;
  buffered: number;
}

type EngineEvents = { current: { state: (state: PlaybackState) => void; failed: () => void } | null };

const engines = new Map<number, UploadEngine>();

/** A deck's hidden YouTube Music page as an engine; one per deck, reporting to whatever `on` holds now. */
export function pageEngine(deck: number, on: EngineEvents): UploadEngine {
  const existing = engines.get(deck);
  if (existing) return existing;

  /** False while stopped, so a late report from a closing page isn't passed on. */
  let live = false;
  let videoId = "";
  let volume = 100;
  let muted = false;
  let rate = 1;
  /** The page's last word, and when it came: the position is carried forward from there. */
  let last = { state: "buffering" as PageReport["state"], position: 0, duration: 0, buffered: 0, at: 0 };

  const control = (action: string, value = 0) => void invoke("upload_player_control", { deck, action, value }).catch(() => {});

  void listen<PageReport>("upload-player-state", ({ payload }) => {
    if (!live || payload.deck !== deck || payload.videoId !== videoId) return;
    const changed = payload.state !== last.state;
    last = { state: payload.state, position: payload.position, duration: payload.duration, buffered: payload.buffered, at: performance.now() };
    if (payload.state === "error") on.current?.failed();
    else if (changed) on.current?.state(payload.state);
  });

  const engine: UploadEngine = {
    start: (id, startSeconds, autoplay) => {
      live = true;
      videoId = id;
      last = { state: "buffering", position: startSeconds, duration: 0, buffered: 0, at: performance.now() };
      invoke("upload_player_load", { deck, videoId: id, startSeconds, autoplay, volume, muted, rate }).catch(() => {
        if (live && videoId === id) on.current?.failed();
      });
    },
    stop: () => {
      live = false;
      videoId = "";
      void invoke("upload_player_stop", { deck }).catch(() => {});
    },
    play: () => control("play"),
    pause: () => control("pause"),
    seek: (seconds) => {
      last = { ...last, position: seconds, at: performance.now() };
      control("seek", seconds);
    },
    // Reports come a few times a second (less when the page's window is throttled), so the
    // position between them is worked out from the clock.
    position: () => {
      if (last.state !== "playing") return last.position;
      const now = last.position + ((performance.now() - last.at) / 1000) * rate;
      return last.duration > 0 ? Math.min(now, last.duration) : now;
    },
    duration: () => last.duration,
    setVolume: (next) => {
      volume = next;
      if (live) control("volume", next);
    },
    setMuted: (next) => {
      muted = next;
      if (live) control("muted", next ? 1 : 0);
    },
    setRate: (next) => {
      rate = next;
      if (live) control("rate", next);
    },
    loadedFraction: () => (last.duration > 0 ? last.buffered : null),
  };
  engines.set(deck, engine);
  return engine;
}

// ---- One deck out of both ------------------------------------------------------------------

/** YouTube's error codes for a song its embedded player won't play: what an upload gives. */
const REFUSED_BY_YOUTUBE = new Set([100, 101, 150]);

const UPLOAD_FAILED: DeckError = {
  message: "This upload couldn't be played.",
  unplayable: true,
  reason: "your upload couldn't be loaded.",
};

export interface HybridOptions {
  events: { onStateChange: (state: PlaybackState) => void; onError: (error: DeckError) => void };
  /** How the deck's first song starts when nothing asked for it by `load` (a restored session). */
  first: { startSeconds: number; autoplay: boolean };
  /** Resolves when the song is one of the listener's uploads, rejects when it isn't. */
  check?: (videoId: string) => Promise<unknown>;
  isUpload?: (videoId: string) => boolean;
  remember?: (videoId: string) => void;
}

export interface HybridDeck {
  deck: PlaybackDeck;
  /** The song the deck's slot now holds (it may arrive this way without a `load`). */
  wants(videoId: string | undefined): void;
  youtubeState(state: PlaybackState): void;
  youtubeFailed(code: number, error: DeckError): void;
  uploadState(state: PlaybackState): void;
  uploadFailed(): void;
}

export function hybridDeck(youtube: PlaybackDeck, upload: UploadEngine, options: HybridOptions): HybridDeck {
  const check = options.check ?? checkOwnUpload;
  const isUpload = options.isUpload ?? isKnownUpload;
  const remember = options.remember ?? ((id: string) => rememberUploads([id]));

  let active: "youtube" | "upload" = "youtube";
  let wanted: string | null = null;
  /** How the wanted song was last asked for by `load`. */
  let asked: { videoId: string; startSeconds: number; autoplay: boolean } | null = null;
  /** Counts starts, so a slow answer for an earlier song is dropped. */
  let ticket = 0;
  let everWanted = false;
  /** An upload that stops loading is started once more before it counts as failed. */
  let retried = false;
  let rate = 1;

  const playUpload = (videoId: string, startSeconds: number, autoplay: boolean) => {
    active = "upload";
    ticket += 1;
    try {
      youtube.pause();
    } catch {
      /* the player has nothing loaded yet */
    }
    options.events.onStateChange("buffering");
    upload.start(videoId, startSeconds, autoplay);
  };

  const toYoutube = () => {
    ticket += 1;
    if (active === "upload") upload.stop();
    active = "youtube";
  };

  const deck: PlaybackDeck = {
    get source() {
      return active;
    },
    load: (track: DeckTrack, { startSeconds = 0, autoplay }) => {
      everWanted = true;
      wanted = track.videoId;
      asked = { videoId: track.videoId, startSeconds, autoplay };
      retried = false;
      if (isUpload(track.videoId)) {
        playUpload(track.videoId, startSeconds, autoplay);
      } else {
        toYoutube();
        youtube.load(track, { startSeconds, autoplay });
      }
    },
    play: () => (active === "upload" ? upload.play() : youtube.play()),
    pause: () => (active === "upload" ? upload.pause() : youtube.pause()),
    seek: (seconds) => (active === "upload" ? upload.seek(seconds) : youtube.seek(seconds)),
    position: () => (active === "upload" ? upload.position() : youtube.position()),
    duration: () => (active === "upload" ? upload.duration() : youtube.duration()),
    // Both hear every volume, mute and speed change, so a switch between them carries it over.
    setVolume: (volume) => {
      upload.setVolume(volume);
      youtube.setVolume(volume);
    },
    setMuted: (muted) => {
      upload.setMuted(muted);
      youtube.setMuted(muted);
    },
    setRate: (next) => {
      rate = next;
      upload.setRate(next);
      youtube.setRate(next);
    },
    stats: (): DeckStats | undefined =>
      active === "upload"
        ? { source: "upload", videoId: wanted, loadedFraction: upload.loadedFraction(), quality: null, rate, bufferingEvents: 0 }
        : youtube.stats?.(),
  } as PlaybackDeck;

  return {
    deck,
    wants: (videoId) => {
      const first = !everWanted;
      if (!videoId || videoId === wanted) return;
      everWanted = true;
      wanted = videoId;
      asked = null;
      retried = false;
      if (isUpload(videoId)) {
        // A song that arrives without `load` starts from the top and plays, as it does on YouTube's player.
        const how = first ? options.first : { startSeconds: 0, autoplay: true };
        playUpload(videoId, how.startSeconds, how.autoplay);
      } else {
        toYoutube();
      }
    },
    youtubeState: (state) => {
      if (active === "youtube") options.events.onStateChange(state);
    },
    youtubeFailed: (code, error) => {
      // While an upload plays, YouTube's player may still complain about that same song.
      if (active === "upload") return;
      const videoId = wanted;
      if (!videoId || !REFUSED_BY_YOUTUBE.has(code)) {
        options.events.onError(error);
        return;
      }
      // Is it one of the listener's uploads? Then it plays on the page; if not, YouTube's own
      // error stands.
      const mine = ++ticket;
      const how = asked?.videoId === videoId ? asked : { startSeconds: 0, autoplay: true };
      check(videoId).then(
        () => {
          if (mine !== ticket) return;
          remember(videoId);
          playUpload(videoId, how.startSeconds, how.autoplay);
        },
        () => {
          if (mine === ticket) options.events.onError(error);
        },
      );
    },
    uploadState: (state) => {
      if (active === "upload") options.events.onStateChange(state);
    },
    uploadFailed: () => {
      if (active !== "upload" || !wanted) return;
      if (retried) {
        options.events.onError(UPLOAD_FAILED);
        return;
      }
      retried = true;
      playUpload(wanted, upload.position(), true);
    },
  };
}
