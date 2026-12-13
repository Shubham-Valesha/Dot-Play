import { useEffect, useState } from "react";

export const REPO = "ansh-logics/Dot-Play";
export const REPO_URL = `https://github.com/${REPO}`;
export const RELEASES_URL = `${REPO_URL}/releases/latest`;
export const ISSUES_URL = `${REPO_URL}/issues`;
/** Fallback when the API is unavailable: Windows builds are the windows-v* pre-releases. */
export const WINDOWS_RELEASES_URL = `${REPO_URL}/releases`;

export type Platform = "mac" | "windows";

const UA = typeof navigator !== "undefined" ? navigator.userAgent : "";
/** iPadOS reports itself as a Mac; a touch screen gives it away. */
const IS_TOUCH_MAC = /Macintosh/.test(UA) && typeof navigator !== "undefined" && navigator.maxTouchPoints > 1;

/** The visitor's computer, to put the matching download first. Everything else gets the Mac. */
export const VISITOR_PLATFORM: Platform = /Windows/i.test(UA) ? "windows" : "mac";

/** Only a Mac or Windows PC can run the app; phones, tablets and Linux get pointed at the install
 *  section instead of a file they can't open. Without a user agent (prerender), assume a desktop. */
export const CAN_INSTALL_HERE = UA === "" || (/Windows|Macintosh/.test(UA) && !/iPhone|iPad|Android/.test(UA) && !IS_TOUCH_MAC);

export interface RepoInfo {
  stars: number | null;
  version: string | null;
  /** Direct link to the .dmg of the latest release, if there is one. */
  dmgUrl: string | null;
  dmgSizeMb: number | null;
  /** The Windows app releases separately (windows-v* pre-releases), so it has its own version. */
  windowsVersion: string | null;
  /** Direct link to the latest Windows installer (.exe), if there is one. */
  exeUrl: string | null;
  exeSizeMb: number | null;
  /** Installer downloads across every release (Mac, Windows and Linux), when GitHub answers. */
  downloads: number | null;
}

/** The lowest figure the site shows for downloads; the real count was past it in December 2026. */
const DOWNLOADS_FLOOR = 300;

/** "300+", "350+"...: the download count rounded down to a 50, never below the floor. */
export function downloadsLabel(downloads: number | null): string {
  const rounded = Math.floor((downloads ?? 0) / 50) * 50;
  return `${Math.max(DOWNLOADS_FLOOR, rounded).toLocaleString()}+`;
}

/** Download link, label details and fallback for one platform. */
export function downloadFor(info: RepoInfo, platform: Platform) {
  return platform === "windows"
    ? {
        url: info.exeUrl ?? WINDOWS_RELEASES_URL,
        label: "Download for Windows",
        version: info.windowsVersion,
        meta: `Windows 10 or 11 · 64-bit · ${info.exeSizeMb ? `${info.exeSizeMb} MB` : "~5 MB"}`,
      }
    : {
        url: info.dmgUrl ?? RELEASES_URL,
        label: "Download for Mac",
        version: info.version,
        meta: `macOS 13+ · Apple silicon · ${info.dmgSizeMb ? `${info.dmgSizeMb} MB` : "~7 MB"}`,
      };
}

/** The main download button: the visitor's platform, or the install section if they can't run it. */
export function visitorDownload(info: RepoInfo) {
  const main = downloadFor(info, VISITOR_PLATFORM);
  return CAN_INSTALL_HERE ? main : { ...main, url: "#install", label: "Get it for Mac or Windows" };
}

const CACHE_KEY = "dm-site-github-v4";
/** Kept across tabs and visits: the unauthenticated API allows 60 calls an hour per IP. */
const CACHE_MS = 30 * 60 * 1000;
const EMPTY: RepoInfo = {
  stars: null,
  version: null,
  dmgUrl: null,
  dmgSizeMb: null,
  windowsVersion: null,
  exeUrl: null,
  exeSizeMb: null,
  downloads: null,
};

interface Asset {
  name: string;
  size: number;
  browser_download_url: string;
  download_count?: number;
}
interface Release {
  tag_name: string;
  prerelease: boolean;
  draft: boolean;
  assets: Asset[];
}

const sizeMb = (asset: Asset | undefined) => (asset ? Math.round((asset.size / 1024 / 1024) * 10) / 10 : null);

function readCache(): RepoInfo | null {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const { at, info } = JSON.parse(raw) as { at: number; info: RepoInfo };
    return Date.now() - at < CACHE_MS ? info : null;
  } catch {
    return null;
  }
}

async function fetchInfo(): Promise<RepoInfo> {
  const get = (path: string) =>
    fetch(`https://api.github.com/repos/${REPO}${path}`, { headers: { Accept: "application/vnd.github+json" } }).then((r) =>
      r.ok ? r.json() : null,
    );
  // Newest first. The Mac release is the newest full release (what /releases/latest returns);
  // the Windows builds are windows-v* pre-releases. One list call covers both.
  const [repo, releases] = await Promise.all([
    get("").catch(() => null),
    get("/releases?per_page=100").catch(() => null) as Promise<Release[] | null>,
  ]);
  const release = Array.isArray(releases) ? releases.find((r) => !r.draft && !r.prerelease) : undefined;
  const dmg = release?.assets?.find((a) => a.name.endsWith(".dmg"));
  const windows = Array.isArray(releases)
    ? releases.find((r) => !r.draft && /^windows-v\d/.test(r.tag_name) && r.assets.some((a) => a.name.endsWith("-setup.exe")))
    : undefined;
  const exe = windows?.assets.find((a) => a.name.endsWith("-setup.exe"));
  // Installers only: the update archives and signature files are fetched by the app itself.
  const downloads = Array.isArray(releases)
    ? releases
        .flatMap((r) => r.assets ?? [])
        .filter((a) => /\.(dmg|exe|AppImage|deb)$/.test(a.name))
        .reduce((sum, a) => sum + (a.download_count ?? 0), 0)
    : null;
  return {
    stars: typeof repo?.stargazers_count === "number" ? repo.stargazers_count : null,
    version: typeof release?.tag_name === "string" ? release.tag_name : null,
    dmgUrl: dmg?.browser_download_url ?? null,
    dmgSizeMb: sizeMb(dmg),
    windowsVersion: windows ? windows.tag_name.replace(/^windows-/, "") : null,
    exeUrl: exe?.browser_download_url ?? null,
    exeSizeMb: sizeMb(exe),
    downloads,
  };
}

/**
 * Live star count and latest release from the GitHub API (unauthenticated, cached for the
 * half an hour). Everything degrades to plain links if the API is unavailable or rate-limited.
 */
export function useRepoInfo(): RepoInfo {
  const [info, setInfo] = useState<RepoInfo>(() => readCache() ?? EMPTY);
  useEffect(() => {
    if (readCache()) return;
    let cancelled = false;
    void fetchInfo().then((next) => {
      if (cancelled) return;
      setInfo(next);
      // A failed or rate-limited fetch isn't cached, so the next visit tries again.
      if (next.version === null && next.stars === null) return;
      try {
        localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), info: next }));
      } catch {
        // storage unavailable: fine, just refetch next time
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return info;
}
