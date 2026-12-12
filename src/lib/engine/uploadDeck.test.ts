import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DeckError, PlaybackDeck, PlaybackState } from "./deck";
import { hybridDeck, type UploadEngine } from "./uploadDeck";

const BLOCKED: DeckError = { message: "Embedded playback blocked by track owner.", unplayable: true };

function setup(uploads: string[] = []) {
  const youtube = {
    source: "youtube" as const,
    load: vi.fn(),
    play: vi.fn(),
    pause: vi.fn(),
    seek: vi.fn(),
    position: vi.fn(() => 11),
    duration: vi.fn(() => 200),
    setVolume: vi.fn(),
    setMuted: vi.fn(),
    setRate: vi.fn(),
  } satisfies PlaybackDeck;
  const audio = {
    start: vi.fn(),
    stop: vi.fn(),
    play: vi.fn(),
    pause: vi.fn(),
    seek: vi.fn(),
    position: vi.fn(() => 42),
    duration: vi.fn(() => 100),
    setVolume: vi.fn(),
    setMuted: vi.fn(),
    setRate: vi.fn(),
    loadedFraction: vi.fn(() => 0.5),
  } satisfies UploadEngine;
  const states: PlaybackState[] = [];
  const errors: DeckError[] = [];
  const remembered: string[] = [];
  const check = vi.fn(async (videoId: string) => {
    if (videoId.startsWith("up")) return 100;
    throw new Error("Not one of your uploads");
  });
  const hybrid = hybridDeck(youtube, audio, {
    events: { onStateChange: (s) => states.push(s), onError: (e) => errors.push(e) },
    first: { startSeconds: 30, autoplay: false },
    check,
    isUpload: (id) => uploads.includes(id),
    remember: (id) => remembered.push(id),
  });
  return { youtube, audio, states, errors, remembered, check, hybrid };
}

/** Lets the upload check's promise settle. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("the deck that plays YouTube songs and the listener's uploads", () => {
  beforeEach(() => vi.clearAllMocks());

  it("sends an ordinary song to YouTube's player", () => {
    const { youtube, audio, hybrid, states } = setup();
    hybrid.deck.load({ videoId: "song1" }, { startSeconds: 5, autoplay: true });
    expect(youtube.load).toHaveBeenCalledWith({ videoId: "song1" }, { startSeconds: 5, autoplay: true });
    expect(audio.start).not.toHaveBeenCalled();
    hybrid.youtubeState("playing");
    hybrid.uploadState("paused");
    expect(states).toEqual(["playing"]);
    expect(hybrid.deck.position()).toBe(11);
    expect(hybrid.deck.source).toBe("youtube");
  });

  it("plays a known upload on the YouTube Music page, not on the embedded player", async () => {
    const { youtube, audio, hybrid, states } = setup(["up1"]);
    hybrid.deck.load({ videoId: "up1" }, { startSeconds: 7, autoplay: true });
    await settle();
    expect(youtube.load).not.toHaveBeenCalled();
    expect(audio.start).toHaveBeenCalledWith("up1", 7, true);
    hybrid.youtubeState("unstarted");
    hybrid.uploadState("playing");
    expect(states).toEqual(["buffering", "playing"]);
    expect(hybrid.deck.position()).toBe(42);
    expect(hybrid.deck.duration()).toBe(100);
    expect(hybrid.deck.source).toBe("upload");
    hybrid.deck.pause();
    expect(audio.pause).toHaveBeenCalled();
  });

  it("tries a song YouTube refuses as an upload, and remembers it when it is one", async () => {
    const { audio, hybrid, errors, remembered } = setup();
    hybrid.deck.load({ videoId: "up2" }, { startSeconds: 3, autoplay: false });
    hybrid.youtubeFailed(150, BLOCKED);
    await settle();
    expect(errors).toEqual([]);
    expect(audio.start).toHaveBeenCalledWith("up2", 3, false);
    expect(remembered).toEqual(["up2"]);
    // YouTube's player complaining again about the same song changes nothing.
    hybrid.youtubeFailed(150, BLOCKED);
    expect(errors).toEqual([]);
  });

  it("passes YouTube's error on when the song isn't an upload", async () => {
    const { audio, hybrid, errors } = setup();
    hybrid.deck.load({ videoId: "song2" }, { autoplay: true });
    hybrid.youtubeFailed(150, BLOCKED);
    await settle();
    expect(audio.start).not.toHaveBeenCalled();
    expect(errors).toEqual([BLOCKED]);
    expect(hybrid.deck.source).toBe("youtube");
    // Other failures aren't tried as uploads at all.
    const broken: DeckError = { message: "YouTube HTML5 player error.", unplayable: false };
    hybrid.youtubeFailed(5, broken);
    expect(errors).toEqual([BLOCKED, broken]);
  });

  it("goes back to YouTube's player for the next ordinary song", async () => {
    const { youtube, audio, hybrid } = setup(["up1"]);
    hybrid.deck.load({ videoId: "up1" }, { autoplay: true });
    await settle();
    hybrid.deck.load({ videoId: "song3" }, { autoplay: true });
    expect(audio.stop).toHaveBeenCalled();
    expect(youtube.load).toHaveBeenCalledWith({ videoId: "song3" }, { startSeconds: 0, autoplay: true });
    hybrid.deck.play();
    expect(youtube.play).toHaveBeenCalled();
  });

  it("starts a slot's song that arrived without a load", async () => {
    const { audio, hybrid } = setup(["up1", "up3"]);
    // The first one is a restored session: where it was, and not playing.
    hybrid.wants("up1");
    await settle();
    expect(audio.start).toHaveBeenLastCalledWith("up1", 30, false);
    hybrid.wants("up1");
    expect(audio.start).toHaveBeenCalledTimes(1);
    hybrid.wants("up3");
    await settle();
    expect(audio.start).toHaveBeenLastCalledWith("up3", 0, true);
    hybrid.wants("song4");
    expect(audio.stop).toHaveBeenCalled();
  });

  it("starts an upload once more when it stops loading, then gives up", async () => {
    const { audio, hybrid, errors } = setup(["up1"]);
    hybrid.deck.load({ videoId: "up1" }, { autoplay: true });
    await settle();
    hybrid.uploadFailed();
    await settle();
    expect(audio.start).toHaveBeenLastCalledWith("up1", 42, true);
    hybrid.uploadFailed();
    expect(errors).toHaveLength(1);
    expect(errors[0].unplayable).toBe(true);
  });

  it("gives volume, mute and speed to both players", () => {
    const { youtube, audio, hybrid } = setup();
    hybrid.deck.setVolume(40);
    hybrid.deck.setMuted(true);
    hybrid.deck.setRate(1.25);
    expect(audio.setVolume).toHaveBeenCalledWith(40);
    expect(youtube.setVolume).toHaveBeenCalledWith(40);
    expect(audio.setMuted).toHaveBeenCalledWith(true);
    expect(youtube.setRate).toHaveBeenCalledWith(1.25);
  });
});
