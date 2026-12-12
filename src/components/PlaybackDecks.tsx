import { useEffect, useMemo, useRef } from "react";
import { HiddenYouTubePlayer } from "./HiddenYouTubePlayer";
import type { DeckSlot, PlaybackState } from "../lib/engine/deck";
import { hybridDeck, pageEngine, type HybridDeck } from "../lib/engine/uploadDeck";
import { youtubeDeck, youtubeError } from "../lib/engine/youtubeDeck";

/** The app's playback decks: one plays, the other gets the next song ready for crossfades. */
export function PlaybackDecks({ slots }: { slots: DeckSlot[] }) {
  return (
    <>
      {slots.map((slot) => (
        <HybridDeckView key={slot.key} slot={slot} />
      ))}
    </>
  );
}

type YouTubePlayer = Parameters<typeof youtubeDeck>[0];

/**
 * A deck played by a hidden YouTube player, with a hidden YouTube Music page behind it for the
 * listener's own uploads (which YouTube's embedded player refuses). usePlayback sees one deck.
 */
function HybridDeckView({ slot }: { slot: DeckSlot }) {
  const videoId = slot.track?.videoId;
  /** Which of the two decks this is: each has its own uploads page. */
  const deckNumber = slot.key.endsWith("1") ? 1 : 0;
  const hybridRef = useRef<HybridDeck | null>(null);
  /** One hybrid per YouTube player, so the deck handed to usePlayback stays the same object. */
  const hybrids = useRef(new WeakMap<YouTubePlayer, HybridDeck>());
  /** What the uploads page reports to: the hybrid in charge now. */
  const uploadEvents = useRef<{ state: (state: PlaybackState) => void; failed: () => void } | null>(null);
  // The slot's newest handlers and song, read when a player event arrives.
  const latest = useRef(slot);
  useEffect(() => {
    latest.current = slot;
  });

  const handlers = useMemo(
    () => ({
      onReady: (player: YouTubePlayer) => {
        const now = latest.current;
        let hybrid = hybrids.current.get(player);
        if (!hybrid) {
          hybrid = hybridDeck(youtubeDeck(player), pageEngine(deckNumber, uploadEvents), {
            events: {
              onStateChange: (state) => latest.current.onStateChange(state),
              onError: (error) => latest.current.onError(error),
            },
            first: { startSeconds: now.initialSeconds, autoplay: now.autoplay },
          });
          hybrids.current.set(player, hybrid);
        }
        const mine = hybrid;
        hybridRef.current = mine;
        uploadEvents.current = { state: (state) => mine.uploadState(state), failed: () => mine.uploadFailed() };
        mine.wants(now.track?.videoId);
        now.onReady(mine.deck);
      },
      onError: (code: number) => {
        const error = youtubeError(code);
        if (hybridRef.current) hybridRef.current.youtubeFailed(code, error);
        else latest.current.onError(error);
      },
      onStateChange: (state: PlaybackState) => {
        if (hybridRef.current) hybridRef.current.youtubeState(state);
        else latest.current.onStateChange(state);
      },
      onTrackChange: (info: { videoId: string; title?: string; artist?: string }) => latest.current.onTrackInfo?.(info),
    }),
    [deckNumber],
  );

  // The slot can be handed its song without a `load` (the next song, a restored session).
  useEffect(() => {
    hybridRef.current?.wants(videoId);
  }, [videoId]);

  return (
    <HiddenYouTubePlayer
      // An upload is handed over too: the player refuses it, which the hybrid deck ignores
      // while the uploads page plays. Keeping the two in step matters more than the wasted try.
      videoId={videoId}
      initialSeconds={slot.initialSeconds}
      autoPlayOnMount={slot.autoplay}
      onReady={handlers.onReady}
      onStateChange={handlers.onStateChange}
      onError={handlers.onError}
      onTrackChange={handlers.onTrackChange}
    />
  );
}
