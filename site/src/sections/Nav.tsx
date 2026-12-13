import { MessagesSquare, Star } from "lucide-react";
import { DISCORD_URL } from "../lib/community";
import { REPO_URL, visitorDownload, type RepoInfo } from "../lib/github";

export function Logo() {
  return (
    <a href="#top" className="logo" aria-label="dot(.)music home">
      dot(<span className="logo-dot" />)music
    </a>
  );
}

/** `compact` is the top bar's version: the star and the count, with the words as its label. */
export function StarButton({ stars, className = "", compact = false }: { stars: number | null; className?: string; compact?: boolean }) {
  return (
    <a
      className={`btn btn-ghost ${compact ? "btn-star " : ""}${className}`}
      href={REPO_URL}
      target="_blank"
      rel="noreferrer"
      aria-label={compact ? "Star on GitHub" : undefined}
      title={compact ? "Star on GitHub" : undefined}
    >
      <Star size={16} />
      {compact ? (stars !== null ? stars.toLocaleString() : "Star") : "Star on GitHub"}
      {!compact && stars !== null && <span className="btn-count">{stars.toLocaleString()}</span>}
    </a>
  );
}

export function Nav({ info }: { info: RepoInfo }) {
  return (
    <header className="nav">
      <Logo />
      <nav className="nav-links" aria-label="Sections">
        <a href="#features">Features</a>
        <a href="#install">Install</a>
        <a href="#community">Community</a>
        <a href="#faq">FAQ</a>
      </nav>
      <div className="nav-actions">
        <a className="btn btn-ghost btn-icon hide-sm" href={DISCORD_URL} target="_blank" rel="noreferrer" aria-label="Join the Discord" title="Join the Discord">
          <MessagesSquare size={16} />
        </a>
        <StarButton stars={info.stars} className="hide-sm" compact />
        <a className="btn btn-red btn-sm" href={visitorDownload(info).url}>
          Download
        </a>
      </div>
    </header>
  );
}
