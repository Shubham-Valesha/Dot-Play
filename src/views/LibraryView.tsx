import { memo, useEffect, useState } from "react";
import { ArrowDownAZ, Clock3, Download, Library, Plus, RefreshCw, Search, UserPlus } from "lucide-react";
import { CardGrid } from "../components/TrackCard";
import { SectionHeader } from "../components/SectionHeader";
import { getLibraryTab, type HomeSection, type SearchResult } from "../lib/search";
import { LIBRARY_TABS, findAndSort, type LibrarySort, type LibraryTab } from "../lib/libraryTabs";
import type { BrowseProps } from "./types";

interface LibraryViewProps extends BrowseProps {
  isLoggedIn: boolean;
  isLoggingIn: boolean;
  isLoading: boolean;
  sections: HomeSection[];
  featuredPlaylists: SearchResult[];
  onRefresh: () => void;
  onSignIn: () => void;
  onNewPlaylist: () => void;
  /** Playlists imported from other services, kept on this Mac. */
  importedPlaylists: SearchResult[];
  onImport: () => void;
}

/** Saved playlists from the account, then playlists featured on the home feed. */
export const LibraryView = memo(function LibraryView({
  isLoggedIn,
  isLoggingIn,
  isLoading,
  sections,
  featuredPlaylists,
  onRefresh,
  onSignIn,
  onNewPlaylist,
  importedPlaylists,
  onImport,
  ...browse
}: LibraryViewProps) {
  const [tab, setTab] = useState<LibraryTab>("playlists");
  const [find, setFind] = useState("");
  const [sort, setSort] = useState<LibrarySort>("recent");
  // What each tab loaded, kept while the Library stays open; "error" when it couldn't.
  const [loaded, setLoaded] = useState<Partial<Record<LibraryTab, SearchResult[] | "error">>>({});
  const [reloads, setReloads] = useState(0);
  const tabItems = loaded[tab];
  const needsLoad = isLoggedIn && tab !== "playlists" && tabItems === undefined;
  useEffect(() => {
    if (!needsLoad) return;
    let stale = false;
    getLibraryTab(tab).then(
      (items) => {
        if (!stale) setLoaded((all) => ({ ...all, [tab]: items }));
      },
      () => {
        if (!stale) setLoaded((all) => ({ ...all, [tab]: "error" }));
      },
    );
    return () => {
      stale = true;
    };
  }, [needsLoad, tab, reloads]);
  const refresh = () => {
    if (tab === "playlists") onRefresh();
    else {
      setLoaded((all) => ({ ...all, [tab]: undefined }));
      setReloads((n) => n + 1);
    }
  };
  const shown = (items: SearchResult[]) => findAndSort(items, find, sort);
  const tabList = Array.isArray(tabItems) ? shown(tabItems) : [];
  const tabLabel = LIBRARY_TABS.find((t) => t.id === tab)!.label.toLowerCase();
  const isSongTab = tab === "songs" || tab === "uploads";

  return (
    <div className="library-view-container" aria-label="Playlists and library">
      <div className="history-header-panel">
        <div className="history-header-meta">
          <span className="dot-red-accent" />
          <div>
            <h2 className="history-header-title">Playlists & Library</h2>
            <p className="history-header-subtitle">
              {isLoggedIn
                ? "Your liked music, saved playlists, and collections"
                : "Personalized playlists and YouTube Music collections"}
            </p>
          </div>
        </div>

        <div className="library-header-actions">
          <button type="button" className="history-refresh-btn import-library-btn" onClick={onImport}>
            <Download size={13} />
            <span>Import Playlist</span>
          </button>
          {isLoggedIn && (
            <>
              <button type="button" className="history-refresh-btn" onClick={onNewPlaylist}>
                <Plus size={13} />
                <span>New Playlist</span>
              </button>
              <button
                type="button"
                className="history-refresh-btn"
                onClick={refresh}
                disabled={isLoading || needsLoad}
                title="Refresh"
              >
                <RefreshCw size={13} className={isLoading || needsLoad ? "history-spin" : ""} />
                <span>Refresh</span>
              </button>
            </>
          )}
        </div>
      </div>

      <div className="library-toolbar">
        {isLoggedIn && (
          <div className="search-filter-pills" role="tablist" aria-label="Library">
            {LIBRARY_TABS.map(({ id, label }) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                className={`search-filter-pill ${tab === id ? "active" : ""}`}
                onClick={() => setTab(id)}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        <label className="library-find">
          <Search size={13} />
          <input
            type="text"
            placeholder="Find in library"
            aria-label="Find in library"
            value={find}
            onChange={(e) => setFind(e.target.value)}
          />
        </label>
        <button
          type="button"
          className="history-refresh-btn"
          onClick={() => setSort(sort === "recent" ? "az" : "recent")}
          title={sort === "recent" ? "Sorted by recently added. Click for A to Z" : "Sorted A to Z. Click for recently added"}
        >
          {sort === "recent" ? <Clock3 size={13} /> : <ArrowDownAZ size={13} />}
          <span>{sort === "recent" ? "Recent" : "A to Z"}</span>
        </button>
      </div>

      {tab !== "playlists" && isLoggedIn && (
        <section className="content-section">
          {tabItems === undefined ? (
            <div className="history-loading-view" style={{ padding: "40px 0", textAlign: "center" }}>
              <span className="loading-spinner large" />
              <p className="loading-label" style={{ marginTop: 12 }}>Loading your {tabLabel}...</p>
            </div>
          ) : tabItems === "error" ? (
            <p className="library-empty">Couldn't load your {tabLabel}. Click Refresh to try again.</p>
          ) : tabList.length === 0 ? (
            <p className="library-empty">
              {tabItems.length === 0 ? `No ${tabLabel} in your library yet.` : `Nothing matches "${find.trim()}".`}
            </p>
          ) : (
            <CardGrid
              items={tabList}
              keyPrefix={`library-${tab}-`}
              fallbackKind={isSongTab ? "song" : "playlist"}
              withContext={isSongTab}
              {...browse}
            />
          )}
        </section>
      )}

      {(tab === "playlists" || !isLoggedIn) && (
        <>
      {shown(importedPlaylists).length > 0 && (
        <section className="content-section">
          <SectionHeader title="Imported" />
          <CardGrid
            items={shown(importedPlaylists)}
            keyPrefix="imported-"
            fallbackKind="playlist"
            withContext={false}
            {...browse}
          />
        </section>
      )}

      {!isLoggedIn && (
        <div className="history-auth-prompt" style={{ margin: "16px 0 24px" }}>
          <div className="history-auth-icon-wrap">
            <Library size={28} strokeWidth={1.8} />
          </div>
          <h3 className="history-auth-title">Sync your saved playlists</h3>
          <p className="history-auth-desc">
            Sign in with your Google account to access your Liked Music, custom playlists, and saved
            albums in one click.
          </p>
          <button
            type="button"
            className="history-signin-btn"
            disabled={isLoggingIn}
            onClick={onSignIn}
          >
            <UserPlus size={14} />
            <span>{isLoggingIn ? "Connecting…" : "Sign In with Google"}</span>
          </button>
        </div>
      )}

      {isLoggedIn && isLoading && sections.length === 0 ? (
        <div className="history-loading-view" style={{ padding: "40px 0", textAlign: "center" }}>
          <span className="loading-spinner large" />
          <p className="loading-label" style={{ marginTop: 12 }}>
            Loading your saved playlists...
          </p>
        </div>
      ) : (
        sections.filter((section) => shown(section.items).length > 0).map((section, idx) => (
          <section key={idx} className="content-section">
            <SectionHeader title={section.title} />
            <CardGrid
              items={shown(section.items)}
              keyPrefix={`${idx}-`}
              fallbackKind="playlist"
              withContext={false}
              {...browse}
            />
          </section>
        ))
      )}

      {featuredPlaylists.length > 0 && !find.trim() && (
        <section className="content-section" style={{ marginTop: 20 }}>
          <SectionHeader title="Featured & Recommended Playlists" />
          <CardGrid
            items={featuredPlaylists.slice(0, 12)}
            keyPrefix="feat-"
            fallbackKind="playlist"
            withContext={false}
            {...browse}
          />
        </section>
      )}
        </>
      )}
    </div>
  );
});
