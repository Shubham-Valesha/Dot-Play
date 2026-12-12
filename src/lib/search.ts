import { invoke } from "@tauri-apps/api/core"
import { rememberUploads } from "./engine/uploadDeck"
import { withoutBlocked } from "./blockedArtists"
import { coverOrFirstSong, firstSongCover, isMissingCover, rememberCover, rememberedCover } from "./playlistCovers"

/** An artist credited on a track, album or playlist; browseId opens their channel page. */
export interface ArtistRef {
  name: string
  browseId: string
}

export interface SearchResult {
  videoId: string
  title: string
  artist: string
  /** Every credited artist, when YouTube Music says. The `artist` string stays as it was. */
  artists?: ArtistRef[]
  thumbnailUrl: string
  playlistId?: string
  /** An "artist" has no videoId; its playlistId is the artist's channel id (UC…). */
  itemType?: "playlist" | "song" | "album" | "artist"
  /**
   * "user": queued by the listener (Add to Queue / Play Next / add playlist to queue).
   * Those stay when a different song is played directly; autoplay suggestions and the rest
   * of a playlist context are replaced.
   */
  queueSource?: "user"
}

export interface PlaylistTrack {
  videoId: string
  title: string
  artist: string
  /** Every credited artist, when YouTube Music says (absent on old saved queues and imports). */
  artists?: ArtistRef[]
  duration: string
  thumbnailUrl: string
  /** An imported song that wasn't found on YouTube Music (its videoId is empty). */
  missing?: boolean
  /** This row's own id within its playlist; moving a song on YouTube Music needs it. */
  setVideoId?: string
}

export interface PlaylistDetails {
  id: string
  title: string
  description: string
  author: string
  /** "Album", "Single", "EP", "Playlist"… when YouTube Music says. */
  kind?: string
  /** The album's artist or the playlist's owner. */
  artist?: string
  /** The credited artists of an album, so each name can open its page. */
  artists?: ArtistRef[]
  year?: string
  thumbnailUrl: string
  trackCount: string
  tracks: PlaylistTrack[]
  /** Imported playlists: where they came from ("spotify", "apple", "deezer", "text", "youtube"). */
  source?: string
  /** Set when YouTube Music has more songs than the first page (about 100). */
  continuation?: string
  /** Whether it is in the signed-in user's library; absent when it can't be saved. */
  saved?: boolean
  /** The id Save to library acts on (an album's is not its page id). */
  saveId?: string
  /** The radio built from this album or playlist. */
  radioId?: string
}

/** A radio to start: the song it opens with and the mix playlist behind it. */
export interface RadioRef {
  videoId: string
  playlistId: string
}

/** An opened artist channel page. */
export interface ArtistPage {
  /** The channel (browse) id, e.g. "UCxxxx". */
  id: string
  name: string
  description?: string
  /** The artist's photo, blown up for the banner; "" when they have none. */
  thumbnailUrl: string
  /** As YouTube shows it, e.g. "1.2M subscribers". */
  subscribers?: string
  songs: PlaylistTrack[]
  /** The "See all" playlist behind the songs shelf, when there is one. */
  songsPlaylistId?: string
  albums: SearchResult[]
  singles: SearchResult[]
  /** Whether the signed-in user is subscribed; absent when the page has no Subscribe button. */
  subscribed?: boolean
  /** The channel Subscribe acts on. */
  channelId?: string
  /** The artist's radio, when the page has one. */
  radio?: RadioRef
  /** The page's other shelves, in its order: videos, featured on, similar artists… */
  sections?: ArtistSection[]
}

/** One more shelf of an artist page, under the title YouTube Music gives it. */
export interface ArtistSection {
  title: string
  items: SearchResult[]
}

export interface PlaylistPage {
  tracks: PlaylistTrack[]
  continuation?: string
}

/** The kinds of result a search can be narrowed to. */
export type SearchKind = "song" | "video" | "artist" | "album" | "playlist"

/** Everything a search returns, grouped the way the results page shows it. */
export interface SearchResults {
  /** YouTube Music's top result, when it names one: a song, artist, album or playlist. */
  top?: SearchResult
  songs: SearchResult[]
  /** Music videos. They play like songs, so their itemType is "song". */
  videos: SearchResult[]
  artists: SearchResult[]
  albums: SearchResult[]
  playlists: SearchResult[]
  /** A one-kind list that has more: pass it to `searchMore` for the next page. */
  continuation?: string
}

export const EMPTY_SEARCH_RESULTS: SearchResults = {
  songs: [],
  videos: [],
  artists: [],
  albums: [],
  playlists: [],
}

/** The list in `results` that holds one kind. */
export function resultsOfKind(results: SearchResults, kind: SearchKind): SearchResult[] {
  switch (kind) {
    case "song":
      return results.songs
    case "video":
      return results.videos
    case "artist":
      return results.artists
    case "album":
      return results.albums
    case "playlist":
      return results.playlists
  }
}

/** How many results there are across every group (the top result is also in its group or stands alone). */
export function countSearchResults(results: SearchResults): number {
  return (
    results.songs.length +
    results.videos.length +
    results.artists.length +
    results.albums.length +
    results.playlists.length
  )
}

/** Stops runaway paging; far beyond any real playlist the app is likely to show. */
export const MAX_PLAYLIST_TRACKS = 5000

export interface HomeSection {
  title: string
  items: SearchResult[]
}

export interface HomeFeedResponse {
  sections: HomeSection[]
  continuationToken?: string
}

// Curated demo catalog used as fallback when running in standard browser without an API key
const DEMO_CATALOG: SearchResult[] = [
  {
    videoId: "jfKfPfyJRdk",
    title: "lofi hip hop radio - beats to relax/study to",
    artist: "Lofi Girl",
    thumbnailUrl: "https://i.ytimg.com/vi/jfKfPfyJRdk/hqdefault.jpg",
  },
  {
    videoId: "5qap5aO4i9A",
    title: "Lofi Hip Hop Radio - Beats to Sleep/Chill to",
    artist: "Lofi Girl",
    thumbnailUrl: "https://i.ytimg.com/vi/5qap5aO4i9A/hqdefault.jpg",
  },
  {
    videoId: "21X5lGlDOfg",
    title: "NASA Earth From Space - ISS Live Stream",
    artist: "NASA",
    thumbnailUrl: "https://i.ytimg.com/vi/21X5lGlDOfg/hqdefault.jpg",
  },
  {
    videoId: "kJQP7kiw5Fk",
    title: "Luis Fonsi - Despacito ft. Daddy Yankee",
    artist: "Luis Fonsi",
    thumbnailUrl: "https://i.ytimg.com/vi/kJQP7kiw5Fk/hqdefault.jpg",
  },
  {
    videoId: "fJ9rUzIMcZQ",
    title: "Queen - Bohemian Rhapsody (Official Video)",
    artist: "Queen Official",
    thumbnailUrl: "https://i.ytimg.com/vi/fJ9rUzIMcZQ/hqdefault.jpg",
  },
]

export function isTauriEnvironment(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window
}

export async function openLoginWindow(clean = false): Promise<void> {
  if (isTauriEnvironment()) {
    await invoke("open_login_window", { clean })
  }
}

export async function getAuthStatus(): Promise<boolean> {
  if (isTauriEnvironment()) {
    return await invoke<boolean>("get_auth_status")
  }
  return false
}

export async function logoutUser(): Promise<void> {
  if (isTauriEnvironment()) {
    await invoke("logout")
  }
}

export interface UserProfile {
  name: string
  email: string
  avatarUrl: string
}

export async function getUserProfile(): Promise<UserProfile | null> {
  if (isTauriEnvironment()) {
    try {
      return await invoke<UserProfile | null>("get_user_profile")
    } catch {
      return null
    }
  }
  return null
}

/** Home without the artists the listener blocked; a shelf left empty by that is dropped. */
function withoutBlockedShelves(feed: HomeFeedResponse): HomeFeedResponse {
  const sections = feed.sections
    .map((section) => ({ ...section, items: withoutBlocked(section.items) }))
    .filter((section) => section.items.length > 0)
  return { ...feed, sections }
}

export async function getHomeFeed(): Promise<HomeFeedResponse> {
  if (isTauriEnvironment()) {
    try {
      return withoutBlockedShelves(await invoke<HomeFeedResponse>("get_home_feed"))
    } catch {
      return { sections: [] }
    }
  }
  return {
    sections: [
      {
        title: "Featured Tracks",
        items: DEMO_CATALOG,
      },
    ],
  }
}

export async function getHomeFeedContinuation(
  continuation: string,
): Promise<HomeFeedResponse> {
  if (isTauriEnvironment() && continuation) {
    try {
      return withoutBlockedShelves(
        await invoke<HomeFeedResponse>("get_home_feed_continuation", {
          continuation,
        }),
      )
    } catch {
      return { sections: [] }
    }
  }
  return { sections: [] }
}

export async function getPlaylistDetails(
  playlistId: string,
): Promise<PlaylistDetails> {
  if (isTauriEnvironment() && playlistId) {
    return withFirstSongCover(
      await invoke<PlaylistDetails>("get_playlist_details", {
        playlistId,
      }),
      playlistId,
    )
  }
  throw new Error("Tauri environment not available")
}

/**
 * A playlist without a cover of its own takes its first song's artwork. The cover is
 * remembered under the id it was asked for as well as its own, which can differ ("VL…").
 */
export function withFirstSongCover(details: PlaylistDetails, askedId?: string): PlaylistDetails {
  if (!isMissingCover(details.thumbnailUrl)) return details
  const cover = firstSongCover(details.tracks ?? [])
  if (!cover) return details
  rememberCover(details.id, cover)
  if (askedId) rememberCover(askedId, cover)
  return { ...details, thumbnailUrl: cover }
}

/** How many coverless playlists are looked up for their first song in one Library load. */
const MAX_COVER_LOOKUPS = 8

/**
 * Library shelves with first-song covers on the playlists that have none. One not opened
 * before is looked up (a few at a time); a lookup that fails leaves that card as it was.
 */
async function withFirstSongCovers(feed: HomeFeedResponse): Promise<HomeFeedResponse> {
  const coverless = feed.sections
    .flatMap((section) => section.items)
    .filter((item) => item.playlistId && item.itemType !== "artist" && isMissingCover(item.thumbnailUrl))
  if (coverless.length === 0) return feed
  const unknown = coverless.filter((item) => !rememberedCover(item.playlistId)).slice(0, MAX_COVER_LOOKUPS)
  await Promise.allSettled(unknown.map((item) => getPlaylistDetails(item.playlistId!)))
  return {
    ...feed,
    sections: feed.sections.map((section) => ({
      ...section,
      items: section.items.map((item) => {
        if (!item.playlistId || !isMissingCover(item.thumbnailUrl)) return item
        const cover = coverOrFirstSong(item.playlistId, item.thumbnailUrl)
        return cover ? { ...item, thumbnailUrl: cover } : item
      }),
    })),
  }
}

export async function getPlaylistContinuation(continuation: string): Promise<PlaylistPage> {
  if (isTauriEnvironment() && continuation) {
    return await invoke<PlaylistPage>("get_playlist_continuation", { continuation })
  }
  return { tracks: [] }
}

/**
 * Loads the pages after the first one, handing each to `onPage`. Stops when there are no
 * more, when `shouldContinue` says so, at MAX_PLAYLIST_TRACKS, or on a repeated token.
 * A failed page ends the paging quietly; the songs already loaded stay.
 */
export async function loadRemainingPlaylistPages(
  first: PlaylistDetails,
  onPage: (tracks: PlaylistTrack[]) => void,
  shouldContinue: () => boolean = () => true,
): Promise<void> {
  let token = first.continuation
  let total = first.tracks.length
  const seen = new Set<string>()
  while (token && !seen.has(token) && total < MAX_PLAYLIST_TRACKS && shouldContinue()) {
    seen.add(token)
    let page: PlaylistPage
    try {
      page = await getPlaylistContinuation(token)
    } catch (error) {
      console.warn("Could not load more songs", error)
      return
    }
    if (!shouldContinue()) return
    if (page.tracks.length > 0) {
      onPage(page.tracks)
      total += page.tracks.length
    }
    token = page.continuation
  }
}

/** The whole playlist in one go, for imports. */
export async function getFullPlaylistDetails(playlistId: string): Promise<PlaylistDetails> {
  const details = await getPlaylistDetails(playlistId)
  const tracks = [...details.tracks]
  await loadRemainingPlaylistPages(details, (more) => tracks.push(...more))
  return { ...details, tracks: tracks.slice(0, MAX_PLAYLIST_TRACKS), continuation: undefined }
}

/** Artist pages, kept per channel so reopening one (Back, then forward again) is instant. */
const artistPages = new Map<string, ArtistPage>()
const artistRequests = new Map<string, Promise<ArtistPage>>()

/**
 * An artist's page: banner, top songs and their albums/singles. The first request for a
 * channel is shared by everyone asking for it at the same time; failures are not cached,
 * so a flaky connection doesn't stick an error on the artist for the rest of the session.
 */
export async function fetchArtist(browseId: string): Promise<ArtistPage> {
  const cached = artistPages.get(browseId)
  if (cached) return cached
  const pending = artistRequests.get(browseId)
  if (pending) return pending
  if (!isTauriEnvironment() || !browseId) {
    throw new Error("Tauri environment not available")
  }
  const request = invoke<ArtistPage>("get_artist", { browseId }).then(
    (page) => {
      artistPages.set(browseId, page)
      artistRequests.delete(browseId)
      return page
    },
    (error) => {
      artistRequests.delete(browseId)
      throw error
    },
  )
  artistRequests.set(browseId, request)
  return request
}

/** Rejects when YouTube can't be reached, so callers keep their saved history. */
export async function getHistory(): Promise<HomeFeedResponse> {
  if (isTauriEnvironment()) {
    return await invoke<HomeFeedResponse>("get_history")
  }
  return { sections: [] }
}

/** Rejects when YouTube can't be reached, so callers keep the playlists already shown. */
export async function getLibraryPlaylists(): Promise<HomeFeedResponse> {
  if (isTauriEnvironment()) {
    return withFirstSongCovers(await invoke<HomeFeedResponse>("get_library_playlists"))
  }
  return { sections: [] }
}

/** One tab of the signed-in user's library: saved albums, subscribed artists, liked songs or uploads. */
export async function getLibraryTab(tab: "albums" | "artists" | "songs" | "uploads"): Promise<SearchResult[]> {
  if (!isTauriEnvironment()) return []
  const items = await invoke<SearchResult[]>("get_library_tab", { tab })
  // Uploads play on their own player; knowing them here saves a failed try on YouTube's.
  if (tab === "uploads") rememberUploads(items.map((item) => item.videoId))
  return items.map(cleanSearchResultMetadata)
}

const RECENT_SEARCHES_KEY = "dot_music_recent_searches"
const MAX_RECENT_SEARCHES = 12

export function getRecentSearches(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_SEARCHES_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    // Only strings: anything else in a hand-edited or corrupted entry would crash rendering.
    return Array.isArray(parsed)
      ? parsed.filter((q): q is string => typeof q === "string" && q.trim() !== "").slice(0, MAX_RECENT_SEARCHES)
      : []
  } catch {
    return []
  }
}

export function saveRecentSearch(query: string): string[] {
  const trimmed = query.trim()
  if (!trimmed) return getRecentSearches()
  try {
    const current = getRecentSearches()
    const filtered = current.filter(
      (q) => q.toLowerCase() !== trimmed.toLowerCase(),
    )
    const updated = [trimmed, ...filtered].slice(0, MAX_RECENT_SEARCHES)
    localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(updated))
    return updated
  } catch {
    return []
  }
}

export function removeRecentSearch(query: string): string[] {
  try {
    const current = getRecentSearches()
    const updated = current.filter(
      (q) => q.toLowerCase() !== query.toLowerCase(),
    )
    localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(updated))
    return updated
  } catch {
    return []
  }
}

export function clearRecentSearches(): void {
  try {
    localStorage.removeItem(RECENT_SEARCHES_KEY)
  } catch {
    // ignore
  }
}

export function cleanSearchResultMetadata(item: SearchResult): SearchResult {
  let title = item.title?.trim() ?? "";
  let artist = item.artist?.trim() ?? "";

  // Strip leading Song • / Video • prefixes
  artist = artist.replace(/^(?:Song|Video|Track|Single|EP|Album)\s*[•·]\s*/i, "").trim();

  // If artist ended up generic or literally "Song" / "Video", parse from "Artist - Title"
  if (
    (!artist || artist.toLowerCase() === "song" || artist.toLowerCase() === "video" || artist.toLowerCase() === "artist") &&
    title.includes(" - ")
  ) {
    const parts = title.split(" - ");
    artist = parts[0].trim();
    title = parts.slice(1).join(" - ").trim();
  }

  // Strip channel suffixes
  if (artist.endsWith(" - Topic")) {
    artist = artist.slice(0, -8).trim();
  } else if (artist.endsWith("VEVO") && artist.length > 4) {
    artist = artist.slice(0, -4).trim();
  } else if (artist.endsWith(" Official") && artist.length > 9) {
    artist = artist.slice(0, -9).trim();
  }

  // Clean trailing video markers from title e.g. "(Official Video)", "[Lyric Video]"
  title = title.replace(/\s*[([](?:official\s*(?:music\s*)?video|official\s*audio|lyric\s*video|visualizer|audio)[)\]]/gi, "").trim();

  return {
    ...item,
    title: title || item.title,
    artist: artist || "Unknown Artist",
  };
}

/**
 * Searches YouTube tracks.
 * - In Tauri Desktop: delegates to native Rust backend (no CORS, live search without API key).
 * - In Browser with API key: uses YouTube Data API v3.
 * - In Browser without API key: falls back to local demo catalog.
 */
/**
 * Searches for songs, videos, artists, albums and playlists at once. With `kind`, asks for
 * a longer list of just that kind (the other groups come back empty).
 */
export async function searchAll(query: string, kind?: SearchKind): Promise<SearchResults> {
  const cleanQuery = query.trim()
  if (!cleanQuery) return EMPTY_SEARCH_RESULTS

  if (!isTauriEnvironment()) {
    // In a plain browser only the song search exists.
    if (kind && kind !== "song") return EMPTY_SEARCH_RESULTS
    return { ...EMPTY_SEARCH_RESULTS, songs: await searchTracks(cleanQuery) }
  }

  return cleanSearchResults(await invoke<SearchResults>("search_all", { query: cleanQuery, filter: kind ?? null }))
}

function cleanSearchResults(results: SearchResults): SearchResults {
  return {
    top: results.top ? cleanSearchResultMetadata(results.top) : undefined,
    songs: results.songs.map(cleanSearchResultMetadata),
    videos: results.videos.map(cleanSearchResultMetadata),
    // Artists, albums and playlists arrive clean: their second line is not an artist credit to tidy.
    artists: results.artists,
    albums: results.albums,
    playlists: results.playlists,
    continuation: results.continuation,
  }
}

/** The next page of a one-kind search, from the `continuation` its last page came with. */
export async function searchMore(continuation: string): Promise<SearchResults> {
  if (!isTauriEnvironment() || !continuation) return EMPTY_SEARCH_RESULTS
  return cleanSearchResults(await invoke<SearchResults>("search_more", { continuation }))
}

const resultKey = (item: SearchResult) => item.videoId || item.playlistId || ""

/**
 * `results` with the next page added to each group, skipping anything already listed.
 * The continuation becomes the new page's, so a last page ends the list.
 */
export function appendSearchResults(results: SearchResults, more: SearchResults): SearchResults {
  const join = (have: SearchResult[], extra: SearchResult[]) => {
    const seen = new Set(have.map(resultKey))
    return [...have, ...extra.filter((item) => resultKey(item) && !seen.has(resultKey(item)))]
  }
  return {
    top: results.top,
    songs: join(results.songs, more.songs),
    videos: join(results.videos, more.videos),
    artists: join(results.artists, more.artists),
    albums: join(results.albums, more.albums),
    playlists: join(results.playlists, more.playlists),
    continuation: more.continuation,
  }
}

/** What YouTube Music suggests for a half-typed search. Empty when it can't be asked. */
export async function searchSuggestions(query: string): Promise<string[]> {
  const cleanQuery = query.trim()
  if (!isTauriEnvironment() || !cleanQuery) return []
  try {
    return await invoke<string[]>("search_suggestions", { query: cleanQuery })
  } catch {
    return []
  }
}

/** The songs of a radio (an album's, a playlist's or an artist's mix), in its order. */
export async function getRadio(playlistId: string, videoId?: string): Promise<SearchResult[]> {
  if (!isTauriEnvironment() || !playlistId) return []
  const songs = (await invoke<SearchResult[]>("get_radio", { playlistId, videoId: videoId ?? null })).map(
    cleanSearchResultMetadata,
  )
  // A radio made only of blocked artists was asked for on purpose (their own mix or album).
  const allowed = withoutBlocked(songs)
  return allowed.length > 0 ? allowed : songs
}

/** A song by its video id (what a pasted link needs to play), or null when there is none. */
export async function getSong(videoId: string): Promise<SearchResult | null> {
  if (!isTauriEnvironment() || !videoId) return null
  const song = await invoke<SearchResult | null>("get_song", { videoId })
  return song ? cleanSearchResultMetadata(song) : null
}

export async function searchTracks(
  query: string,
  apiKey?: string,
): Promise<SearchResult[]> {
  const cleanQuery = query.trim()
  if (!cleanQuery) return []

  // 1. If running inside Tauri desktop app, use Rust native search
  if (isTauriEnvironment()) {
    try {
      const results = await invoke<SearchResult[]>("search_tracks", { query: cleanQuery })
      return results.map(cleanSearchResultMetadata)
    } catch (error) {
      throw new Error(
        error instanceof Error ? error.message : "Tauri native search failed.",
      )
    }
  }

  // 2. If running in pure web browser with an API key, use Data API v3
  if (apiKey) {
    const params = new URLSearchParams({
      part: "snippet",
      type: "video",
      videoEmbeddable: "true",
      maxResults: "5",
      q: cleanQuery,
      key: apiKey,
    })

    const response = await fetch(
      `https://www.googleapis.com/youtube/v3/search?${params.toString()}`,
    )

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({})) as {
        error?: { message?: string }
      }
      throw new Error(
        errorData.error?.message ?? "YouTube search request failed.",
      )
    }

    const data = await response.json() as {
      items?: Array<{
        id?: { videoId?: string }
        snippet?: {
          channelTitle?: string
          thumbnails?: { medium?: { url?: string }; default?: { url?: string } }
          title?: string
        }
      }>
    }

    return (data.items ?? [])
      .filter((item) => item.id?.videoId && item.snippet?.title)
      .map((item) =>
        cleanSearchResultMetadata({
          videoId: item.id!.videoId!,
          title: item.snippet!.title!,
          artist: item.snippet!.channelTitle ?? "Unknown Artist",
          thumbnailUrl:
            item.snippet!.thumbnails?.medium?.url ??
            item.snippet!.thumbnails?.default?.url ??
            "",
        })
      )
  }

  // 3. Fallback for pure web browser without API key: search local demo catalog
  const lowerQuery = cleanQuery.toLowerCase()
  return DEMO_CATALOG.filter(
    (item) =>
      item.title.toLowerCase().includes(lowerQuery) ||
      item.artist.toLowerCase().includes(lowerQuery),
  )
}

export async function recordPlayback(
  videoId: string,
  duration: number,
  elapsed: number,
): Promise<boolean> {
  if (!isTauriEnvironment() || !videoId) return false
  try {
    return await invoke<boolean>("record_playback", {
      videoId,
      duration,
      elapsed,
    })
  } catch (err) {
    console.warn("[DOT Music] Failed to record playback to YouTube:", err)
    return false
  }
}

export interface QueueSession {
  history: SearchResult[]
  currentTrack: SearchResult | null
  upcoming: SearchResult[]
  currentTime: number
  isAutoplay: boolean
}

export async function saveQueueSession(session: QueueSession): Promise<boolean> {
  if (isTauriEnvironment()) {
    try {
      return await invoke<boolean>("save_queue_session", { session })
    } catch (e) {
      console.error("[DOT Music] Failed to save queue session via Tauri:", e)
      return false
    }
  }
  return false
}

export async function getQueueSession(): Promise<QueueSession | null> {
  if (isTauriEnvironment()) {
    try {
      return await invoke<QueueSession | null>("get_queue_session")
    } catch (e) {
      console.error("[DOT Music] Failed to get queue session via Tauri:", e)
      return null
    }
  }
  return null
}

export interface RecommendationExclusions {
  /** Video IDs that must not be recommended. */
  ids?: string[]
  /** Songs whose other uploads (official video, audio, lyric video…) must not come back either. */
  tracks?: Array<{ title: string; artist: string }>
}

export async function getRelatedRecommendations(
  videoId: string,
  limit = 10,
  exclude: RecommendationExclusions = {},
): Promise<SearchResult[]> {
  if (isTauriEnvironment()) {
    try {
      return withoutBlocked(
        await invoke<SearchResult[]>("get_related_recommendations", {
          videoId,
          limit,
          excludeIds: exclude.ids ?? [],
          excludeTracks: exclude.tracks ?? [],
        }),
      )
    } catch (e) {
      console.error("[DOT Music] Failed to get related recommendations via Tauri:", e)
      return []
    }
  }
  return []
}

/** One block of a song's credits: "Produced by" and the people under it. */
export interface CreditSection {
  title: string
  names: string[]
}

/** The credits YouTube Music lists for a song; empty when it lists none. Throws when the lookup fails. */
export async function getSongCredits(videoId: string): Promise<CreditSection[]> {
  if (!isTauriEnvironment() || !videoId) return []
  return await invoke<CreditSection[]>("get_song_credits", { videoId })
}

/** The album a song is on (its browse id, to open as a page), or null when it has none. */
export async function getSongAlbumId(videoId: string): Promise<string | null> {
  if (!isTauriEnvironment() || !videoId) return null
  return (await invoke<string | null>("get_song_album", { videoId })) ?? null
}

/** Songs autoplay suggested recently, so a skipped suggestion isn't pushed again soon. */
const RECENTLY_RECOMMENDED_MAX = 200
const recentlyRecommended: string[] = []

function rememberRecommended(tracks: SearchResult[]) {
  recentlyRecommended.push(...tracks.map((t) => t.videoId))
  if (recentlyRecommended.length > RECENTLY_RECOMMENDED_MAX) {
    recentlyRecommended.splice(0, recentlyRecommended.length - RECENTLY_RECOMMENDED_MAX)
  }
}

/**
 * Fresh songs to continue playback after the queue runs out. Seeds YouTube Music's radio
 * from the current song and excludes everything already heard, queued or recently
 * suggested, so autoplay doesn't bounce around one small cluster of songs. If that seed's
 * radio has nothing new left, it tries once more from another recent song.
 */
export async function getAutoplayTracks(session: QueueSession, limit = 10): Promise<SearchResult[]> {
  const heard = [...session.history, ...(session.currentTrack ? [session.currentTrack] : []), ...session.upcoming]
  const exclude: RecommendationExclusions = {
    ids: [...new Set([...heard.map((t) => t.videoId), ...recentlyRecommended])],
    tracks: heard.map((t) => ({ title: t.title, artist: t.artist })),
  }

  const seeds = [session.currentTrack, ...session.history.slice().reverse()]
    .filter((t): t is SearchResult => Boolean(t?.videoId))
    .map((t) => t.videoId)
  const primary = seeds[0]
  if (!primary) return []

  let tracks = await getRelatedRecommendations(primary, limit, exclude)
  if (tracks.length === 0) {
    // That radio is exhausted; branch out from a different recent song.
    const pool = seeds.slice(1, 6).filter((id) => id !== primary)
    const alternate = pool[Math.floor(Math.random() * pool.length)]
    if (alternate) tracks = await getRelatedRecommendations(alternate, limit, exclude)
  }
  rememberRecommended(tracks)
  return tracks
}

export async function getPlayerServerUrl(): Promise<string | null> {
  if (isTauriEnvironment()) {
    try {
      return await invoke<string>("get_player_server_url")
    } catch (e) {
      console.error("[DOT Music] Failed to get player server url via Tauri:", e)
      return null
    }
  }
  return null
}
