import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from "react";
import { Clock, Image, MessageSquareQuote, Monitor, Pause, Play, SkipBack, SkipForward, Type, X } from "lucide-react";
import { MiniVinyl } from "../components/vinyl/MiniVinyl";
import { activeRowIndex, type LyricRow } from "../components/now-playing/lyricRows";
import { AmLyricsPanel } from "../components/now-playing/AmLyricsPanel";
import { useReducedMotion } from "motion/react";
import { closeImmersive, leaveToPlayer, setDisplayOn, type ImmersiveView } from "../lib/immersive";
import type { PlayerSkinId } from "../lib/playerSkins";
import { loadArtworkPalette, useArtworkPalette, type ArtworkPalette } from "../lib/useArtworkPalette";
import { usePosition } from "../tray/usePosition";
import { formatTime, media, type NowPlaying } from "../tray/types";
import { Cover } from "./Cover";
import { CassetteArt, CassetteStage } from "./CassetteSaver";
import { KineticLyrics, KINETIC_STYLES, useKineticStyle, type KineticStyle, type StyleChoice } from "./KineticLyrics";
import { buildKineticWords } from "../lib/kineticWords";
import {
  MOODS,
  MOOD_ORDER,
  accentFor,
  motionAmount,
  setMoodOverride,
  setMotionLevel,
  useMotionLevel,
  type Mood,
  type MotionLevel,
} from "../lib/songMood";
import { useSongMood, type SongMood } from "./useSongMood";
import { useBeat, useBeatSyncEnabled, type BeatLive } from "../lib/beatSync";
import {
  SCREEN,
  clockParts,
  useDisplays,
  useFreshNowPlaying,
  useImmersiveData,
  useLyricRows,
  useNow,
  useScreenView,
  type DisplaysState,
  type LyricsResult,
} from "./hooks";

/** The controls and the pointer hide after this long without the mouse moving. */
const CONTROLS_HIDE_MS = 2600;

const VIEWS: Array<{ id: ImmersiveView; label: string; Icon: typeof Clock }> = [
  { id: "stage", label: "Clock", Icon: Clock },
  { id: "lyrics", label: "Lyrics", Icon: MessageSquareQuote },
  { id: "kinetic", label: "Kinetic", Icon: Type },
  { id: "art", label: "Artwork", Icon: Image },
];

/** Auto, then each mood, then back to Auto. */
function nextMood(current: SongMood, trackKey: string) {
  const order: Array<Mood | null> = [null, ...MOOD_ORDER];
  const at = order.indexOf(current.overridden ? current.mood : null);
  setMoodOverride(trackKey, order[(at + 1) % order.length]);
}

/**
 * One display in immersive mode: the clock with the song (the stage), the lyrics, or the
 * artwork. Each display picks its own view; the look follows the player style.
 */
export function Immersive() {
  const { np, state } = useImmersiveData();
  const [view, setView] = useScreenView();
  const [styleChoice, setStyleChoice] = useKineticStyle();
  const skin: PlayerSkinId = state?.skin ?? "apple";
  const position = usePosition(useFreshNowPlaying(np));
  const now = useNow();
  const controls = useControlsReveal();
  const displays = useDisplays();
  const displayCount = displays.count;

  // The stage shows the current line itself when there's no other display for lyrics.
  const inlineLyric = view === "stage" && displayCount === 1;
  const lyrics = useLyricRows(np, view === "lyrics" || view === "kinetic" || inlineLyric);
  // Line-synced songs (no word timing) can only use Dust, in its line mode.
  const lineOnly = lyrics.status === "synced" && !lyrics.data.hasWordTiming;
  const lyricsData = lyrics.status === "synced" ? lyrics.data : null;
  const kineticWords = useMemo(() => (lyricsData ? buildKineticWords(lyricsData.lines) : []), [lyricsData]);
  const songMood = useSongMood(np, kineticWords, view === "kinetic");
  const kineticStyle: KineticStyle = lineOnly ? "dust" : styleChoice === "auto" ? MOODS[songMood.mood].style : styleChoice;
  const motionLevel = useMotionLevel();
  const amount = motionAmount(songMood.mood, motionLevel);
  const reduceMotion = useReducedMotion() ?? false;
  const beatSync = useBeatSyncEnabled();

  const art = np?.artworkUrl ?? null;
  const shownPalette = useArtworkPalette(art ?? undefined);
  const zoom = shownPalette?.zoom ?? 1;
  // When the shown artwork can't be read, the colours come from YouTube's standard frame for the
  // song (always readable), so the accent and tint still follow the cover.
  const videoId = np?.videoId ?? null;
  const [backup, setBackup] = useState<{ id: string; palette: ArtworkPalette } | null>(null);
  useEffect(() => {
    if (shownPalette || !videoId) return;
    let cancelled = false;
    void loadArtworkPalette(`https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`).then((found) => {
      if (!cancelled && found) setBackup({ id: videoId, palette: found });
    });
    return () => {
      cancelled = true;
    };
  }, [shownPalette, videoId]);
  const palette = shownPalette ?? (backup?.id === videoId ? backup.palette : null);
  const accent = useMemo(() => accentFor(palette, songMood.mood), [palette, songMood.mood]);

  const displaysRef = useRef(displays);
  useEffect(() => {
    displaysRef.current = displays;
  }, [displays]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === "Escape") leaveToPlayer();
      else if (/^[1-9]$/.test(event.key)) {
        // Number keys match the display chips: show or hide on that display.
        const { displays: list, off, count } = displaysRef.current;
        const index = Number(event.key) - 1;
        const display = list[index];
        if (!display) return;
        const on = !off.has(display.key);
        if (on && count <= 1) return; // the last display stays on
        setDisplayOn(display.key, index, !on);
      } else if (event.key === " ") {
        event.preventDefault();
        media({ action: "toggle" });
      } else if (event.key === "ArrowRight") media({ action: "next" });
      else if (event.key === "ArrowLeft") media({ action: "previous" });
      else if (event.key.toLowerCase() === "v") {
        const at = VIEWS.findIndex((v) => v.id === view);
        setView(VIEWS[(at + 1) % VIEWS.length].id);
      } else if (event.key.toLowerCase() === "k" && view === "kinetic" && !lineOnly) {
        // Step to the next choice that actually changes the screen (Auto may already be that style).
        // Line-only songs have just Dust, so K does nothing there.
        const resolve = (c: StyleChoice) => (c === "auto" ? MOODS[songMood.mood].style : c);
        let at = KINETIC_STYLES.findIndex((s) => s.id === styleChoice);
        for (let n = 0; n < KINETIC_STYLES.length; n++) {
          at = (at + 1) % KINETIC_STYLES.length;
          if (resolve(KINETIC_STYLES[at].id) !== kineticStyle) break;
        }
        setStyleChoice(KINETIC_STYLES[at].id);
      } else if (event.key.toLowerCase() === "m" && view === "kinetic" && np?.videoId) {
        nextMood(songMood, np.videoId);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [view, setView, styleChoice, setStyleChoice, kineticStyle, lineOnly, songMood, np]);

  const tint = palette
    ? ({ "--im-a": palette.colors[0], "--im-b": palette.colors[1], "--im-c": palette.colors[2], "--im-base": palette.base } as CSSProperties)
    : undefined;
  // Without lyrics to show, the lyrics display falls back to the artwork.
  const shown: ImmersiveView = !np
    ? "stage"
    : (view === "lyrics" || view === "kinetic") && lyrics.status === "none"
      ? "art"
      : view;
  // Say why the artwork is showing when the lyrics were asked for.
  const lyricsMissing = !!np && shown === "art" && view !== "art";

  // The real beat, while Kinetic is on screen and playing.
  const beatActive = shown === "kinetic" && !!np?.isPlaying && beatSync && !reduceMotion;
  const beat = useBeat(beatActive);
  const grainRef = useRef<HTMLDivElement | null>(null);
  useGrainBoost(grainRef, beat, beatActive, amount);

  return (
    <div
      className={`im-root${controls.visible ? "" : " is-idle"}`}
      data-skin={skin}
      data-view={shown}
      data-mood={shown === "kinetic" ? songMood.mood : undefined}
      style={tint}
    >
      <Backdrop art={art} skin={skin} />
      <div className="im-content">
        {shown === "stage" &&
          (skin === "cassette" ? (
            <CassetteStage np={np} now={now} position={position} next={state?.next ?? null} lyrics={inlineLyric ? lyrics : null} />
          ) : (
            <Stage np={np} now={now} position={position} skin={skin} art={art} zoom={zoom} next={state?.next ?? null} lyrics={inlineLyric ? lyrics : null} />
          ))}
        {shown === "lyrics" && np && <LyricsScreen np={np} now={now} position={position} lyrics={lyrics} art={art} zoom={zoom} skin={skin} />}
        {shown === "kinetic" && np && (
          <KineticScreen
            np={np}
            now={now}
            position={position}
            lyrics={lyrics}
            art={art}
            zoom={zoom}
            kineticStyle={kineticStyle}
            mood={songMood.mood}
            amount={amount}
            accent={accent}
            beat={beat}
          />
        )}
        {shown === "art" &&
          np &&
          (skin === "cassette" ? (
            <CassetteArt np={np} now={now} position={position} />
          ) : (
            <ArtScreen np={np} now={now} position={position} skin={skin} art={art} zoom={zoom} />
          ))}
        {lyricsMissing && (
          <p className="im-no-lyrics" role="status">
            No synced lyrics for this song
          </p>
        )}
      </div>
      {/* film grain over the kinetic view, like an edited video; outside .im-content so it blends with the backdrop */}
      {shown === "kinetic" && <div className="kl-grain" ref={grainRef} aria-hidden style={{ "--kl-grain": MOODS[songMood.mood].grain } as CSSProperties} />}
      <Controls
        np={np}
        view={view}
        onView={setView}
        displays={displays}
        styleChoice={styleChoice}
        setStyleChoice={setStyleChoice}
        lineOnly={lineOnly}
        songMood={songMood}
        motionLevel={motionLevel}
        onNextMood={() => np?.videoId && nextMood(songMood, np.videoId)}
      />
    </div>
  );
}

/** Grain swells with the bass while the beat is live: writes --kl-grain-boost (0..1) on the grain layer. */
function useGrainBoost(grainRef: RefObject<HTMLDivElement | null>, beat: RefObject<BeatLive>, active: boolean, amount: number) {
  useEffect(() => {
    if (!active) return;
    let raf = 0;
    let el: HTMLDivElement | null = null;
    let written = "";
    const tick = () => {
      const b = beat.current;
      // In steps of an eighth: every write re-blends the full-screen grain layer, so a write per
      // frame for changes too small to see is wasted work.
      const boost = b.live ? (Math.round(Math.min(1, Math.max(0, b.bass * amount)) * 8) / 8).toFixed(3) : "0";
      if (grainRef.current !== el) written = "";
      el = grainRef.current;
      if (el && boost !== written) {
        el.style.setProperty("--kl-grain-boost", boost);
        written = boost;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      el?.style.removeProperty("--kl-grain-boost");
    };
  }, [grainRef, beat, active, amount]);
}

/** Shows the controls and the pointer while the mouse moves. */
function useControlsReveal() {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    let timer = 0;
    // The first event is often the window appearing under a still pointer.
    let last: { x: number; y: number } | null = null;
    const onMove = (event: MouseEvent) => {
      const moved = last && Math.hypot(event.clientX - last.x, event.clientY - last.y) > 3;
      last = { x: event.clientX, y: event.clientY };
      if (!moved) return;
      setVisible(true);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setVisible(false), CONTROLS_HIDE_MS);
    };
    window.addEventListener("mousemove", onMove);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.clearTimeout(timer);
    };
  }, []);
  return { visible };
}

function Backdrop({ art, skin }: { art: string | null; skin: PlayerSkinId }) {
  return (
    <div className="im-backdrop" aria-hidden="true">
      {art && skin !== "nothing" && skin !== "cassette" && <img className="im-backdrop-art" src={art} alt="" referrerPolicy="no-referrer" />}
      <div className="im-backdrop-tint" />
      <div className="im-backdrop-vignette" />
    </div>
  );
}

function BigClock({ now, skin }: { now: Date; skin: PlayerSkinId }) {
  const { hour, minute } = clockParts(now);
  return (
    <p className="im-clock" data-skin={skin}>
      <span>{hour}</span>
      <span className="im-clock-colon">:</span>
      <span>{minute}</span>
    </p>
  );
}

/** The small clock in a corner of the lyrics and artwork displays. */
function CornerClock({ now }: { now: Date }) {
  const { hour, minute, date } = clockParts(now);
  return (
    <div className="im-corner-clock">
      <span className="im-corner-time">
        {hour}:{minute}
      </span>
      <span className="im-corner-date">{date}</span>
    </div>
  );
}

interface ArtworkProps {
  art: string | null;
  zoom: number;
  skin: PlayerSkinId;
  playing: boolean;
  className: string;
}

function Artwork({ art, zoom, skin, playing, className }: ArtworkProps) {
  const img = <Cover url={art} zoom={zoom} />;
  if (skin === "vinyl") {
    return (
      <div className={`${className} is-vinyl`}>
        <MiniVinyl isPlaying={playing}>{img}</MiniVinyl>
      </div>
    );
  }
  return <div className={`${className}${playing ? "" : " is-paused"}`}>{img}</div>;
}

function Progress({ np, position }: { np: NowPlaying; position: number }) {
  const duration = np.duration > 0 ? np.duration : 0;
  const pct = duration ? Math.min(100, (position / duration) * 100) : 0;
  return (
    <div className="im-progress">
      <div className="im-progress-track">
        <div className="im-progress-fill" style={{ width: `${pct}%` }} />
      </div>
      <div className="im-progress-times">
        <span>{formatTime(position)}</span>
        <span>{np.isPlaying ? `-${formatTime(Math.max(0, duration - position))}` : "Paused"}</span>
      </div>
    </div>
  );
}

interface StageProps {
  np: NowPlaying | null;
  now: Date;
  position: number;
  skin: PlayerSkinId;
  art: string | null;
  zoom: number;
  next: { title: string; artist: string } | null;
  lyrics: LyricsResult | null;
}

/** The clock, big, with the song underneath, like the lock screen. */
function Stage({ np, now, position, skin, art, zoom, next, lyrics }: StageProps) {
  const { date } = clockParts(now);
  return (
    <section className="im-stage">
      <div className="im-stage-top">
        <p className="im-date">{date}</p>
        <BigClock now={now} skin={skin} />
        {lyrics?.status === "synced" && <CurrentLine rows={lyrics.rows} position={position} />}
      </div>
      {np ? (
        <div className="im-np">
          <Artwork art={art} zoom={zoom} skin={skin} playing={np.isPlaying} className="im-np-art" />
          <div className="im-np-text">
            <p className="im-np-title">{np.title}</p>
            <p className="im-np-artist">{np.artist}</p>
            <Progress np={np} position={position} />
            {next && (
              <p className="im-np-next">
                <span>Up next</span> {next.title}
                {next.artist && ` · ${next.artist}`}
              </p>
            )}
          </div>
        </div>
      ) : (
        <p className="im-np-empty">Nothing playing</p>
      )}
    </section>
  );
}

/** The line being sung, under the clock; crossfades as the song moves on. */
function CurrentLine({ rows, position }: { rows: LyricRow[]; position: number }) {
  const active = activeRowIndex(rows, position);
  const row = rows[active];
  const text = row?.kind === "line" ? row.line.text : "";
  return (
    <p key={row?.key ?? "none"} className="im-current-line">
      {text || " "}
    </p>
  );
}

interface ScreenProps {
  np: NowPlaying;
  now: Date;
  position: number;
  art: string | null;
  zoom: number;
}

/** Lines in am-lyrics on a whole display: bigger, with the current line nearer the middle. */
const IMMERSIVE_SHADOW_CSS = `
.lyrics-container {
  --lyplus-font-size-base: 6.4vmin;
  --am-lyrics-line-height: 1.14;
  --am-lyrics-line-spacing: 3.6vmin;
  --lyrics-scroll-padding-top: 40%;
}
`;

/** Each player style's lettering, as on the rest of the immersive screens. */
const LYRIC_FONT: Partial<Record<PlayerSkinId, string>> = {
  vinyl: "var(--font-serif)",
  nothing: "var(--font-dot)",
  cassette: "var(--im-mono)",
};

const seekTo = (position: number) => media({ action: "seek", position });

/** Big synced lyrics, moving the same way as Now Playing's (am-lyrics). */
function LyricsScreen({ np, now, position, lyrics, art, zoom, skin }: ScreenProps & { lyrics: LyricsResult; skin: PlayerSkinId }) {
  const reduceMotion = useReducedMotion() ?? false;
  return (
    <section className="im-lyrics-screen">
      <CornerClock now={now} />
      {lyrics.status === "synced" && (
        <AmLyricsPanel
          data={lyrics.data}
          status="synced"
          currentTime={position}
          isPlaying={np.isPlaying}
          onSeek={seekTo}
          reduceMotion={reduceMotion}
          trackKey={np.videoId ?? undefined}
          tools={false}
          shadowCss={IMMERSIVE_SHADOW_CSS}
          fontFamily={LYRIC_FONT[skin]}
          className="im-am-lyrics"
        />
      )}
      <div className="im-mini-np">
        <div className="im-mini-art">
          <Cover url={art} zoom={zoom} />
        </div>
        <div>
          <p className="im-mini-title">{np.title}</p>
          <p className="im-mini-artist">{np.artist}</p>
        </div>
      </div>
    </section>
  );
}

function KineticScreen({
  np,
  position,
  lyrics,
  art,
  zoom,
  kineticStyle,
  mood,
  amount,
  accent,
  beat,
}: ScreenProps & {
  lyrics: LyricsResult;
  kineticStyle: KineticStyle;
  mood: Mood;
  amount: number;
  accent: string;
  beat: RefObject<BeatLive>;
}) {
  const reduceMotion = useReducedMotion() ?? false;
  return (
    <section className="im-lyrics-screen im-kinetic-screen">
      {lyrics.status === "synced" && (
        <KineticLyrics
          // a new song starts from a clean slate: no line, clock or twist carried over from the last one
          key={np.videoId ?? "none"}
          data={lyrics.data}
          position={position}
          isPlaying={np.isPlaying}
          trackKey={np.videoId ?? undefined}
          reduceMotion={reduceMotion}
          kineticStyle={kineticStyle}
          mood={mood}
          amount={amount}
          accent={accent}
          beat={beat}
          title={np.title}
          artist={np.artist}
        />
      )}
      {/* Kinetic stays clean (no clock, no card); the card only fills the screen when there are no lyrics to show. */}
      {lyrics.status !== "synced" && (
        <div className="im-mini-np">
          <div className="im-mini-art">
            <Cover url={art} zoom={zoom} />
          </div>
          <div>
            <p className="im-mini-title">{np.title}</p>
            <p className="im-mini-artist">{np.artist}</p>
          </div>
        </div>
      )}
    </section>
  );
}

/** The artwork as the centrepiece: a record for Vinyl, dot-matrix for Nothing. */
function ArtScreen({ np, now, position, skin, art, zoom }: ScreenProps & { skin: PlayerSkinId }) {
  return (
    <section className="im-art-screen">
      <CornerClock now={now} />
      <Artwork art={art} zoom={zoom} skin={skin} playing={np.isPlaying} className="im-hero-art" />
      <div className="im-art-meta">
        <p className="im-np-title">{np.title}</p>
        <p className="im-np-artist">{np.artist}</p>
        <Progress np={np} position={position} />
      </div>
    </section>
  );
}

interface ControlsProps {
  np: NowPlaying | null;
  view: ImmersiveView;
  onView: (view: ImmersiveView) => void;
  displays: DisplaysState;
  styleChoice: StyleChoice;
  setStyleChoice: (s: StyleChoice) => void;
  lineOnly: boolean; // this song has no word timing, so Kinetic can only be Dust
  songMood: SongMood;
  motionLevel: MotionLevel;
  onNextMood: () => void;
}

const SOURCE_NAME = {
  itunes: "Apple Music",
  lastfm: "Last.fm",
  musicbrainz: "MusicBrainz",
} as const;

function Controls({
  np,
  view,
  onView,
  displays,
  styleChoice,
  setStyleChoice,
  lineOnly,
  songMood,
  motionLevel,
  onNextMood,
}: ControlsProps) {
  const moodTitle = songMood.overridden
    ? "Your choice for this song. M to change."
    : songMood.source === "lyrics"
      ? "Auto: from how the lyrics move (no genre found). M to change."
      : `Auto: genre "${songMood.genre}" from ${SOURCE_NAME[songMood.source]}. M to change.`;
  const resolvedStyle = MOODS[songMood.mood].style;
  const resolvedLabel = KINETIC_STYLES.find((s) => s.id === resolvedStyle)?.label ?? resolvedStyle;

  // One row while it fits the display; otherwise the kinetic options move to a second row.
  // Measured rather than a fixed breakpoint: the bar's width depends on the labels and displays.
  const barRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const bar = barRef.current;
    if (!bar) return;
    const fit = () => {
      bar.removeAttribute("data-stacked");
      if (bar.scrollWidth > bar.clientWidth + 1) bar.setAttribute("data-stacked", "");
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(bar);
    window.addEventListener("resize", fit);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", fit);
    };
  });

  return (
    <div ref={barRef} className="im-controls" role="toolbar" aria-label="Immersive controls">
      <div className="im-controls-main">
      {np && (
        <>
          <button type="button" aria-label="Previous" onClick={() => media({ action: "previous" })}>
            <SkipBack size={20} fill="currentColor" strokeWidth={1.5} />
          </button>
          <button type="button" className="im-play" aria-label={np.isPlaying ? "Pause" : "Play"} onClick={() => media({ action: "toggle" })}>
            {np.isPlaying ? <Pause size={22} fill="currentColor" strokeWidth={0} /> : <Play size={22} fill="currentColor" strokeWidth={0} style={{ marginLeft: 3 }} />}
          </button>
          <button type="button" aria-label="Next" onClick={() => media({ action: "next" })}>
            <SkipForward size={20} fill="currentColor" strokeWidth={1.5} />
          </button>
          <span className="im-controls-divider" />
        </>
      )}
      <div className="im-views" role="radiogroup" aria-label="This display shows">
        {VIEWS.map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={view === id}
            className={view === id ? "is-on" : undefined}
            title={`${label} (V)`}
            onClick={() => onView(id)}
          >
            <Icon size={17} />
            <span>{label}</span>
          </button>
        ))}
      </div>
      <span className="im-controls-divider" />
      </div>
      {view === "kinetic" && (
        <div className="im-kinetic-options">
          <div className="im-views" role="radiogroup" aria-label="Kinetic style">
            {KINETIC_STYLES.map((s) => {
              // Line-only songs: Dust is shown as chosen and the rest are off (the saved choice is kept).
              const on = lineOnly ? s.id === "dust" : styleChoice === s.id;
              const off = lineOnly && s.id !== "dust";
              const label = s.id === "auto" ? (styleChoice === "auto" && !lineOnly ? `Auto · ${resolvedLabel}` : "Auto") : s.label;
              return (
                <button
                  key={s.id}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  className={on ? "is-on" : undefined}
                  disabled={off}
                  title={off ? "Needs word-timed lyrics" : lineOnly ? s.label : `${s.label} (K)`}
                  onClick={() => setStyleChoice(s.id)}
                >
                  <span>{label}</span>
                </button>
              );
            })}
          </div>
          <span className="im-controls-divider" />
          <div className="im-views" role="group" aria-label="Mood">
            <button type="button" className="im-mood" title={moodTitle} onClick={onNextMood}>
              <span>
                {MOODS[songMood.mood].label}
                {songMood.overridden ? "" : " · Auto"}
              </span>
            </button>
          </div>
          <span className="im-controls-divider" />
          <div className="im-views" role="radiogroup" aria-label="Motion">
            {(["calm", "lively"] as const).map((level) => (
              <button
                key={level}
                type="button"
                role="radio"
                aria-checked={motionLevel === level}
                className={motionLevel === level ? "is-on" : undefined}
                onClick={() => setMotionLevel(level)}
              >
                <span>{level === "calm" ? "Calm" : "Lively"}</span>
              </button>
            ))}
          </div>
          <span className="im-controls-divider" />
        </div>
      )}
      <div className="im-controls-trail">
      {displays.displays.length > 1 && (
        <>
          <DisplayChips state={displays} />
          <span className="im-controls-divider" />
        </>
      )}
      <button type="button" aria-label="Leave immersive mode" title="Leave (Esc goes back to the player)" onClick={closeImmersive}>
        <X size={20} />
      </button>
      </div>
    </div>
  );
}

/**
 * One chip per connected display, numbered in order: lit where immersive mode shows, dim
 * where it doesn't. Click to turn a display on or off; the chip with the dot under it is the
 * display you're looking at.
 */
function DisplayChips({ state }: { state: DisplaysState }) {
  const { displays, off, count } = state;
  return (
    <div className="im-displays-chips" role="group" aria-label="Show on displays">
      <Monitor size={16} className="im-displays-icon" aria-hidden="true" />
      {displays.map((display, index) => {
        const on = !off.has(display.key);
        const here = display.key === SCREEN.screenKey;
        // The last display showing it stays on; ✕ leaves instead.
        const locked = on && count <= 1;
        return (
          <button
            key={display.key}
            type="button"
            aria-pressed={on}
            aria-label={`${display.name}${here ? " (this display)" : ""}`}
            className={`im-display-chip${on ? " is-on" : ""}${here ? " is-here" : ""}`}
            disabled={locked}
            title={`${display.name} · ${display.pixelWidth}×${display.pixelHeight}${here ? " · this display" : ""}\n${
              locked ? "The last display stays on (✕ leaves)" : on ? "Click to stop showing here" : "Click to show here"
            }`}
            onClick={() => setDisplayOn(display.key, index, !on)}
          >
            {index + 1}
          </button>
        );
      })}
    </div>
  );
}
