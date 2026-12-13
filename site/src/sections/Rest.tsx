import { DISCORD_URL } from "../lib/community";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { animate, motion, useInView, useReducedMotion } from "motion/react";
import { Check, Copy, Download, FolderInput, ShieldCheck, Terminal } from "lucide-react";
import { GUIDE_LINKS } from "../lib/guideLinks";
import { ISSUES_URL, RELEASES_URL, REPO_URL, VISITOR_PLATFORM, downloadFor, visitorDownload, type Platform, type RepoInfo } from "../lib/github";
import { Logo, StarButton } from "./Nav";

function Counter({ to, decimals = 0, suffix = "" }: { to: number; decimals?: number; suffix?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const inView = useInView(ref, { once: true, amount: 0.6 });
  const reduce = useReducedMotion();
  const [value, setValue] = useState(reduce ? to : 0);
  useEffect(() => {
    if (!inView || reduce) return;
    const controls = animate(0, to, { duration: 1.4, ease: [0.22, 1, 0.36, 1], onUpdate: setValue });
    return () => controls.stop();
  }, [inView, reduce, to]);
  return (
    <span ref={ref}>
      {value.toFixed(decimals)}
      {suffix}
    </span>
  );
}

const STATS = [
  { value: <Counter to={17} suffix=" MB" />, label: "The whole app. Built with Tauri and Rust, not a bundled browser." },
  { value: <Counter to={6} suffix=" MB" />, label: "The download." },
  { value: <Counter to={0} suffix=" MB" />, label: "Memory the menu bar player uses while it's closed." },
  { value: <span>⏯</span>, label: "Media keys, AirPods, Control Center and the lock screen, natively." },
];

export function BuiltLight() {
  return (
    <section className="section built" aria-labelledby="built-title">
      <p className="kicker">
        <span className="red-dot" /> Built light
      </p>
      <h2 id="built-title" className="section-title">
        Small, fast, and very much a Mac app.
      </h2>
      <div className="stats">
        {STATS.map((s, i) => (
          <motion.div
            key={i}
            className="stat"
            initial={{ opacity: 0, y: 24 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.5 }}
            transition={{ delay: i * 0.08, duration: 0.6 }}
          >
            <div className="stat-value">{s.value}</div>
            <p className="stat-label">{s.label}</p>
          </motion.div>
        ))}
      </div>
    </section>
  );
}

const XATTR = "xattr -dr com.apple.quarantine /Applications/dot-music.app";
/** The one-line installer (site/public/install.sh), served from this site. */
const INSTALL_COMMAND = `curl -fsSL ${typeof location !== "undefined" ? location.origin : "https://dot-music.anshbhatt.space"}/install.sh | sh`;
const INSTALL_SOURCE = "https://github.com/ansh-logics/Dot-Play/blob/main/site/public/install.sh";

function CopyCommand({ command = XATTR }: { command?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="command">
      <code tabIndex={0}>{command}</code>
      <button
        type="button"
        className="command-copy"
        aria-label={copied ? "Copied" : "Copy command"}
        aria-live="polite"
        onClick={() => {
          // Clipboard access can be refused (permissions, insecure context); the command stays
          // on screen to select by hand.
          navigator.clipboard
            ?.writeText(command)
            .then(() => {
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1600);
            })
            .catch(() => {});
        }}
      >
        {copied ? <Check size={16} /> : <Copy size={16} />}
      </button>
    </div>
  );
}

function macSteps(info: RepoInfo) {
  return [
    {
      icon: <Download size={22} />,
      title: "Download",
      body: (
        <>
          Get the <a href={info.dmgUrl ?? RELEASES_URL}>.dmg from the latest release</a>
          {info.version ? ` (${info.version})` : ""}.
        </>
      ),
    },
    { icon: <FolderInput size={22} />, title: "Drag to Applications", body: <>Open the .dmg and drag dot-music into Applications.</> },
    {
      icon: <ShieldCheck size={22} />,
      title: "Allow it once",
      body: (
        <>
          The first launch is blocked because the app isn't signed with an Apple Developer ID yet. Open it once, then go to{" "}
          <b>System Settings → Privacy &amp; Security</b> and click <b>Open Anyway</b>. Or run:
        </>
      ),
      extra: <CopyCommand />,
    },
  ];
}

function windowsSteps(info: RepoInfo) {
  const win = downloadFor(info, "windows");
  return [
    {
      icon: <Download size={22} />,
      title: "Download",
      body: (
        <>
          Get the <a href={win.url}>Windows installer (.exe)</a>
          {win.version ? ` (${win.version})` : ""}. Windows 10 or 11, 64-bit.
        </>
      ),
    },
    {
      icon: <FolderInput size={22} />,
      title: "Run the installer",
      body: <>Open the downloaded file. It installs dot-music for you and adds it to the Start menu. Updates install themselves after that.</>,
    },
    {
      icon: <ShieldCheck size={22} />,
      title: "Allow it once",
      body: (
        <>
          The installer isn't code-signed yet, so Windows SmartScreen may stop it. Click <b>More info</b>, then <b>Run anyway</b>.
        </>
      ),
    },
  ];
}

const PLATFORM_LABEL: Record<Platform, string> = { mac: "Mac", windows: "Windows" };

export function Install({ info }: { info: RepoInfo }) {
  const [platform, setPlatform] = useState<Platform>(VISITOR_PLATFORM);
  const steps: Array<{ icon: ReactNode; title: string; body: ReactNode; extra?: ReactNode }> =
    platform === "windows" ? windowsSteps(info) : macSteps(info);
  return (
    <section className="section" id="install" aria-labelledby="install-title">
      <p className="kicker">
        <span className="red-dot" /> Install
      </p>
      <h2 id="install-title" className="section-title">
        Up and running in a minute.
      </h2>
      <div className="platform-switch" role="tablist" aria-label="Your computer">
        {(["mac", "windows"] as const).map((p) => (
          <button
            key={p}
            type="button"
            role="tab"
            aria-selected={platform === p}
            className={platform === p ? "is-on" : undefined}
            onClick={() => setPlatform(p)}
          >
            {PLATFORM_LABEL[p]}
          </button>
        ))}
      </div>
      {platform === "mac" && (
        <motion.div
          className="quick-install"
          initial={{ opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.4 }}
          transition={{ duration: 0.6 }}
        >
          <div className="quick-install-text">
            <h3>
              <Terminal size={18} /> Fastest: one command, no security prompt
            </h3>
            <p>
              Paste this into Terminal. It downloads the latest version from GitHub, checks it, puts it in Applications
              and opens it, with no "can't be opened" warning. <a href={INSTALL_SOURCE}>Read the script</a>.
            </p>
          </div>
          <CopyCommand command={INSTALL_COMMAND} />
        </motion.div>
      )}
      {platform === "mac" && <p className="steps-or">Or download it yourself:</p>}
      <ol className="steps" key={platform}>
        {steps.map((s, i) => (
          <motion.li
            key={s.title}
            className="step"
            initial={{ opacity: 0, y: 24 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.4 }}
            transition={{ delay: i * 0.1, duration: 0.6 }}
          >
            <div className="step-head">
              <span className="step-icon">{s.icon}</span>
              <span className="step-num">{i + 1}</span>
            </div>
            <h3>{s.title}</h3>
            <p>{s.body}</p>
            {s.extra}
          </motion.li>
        ))}
      </ol>
    </section>
  );
}

/** Also the source of the FAQ structured data (src/prerender.tsx). */
export const FAQ = [
  {
    q: "What is dot(.)music?",
    a: "A free, open-source desktop app for YouTube Music on Mac and Windows. It plays your YouTube Music library in its own window, with word-synced lyrics, four player styles, a phone remote and Listen Together rooms.",
  },
  { q: "Is it free?", a: "Yes. dot(.)music is free, and the code is on GitHub." },
  { q: "Do I need a YouTube Music account?", a: "You sign in with your own YouTube Music account inside the app, so your library, playlists and history come with you." },
  {
    q: "Why does macOS warn me when I open it?",
    a: "The app is signed, but not yet with a paid Apple Developer ID, so macOS can't verify the developer when it's downloaded in a browser. Install it with the one-line Terminal command instead (see Install) and there's no warning, or allow it once in Privacy & Security. A notarized build is planned.",
  },
  {
    q: "Which computers does it run on?",
    a: "Macs with Apple silicon (M1 and later) on macOS 13 Ventura or newer, and 64-bit Windows 10 or 11 PCs. Intel Mac builds may come later.",
  },
  {
    q: "Why does Windows warn me when I install it?",
    a: "The installer isn't code-signed yet, so SmartScreen doesn't recognise it. Click More info, then Run anyway. You only need to do this once; updates install themselves.",
  },
  {
    q: "What is immersive mode?",
    a: "A full-screen clock with the song that's playing, on as many displays as you like. Each display shows the clock, big synced lyrics or the artwork, in your player style. Press I in the app to start it; Esc takes you back to the player.",
  },
  {
    q: "Can it run as a screensaver?",
    a: "Yes, on Mac. In Settings → Immersive Mode, choose to start it after 2, 5 or 10 idle minutes while music plays. Any key or mouse move ends it, and it needs no extra permissions. Your Mac's display sleep still applies.",
  },
  {
    q: "How does Listen Together work?",
    a: "Choose Listen Together in the sidebar, start a room and send the invite link. Friends paste it into their own dot(.)music and join, up to 15 people. No audio is sent between you: each app plays the song itself, and a small relay only passes along what is playing and where, so everyone hears the same moment. The host controls playback and can let others control it too.",
  },
  {
    q: "How does the Phone Remote work?",
    a: "Turn it on in Settings → Phone Remote and scan the QR code with your phone's camera. The remote opens in your phone's browser; your computer asks you to allow it the first time. It works over any internet connection, Wi-Fi or mobile data, through a small relay that only passes along end-to-end encrypted messages it can't read.",
  },
  {
    q: "Where can I import playlists from?",
    a: "Paste a public playlist or album link from Spotify, Apple Music, Deezer or YouTube, or a plain list of songs, in Library → Import Playlist. Each song is matched on YouTube Music and the playlist is kept on your computer. Spotify shares the first 100 songs of a playlist.",
  },
  { q: "Is there a Linux version?", a: "Not yet. dot(.)music runs on Mac and Windows today." },
  { q: "Found a bug or have an idea?", a: "Open an issue on GitHub, or tell us on the Discord (the link is in the Community section). Feedback is very welcome." },
];

export function Faq() {
  return (
    <section className="section" id="faq" aria-labelledby="faq-title">
      <p className="kicker">
        <span className="red-dot" /> FAQ
      </p>
      <h2 id="faq-title" className="section-title">
        Questions, answered.
      </h2>
      <div className="faq">
        {FAQ.map((item) => (
          <details key={item.q} className="faq-item">
            <summary>{item.q}</summary>
            <p>{item.a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}

export function FinalCta({ info }: { info: RepoInfo }) {
  const main = visitorDownload(info);
  return (
    <section className="final">
      <div className="dotgrid" aria-hidden="true" />
      <h2 className="final-title">
        Put your music <span className="red">on</span>.
      </h2>
      <div className="hero-ctas">
        <a className="btn btn-red btn-lg" href={main.url}>
          <Download size={18} />
          {main.label}
        </a>
        <StarButton stars={info.stars} className="btn-lg" />
      </div>
    </section>
  );
}

export function Footer() {
  return (
    <footer className="footer">
      <Logo />
      <nav className="footer-links" aria-label="Project">
        <a href={REPO_URL}>GitHub</a>
        <a href={RELEASES_URL}>Releases</a>
        <a href={ISSUES_URL}>Report an issue</a>
        <a href={DISCORD_URL}>Discord</a>
      </nav>
      <nav className="footer-links footer-guides" aria-label="Guides">
        {GUIDE_LINKS.map((link) => (
          <a key={link.slug} href={`/${link.slug}`}>
            {link.label}
          </a>
        ))}
      </nav>
      <p className="footer-note">
        Built by Ansh Bhatt · Not affiliated with YouTube or Google · Song titles and cover art belong to their artists and labels.
      </p>
    </footer>
  );
}
