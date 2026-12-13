import { useEffect, useRef, useState } from "react";
import { Snowflake } from "lucide-react";
import { isSnowSeason } from "../lib/season";
import { startSnowCaps } from "../lib/snowCaps";

const OFF_KEY = "dm-site-snow-off";

interface Flake {
  x: number;
  y: number;
  r: number;
  speed: number;
  drift: number;
  phase: number;
  alpha: number;
}

function visitorZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "";
  } catch {
    return "";
  }
}

/**
 * Light snow over the page while it's winter where the visitor is. One canvas that takes no
 * clicks, stops while the tab is hidden, and never runs for visitors who ask for less motion.
 * Decided after the page loads, so the prerendered page is the same for everyone.
 */
export function Snow() {
  const [season, setSeason] = useState(false);
  const [on, setOn] = useState(true);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setSeason(!calm && isSnowSeason(new Date(), visitorZone()));
    try {
      setOn(localStorage.getItem(OFF_KEY) !== "1");
    } catch {
      /* private mode: snow stays on */
    }
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!season || !on || !canvas || !ctx) return;

    let width = 0;
    let height = 0;
    let flakes: Flake[] = [];
    let frame = 0;
    let last = performance.now();

    const makeFlake = (anywhere: boolean): Flake => {
      const depth = Math.random();
      return {
        x: Math.random() * width,
        y: anywhere ? Math.random() * height : -6,
        r: 0.8 + depth * 2,
        speed: 18 + depth * 42,
        drift: 6 + Math.random() * 14,
        phase: Math.random() * Math.PI * 2,
        alpha: 0.25 + depth * 0.55,
      };
    };

    const resize = () => {
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      // About one flake per 16,000 square pixels, capped so a huge screen stays cheap.
      const count = Math.min(110, Math.round((width * height) / 16000));
      flakes = Array.from({ length: count }, () => makeFlake(true));
    };

    const draw = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = "#fff";
      for (let i = 0; i < flakes.length; i++) {
        const f = flakes[i];
        f.y += f.speed * dt;
        f.phase += dt;
        const x = f.x + Math.sin(f.phase) * f.drift;
        if (f.y - f.r > height) flakes[i] = makeFlake(false);
        ctx.globalAlpha = f.alpha;
        ctx.beginPath();
        ctx.arc(x, f.y, f.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      frame = requestAnimationFrame(draw);
    };

    const start = () => {
      cancelAnimationFrame(frame);
      last = performance.now();
      frame = requestAnimationFrame(draw);
    };
    const onVisibility = () => (document.hidden ? cancelAnimationFrame(frame) : start());

    resize();
    start();
    window.addEventListener("resize", resize);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", onVisibility);
      ctx.clearRect(0, 0, width, height);
    };
  }, [season, on]);

  // The same weather on the buttons: snow settles on top, and a press knocks it off.
  useEffect(() => {
    if (!season || !on) return;
    return startSnowCaps();
  }, [season, on]);

  if (!season) return null;

  const toggle = () => {
    const next = !on;
    setOn(next);
    try {
      if (next) localStorage.removeItem(OFF_KEY);
      else localStorage.setItem(OFF_KEY, "1");
    } catch {
      /* nothing to remember it in */
    }
  };

  return (
    <>
      {on && <canvas ref={canvasRef} className="snow" aria-hidden="true" />}
      <button type="button" className={`snow-toggle${on ? " is-on" : ""}`} aria-pressed={on} onClick={toggle} title={on ? "Turn the snow off" : "Turn the snow on"}>
        <Snowflake size={15} aria-hidden="true" />
        <span>{on ? "Snow on" : "Snow off"}</span>
      </button>
    </>
  );
}
