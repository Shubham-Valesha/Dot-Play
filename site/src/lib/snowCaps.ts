/**
 * Snow that settles on the buttons and cards while it's snowing. Each element gets a
 * height-field mound on its flat top edge; brushing pushes snow away into falling flakes,
 * pressing jolts it into an avalanche of chunks, and snow regrows unevenly over 10-15s.
 */

/** What the snow settles on: every button, and the page's cards. */
const TARGETS = [".btn", ".mood-tabs", ".community-card", ".stat", ".step", ".quick-install", ".together-demo", ".bento-tile"];
/** Pill-shaped controls: snow the size a button gets, and they neither shelter cards nor are sheltered. */
const PILLS = ".btn, .mood-tabs";
const FRESH = TARGETS.map((target) => `${target}:not([data-snow])`).join(", ");

const MARK = "data-snow";
const HOST = "data-snow-host";
const CAP = "btn-snow";
const OUTSIDE = "btn-snow--outside";
const CHUNK = "btn-snow-chunk";
const FLAKE = "btn-snow-flake";
const HIT = "is-snow-hit";
const HIDDEN = "is-snow-hidden";

const SVG_NS = "http://www.w3.org/2000/svg";

// Room for up to ~22px of snow above the top edge, plus drooping lobes and cast shadow below.
const EDGE = 24;
const BOX_HEIGHT = 33;
const COL_STEP = 5.5;

const BRUSH_RADIUS = 13; // ~26px wide brush dent
const BRUSH_BAND_TOP = -24;
const BRUSH_BAND_BOTTOM = 26;

const REGROW_TICK_MS = 90; // ~11 updates/sec, only active while regrowing
const AVALANCHE_HOLD_MS = 700;
const RESIZE_DEBOUNCE_MS = 150;

// Token bucket capping shed flakes at ~40/sec total.
const MAX_FLAKE_TOKENS = 4;
const FLAKE_RATE_PER_MS = 0.04;

interface MoundState {
  el: HTMLElement;
  span: HTMLElement;
  svg: SVGSVGElement;
  shadowPath: SVGPathElement;
  capPath: SVGPathElement;
  width: number;
  clipped: boolean;
  isCard: boolean;
  xs: number[];
  targets: number[];
  heights: number[];
  lobes: number[];
  rates: number[];
  holdUntil: number;
  sheltered: boolean;
}

const rand = (min: number, max: number) => min + Math.random() * (max - min);
const dec = (value: number) => String(Math.round(value * 10) / 10);

/** Smooth Catmull-Rom cubic Bezier segments through `points`. */
function curveSegments(points: number[][], moveToFirst: boolean): string {
  if (points.length < 2) return "";
  let d = moveToFirst ? `M${dec(points[0][0])} ${dec(points[0][1])}` : "";
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] ?? points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2] ?? p2;
    d +=
      `C${dec(p1[0] + (p2[0] - p0[0]) / 6)} ${dec(p1[1] + (p2[1] - p0[1]) / 6)} ` +
      `${dec(p2[0] - (p3[0] - p1[0]) / 6)} ${dec(p2[1] - (p3[1] - p1[1]) / 6)} ` +
      `${dec(p2[0])} ${dec(p2[1])}`;
  }
  return d;
}

/** Build the height field, underside lobes, and per-column regrowth rates for one element. */
function buildField(width: number, height: number, corner: number, isCard: boolean) {
  const w = Math.max(24, width);
  const radius = Math.max(4, Math.min(corner, Math.max(16, height) / 2, w / 2));
  const margin = Math.min(radius, w * 0.3);
  const x0 = margin;
  const x1 = w - margin;
  const spanW = Math.max(12, x1 - x0);

  const cols = Math.max(8, Math.round(spanW / COL_STEP) + 1);
  const xs: number[] = new Array(cols);
  for (let i = 0; i < cols; i++) {
    xs[i] = x0 + (i / (cols - 1)) * spanW;
  }

  // Broad wave + finer lumps (different random phases for every element).
  const phase1 = rand(0, Math.PI * 2);
  const phase2 = rand(0, Math.PI * 2);
  const phase3 = rand(0, Math.PI * 2);
  const freq1 = rand(0.7, 1.5);
  const freq2 = rand(2.2, 4.0);
  const freq3 = rand(5.5, 9.5);

  // Asymmetric, unevenly spaced snow heaps.
  const heapCount = isCard
    ? Math.max(2, Math.round(spanW / rand(135, 195)) + (Math.random() < 0.5 ? 1 : 0))
    : spanW > 110
      ? Math.random() < 0.5
        ? 2
        : 3
      : Math.random() < 0.4
        ? 1
        : 2;

  const heaps: Array<{ c: number; hw: number; amp: number }> = [];
  for (let h = 0; h < heapCount; h++) {
    const c = x0 + rand(0.1, 0.9) * spanW;
    const hw = isCard ? rand(34, Math.min(115, spanW * 0.34)) : rand(16, Math.min(48, spanW * 0.42));
    const amp = isCard ? rand(14, 22) : Math.min(11, Math.max(4, height * rand(0.22, 0.3)));
    heaps.push({ c, hw, amp });
  }

  // Wide cards (> ~500px) may have 1 or 2 short bare gaps.
  const gaps: Array<{ c: number; hw: number }> = [];
  if (isCard && w > 500) {
    const gapCount = Math.random() < 0.55 ? 1 : 2;
    for (let g = 0; g < gapCount; g++) {
      gaps.push({
        c: x0 + rand(0.16, 0.84) * spanW,
        hw: rand(10, 22),
      });
    }
  }

  const taperW = Math.min(spanW * 0.25, isCard ? 22 : 14);
  const targets: number[] = new Array(cols);

  for (let i = 0; i < cols; i++) {
    const x = xs[i];
    const u = (x - x0) / spanW;

    const broad = 0.5 + 0.5 * Math.sin(u * Math.PI * 2 * freq1 + phase1);
    const medium = 0.5 + 0.5 * Math.sin(u * Math.PI * 2 * freq2 + phase2);
    const lump = 0.5 + 0.5 * Math.sin(u * Math.PI * 2 * freq3 + phase3);

    // Thin baseline between heaps.
    let h = isCard ? 2 + broad * 2.2 + lump * 0.9 : 1.5 + broad * 1.0 + lump * 0.55;

    for (let k = 0; k < heaps.length; k++) {
      const heap = heaps[k];
      const d = (x - heap.c) / heap.hw;
      if (d > -1 && d < 1) {
        const bell = Math.cos((d * Math.PI) / 2);
        const contrib = heap.amp * bell * bell * (0.78 + 0.22 * medium);
        if (contrib > h) h = contrib;
        else h += contrib * 0.22;
      }
    }

    // Small surface irregularity.
    h *= 0.86 + 0.24 * lump;

    // Bare gaps on wide cards.
    for (let g = 0; g < gaps.length; g++) {
      const gap = gaps[g];
      const d = Math.abs(x - gap.c) / gap.hw;
      if (d < 1) {
        const t = d * d * (3 - 2 * d);
        h *= t;
      }
    }

    // Taper cleanly to zero before the rounded corners curve down.
    const edgeDist = Math.min(x - x0, x1 - x);
    if (edgeDist < taperW) {
      const t = Math.max(0, edgeDist / taperW);
      h *= t * t * (3 - 2 * t);
    }

    targets[i] = h < 0.25 ? 0 : Math.min(isCard ? 22.5 : 11.5, h);
  }

  // A few irregular soft lobes drooping 2-5px over the front edge at random places.
  const lobes: number[] = new Array(cols).fill(0);
  const lobeCount = isCard ? Math.max(2, Math.min(6, Math.round(spanW / 120))) : Math.random() < 0.5 ? 1 : 2;
  for (let l = 0; l < lobeCount; l++) {
    const c = x0 + rand(0.14, 0.86) * spanW;
    const hw = rand(7, 15);
    const depth = rand(2, 5);
    for (let i = 0; i < cols; i++) {
      if (targets[i] < 1.8) continue;
      const d = (xs[i] - c) / hw;
      if (d > -1 && d < 1) {
        const bell = Math.cos((d * Math.PI) / 2);
        lobes[i] = Math.max(lobes[i], depth * bell * bell);
      }
    }
  }

  // Per-column regrowth rate (full regrowth in ~10-15s, uneven across columns).
  const rates: number[] = new Array(cols);
  for (let i = 0; i < cols; i++) {
    rates[i] = targets[i] > 0 ? targets[i] / rand(10, 15) : 0;
  }

  return {
    w,
    xs,
    targets,
    heights: targets.slice(),
    lobes,
    rates,
  };
}

/** Build the SVG path `d` for all contiguous non-zero snow segments. */
function buildSnowPath(xs: number[], heights: number[], lobes: number[]): string {
  const n = xs.length;
  let d = "";
  let i = 0;

  while (i < n) {
    while (i < n && heights[i] <= 0.1) i++;
    if (i >= n) break;

    const start = i;
    while (i < n && heights[i] > 0.1) i++;
    const end = i - 1;

    const topPts: number[][] = [];
    if (start > 0) topPts.push([xs[start - 1], EDGE]);
    for (let k = start; k <= end; k++) {
      topPts.push([xs[k], EDGE - heights[k]]);
    }
    if (end < n - 1) topPts.push([xs[end + 1], EDGE]);

    const bottomPts: number[][] = [];
    if (end < n - 1) bottomPts.push([xs[end + 1], EDGE]);
    for (let k = end; k >= start; k--) {
      const droop = lobes[k] * Math.min(1, heights[k] / 2.5);
      bottomPts.push([xs[k], EDGE + droop]);
    }
    if (start > 0) bottomPts.push([xs[start - 1], EDGE]);

    d += curveSegments(topPts, true) + curveSegments(bottomPts, false) + "Z";
  }

  return d;
}

/** One start for the whole page; the returned function takes all of it away again. */
export function startSnowCaps(): () => void {
  const timers = new Set<number>();
  const mounds = new Map<HTMLElement, MoundState>();
  const owners = new WeakMap<Element, HTMLElement>();
  const outside = new Map<HTMLElement, HTMLElement>();
  const activeRegrowth = new Set<MoundState>();

  let nextGradId = 0;
  let regrowTimer: number | null = null;
  let resizeTimer: number | null = null;
  let lastTick = 0;

  let flakeTokens = MAX_FLAKE_TOKENS;
  let lastFlakeRefill = performance.now();

  const page = document.body;

  const later = (run: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      timers.delete(id);
      run();
    }, ms);
    timers.add(id);
  };

  const redrawMound = (m: MoundState) => {
    const d = buildSnowPath(m.xs, m.heights, m.lobes);
    m.capPath.setAttribute("d", d);
    m.shadowPath.setAttribute("d", d);
  };

  const stopRegrowTimerIfIdle = () => {
    if (activeRegrowth.size === 0 && regrowTimer !== null) {
      window.clearInterval(regrowTimer);
      regrowTimer = null;
    }
  };

  const startRegrowTimer = () => {
    if (regrowTimer !== null || activeRegrowth.size === 0) return;
    lastTick = performance.now();
    regrowTimer = window.setInterval(() => {
      const now = performance.now();
      const dt = Math.min(0.2, Math.max(0.01, (now - lastTick) / 1000));
      lastTick = now;

      for (const m of Array.from(activeRegrowth)) {
        if (!m.el.isConnected || m.sheltered) {
          activeRegrowth.delete(m);
          continue;
        }
        if (now < m.holdUntil) continue;

        let changed = false;
        let stillGrowing = false;
        const { heights, targets, rates } = m;

        for (let i = 0; i < heights.length; i++) {
          if (heights[i] < targets[i]) {
            const next = heights[i] + rates[i] * dt;
            if (next >= targets[i] - 0.02) {
              heights[i] = targets[i];
            } else {
              heights[i] = next;
              stillGrowing = true;
            }
            changed = true;
          }
        }

        if (changed) redrawMound(m);
        if (!stillGrowing) activeRegrowth.delete(m);
      }

      stopRegrowTimerIfIdle();
    }, REGROW_TICK_MS);
  };

  const placeOutside = (_el: HTMLElement, span: HTMLElement, left: number, top: number, width: number) => {
    span.style.left = `${left}px`;
    span.style.top = `${top - EDGE}px`;
    span.style.width = `${width}px`;
  };

  /** Determine which card targets are sheltered by another card above them in the same section. */
  const updateShelter = () => {
    const cards: Array<{ m: MoundState; section: Element; rect: DOMRect }> = [];

    // Read phase: gather all rects before any DOM writes.
    mounds.forEach((m) => {
      if (!m.isCard || !m.el.isConnected) return;
      const section = m.el.closest("section");
      if (!section) return;
      cards.push({ m, section, rect: m.el.getBoundingClientRect() });
    });

    const shelteredSet = new Set<MoundState>();
    for (let i = 0; i < cards.length; i++) {
      const a = cards[i];
      for (let j = 0; j < cards.length; j++) {
        if (i === j) continue;
        const b = cards[j];
        if (a.section !== b.section) continue;
        if (b.rect.bottom <= a.rect.top + 4) {
          const overlap = Math.min(a.rect.right, b.rect.right) - Math.max(a.rect.left, b.rect.left);
          if (overlap > 20) {
            shelteredSet.add(a.m);
            break;
          }
        }
      }
    }

    // Write phase: update visibility only where shelter state changed.
    mounds.forEach((m) => {
      if (!m.isCard) return;
      const shouldShelter = shelteredSet.has(m);
      if (shouldShelter === m.sheltered) return;
      m.sheltered = shouldShelter;
      if (shouldShelter) {
        m.span.classList.add(HIDDEN);
        activeRegrowth.delete(m);
      } else {
        m.span.classList.remove(HIDDEN);
        const needsRegrow = m.heights.some((h, idx) => h < m.targets[idx] - 0.02);
        if (needsRegrow) {
          activeRegrowth.add(m);
          startRegrowTimer();
        }
      }
    });

    stopRegrowTimerIfIdle();
  };

  const handleResizeEntries = (entries: ResizeObserverEntry[]) => {
    // Read phase.
    const updates: Array<{
      m: MoundState;
      w: number;
      h: number;
      corner: number;
      oLeft: number;
      oTop: number;
      oWidth: number;
    }> = [];

    for (const entry of entries) {
      const el = entry.target as HTMLElement;
      const m = mounds.get(el);
      if (!m || !el.isConnected) continue;
      const w = m.clipped ? el.offsetWidth : el.clientWidth;
      const widthChanged = Math.abs(w - m.width) > 2;
      const h = widthChanged ? el.clientHeight : 0;
      const corner = widthChanged ? parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0 : 0;
      const oLeft = m.clipped ? el.offsetLeft : 0;
      const oTop = m.clipped ? el.offsetTop : 0;
      const oWidth = m.clipped ? el.offsetWidth : 0;
      updates.push({ m, w, h, corner, oLeft, oTop, oWidth });
    }

    // Write phase.
    for (const u of updates) {
      if (u.m.clipped) {
        placeOutside(u.m.el, u.m.span, u.oLeft, u.oTop, u.oWidth);
      }
      if (Math.abs(u.w - u.m.width) > 2) {
        const field = buildField(u.w, u.h, u.corner, u.m.isCard);
        u.m.width = field.w;
        u.m.xs = field.xs;
        u.m.targets = field.targets;
        u.m.heights = field.heights;
        u.m.lobes = field.lobes;
        u.m.rates = field.rates;
        u.m.svg.setAttribute("width", String(Math.round(field.w)));
        u.m.svg.setAttribute("height", String(BOX_HEIGHT));
        u.m.svg.setAttribute("viewBox", `0 0 ${dec(field.w)} ${BOX_HEIGHT}`);
        redrawMound(u.m);
      }
    }
  };

  const sizeWatch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(handleResizeEntries);

  const decorate = (el: HTMLElement, width: number, height: number, corner: number, clipped: boolean) => {
    if (el.hasAttribute(MARK)) return;
    const host = clipped ? el.parentElement : el;
    if (!host) return;
    el.setAttribute(MARK, "");

    const isCard = !el.matches(PILLS);
    const field = buildField(width, height, corner, isCard);

    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("width", String(Math.round(field.w)));
    svg.setAttribute("height", String(BOX_HEIGHT));
    svg.setAttribute("viewBox", `0 0 ${dec(field.w)} ${BOX_HEIGHT}`);
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");

    const gradId = `snow-grad-${++nextGradId}`;
    const defs = document.createElementNS(SVG_NS, "defs");
    const grad = document.createElementNS(SVG_NS, "linearGradient");
    grad.setAttribute("id", gradId);
    grad.setAttribute("x1", "0");
    grad.setAttribute("y1", "0");
    grad.setAttribute("x2", "0");
    grad.setAttribute("y2", "1");

    const s1 = document.createElementNS(SVG_NS, "stop");
    s1.setAttribute("offset", "0%");
    s1.setAttribute("stop-color", "#ffffff");
    const s2 = document.createElementNS(SVG_NS, "stop");
    s2.setAttribute("offset", "58%");
    s2.setAttribute("stop-color", "#f1f6fc");
    const s3 = document.createElementNS(SVG_NS, "stop");
    s3.setAttribute("offset", "100%");
    s3.setAttribute("stop-color", "#bfd0e4");
    grad.append(s1, s2, s3);
    defs.appendChild(grad);

    const shadowPath = document.createElementNS(SVG_NS, "path");
    shadowPath.setAttribute("fill", "#060d18");
    shadowPath.setAttribute("opacity", "0.38");
    shadowPath.setAttribute("transform", "translate(0, 1.5)");

    const capPath = document.createElementNS(SVG_NS, "path");
    capPath.setAttribute("fill", `url(#${gradId})`);

    svg.append(defs, shadowPath, capPath);

    const span = document.createElement("span");
    span.className = CAP;
    span.setAttribute("aria-hidden", "true");
    span.appendChild(svg);

    const state: MoundState = {
      el,
      span,
      svg,
      shadowPath,
      capPath,
      width: field.w,
      clipped,
      isCard,
      xs: field.xs,
      targets: field.targets,
      heights: field.heights,
      lobes: field.lobes,
      rates: field.rates,
      holdUntil: 0,
      sheltered: false,
    };

    redrawMound(state);
    mounds.set(el, state);
    owners.set(span, el);

    if (clipped) {
      span.classList.add(OUTSIDE);
      if (getComputedStyle(host).position === "static") host.setAttribute(HOST, "");
      host.appendChild(span);
      placeOutside(el, span, el.offsetLeft, el.offsetTop, el.offsetWidth);
      outside.set(el, span);
    } else {
      el.appendChild(span);
    }

    sizeWatch?.observe(el);
  };

  const paint = (elements: HTMLElement[]) => {
    if (elements.length === 0) return;
    // Measure them all first, then draw.
    const boxes = elements.map((el) => {
      const style = getComputedStyle(el);
      const clipped = style.overflowX !== "visible" || style.overflowY !== "visible";
      return {
        w: clipped ? el.offsetWidth : el.clientWidth,
        h: el.clientHeight,
        corner: parseFloat(style.borderTopLeftRadius) || 0,
        clipped,
      };
    });
    elements.forEach((el, i) => decorate(el, boxes[i].w, boxes[i].h, boxes[i].corner, boxes[i].clipped));
  };

  const scan = (root: ParentNode) => {
    const found: HTMLElement[] = [];
    if (root instanceof Element && root.matches(FRESH)) {
      found.push(root as HTMLElement);
    }
    root.querySelectorAll(FRESH).forEach((el) => found.push(el as HTMLElement));
    paint(found);
    updateShelter();
  };

  const spawnFlakes = (m: MoundState, x: number, localHeight: number) => {
    const now = performance.now();
    flakeTokens = Math.min(MAX_FLAKE_TOKENS, flakeTokens + (now - lastFlakeRefill) * FLAKE_RATE_PER_MS);
    lastFlakeRefill = now;

    const wanted = Math.min(3, Math.floor(flakeTokens));
    if (wanted < 1) return;
    const count = Math.min(wanted, 1 + Math.floor(Math.random() * 3));
    flakeTokens -= count;

    for (let i = 0; i < count; i++) {
      const flake = document.createElement("i");
      flake.className = FLAKE;
      flake.style.left = `${dec(x + rand(-7, 7))}px`;
      flake.style.top = `${dec(EDGE - rand(0, Math.max(2, localHeight)))}px`;
      flake.style.setProperty("--dx", `${dec(rand(-18, 18))}px`);
      flake.style.setProperty("--dy", `${dec(rand(18, 38))}px`);
      flake.style.setProperty("--rot", `${dec(rand(-120, 120))}deg`);
      flake.style.setProperty("--size", `${dec(rand(2, 3.6))}px`);
      flake.addEventListener("animationend", () => flake.remove(), { once: true });
      m.span.appendChild(flake);
    }
  };

  const onPointerMove = (event: PointerEvent) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const el = target.closest<HTMLElement>(`[${MARK}]`);
    if (!el) return;
    const m = mounds.get(el);
    if (!m || m.sheltered) return;

    const rect = el.getBoundingClientRect();
    const relY = event.clientY - rect.top;
    if (relY < BRUSH_BAND_TOP || relY > BRUSH_BAND_BOTTOM) return;

    const relX = event.clientX - rect.left;
    let removed = 0;
    let peakLocal = 0;

    for (let i = 0; i < m.xs.length; i++) {
      const dx = m.xs[i] - relX;
      if (dx <= -BRUSH_RADIUS || dx >= BRUSH_RADIUS || m.heights[i] <= 0) continue;
      const u = dx / BRUSH_RADIUS;
      const falloff = Math.cos((u * Math.PI) / 2);
      const dent = falloff * falloff;
      const drop = Math.max(2.2, m.heights[i] * 0.55) * dent;
      const next = Math.max(0, m.heights[i] - drop);
      removed += m.heights[i] - next;
      if (m.heights[i] > peakLocal) peakLocal = m.heights[i];
      m.heights[i] = next < 0.15 ? 0 : next;
    }

    if (removed > 0.35) {
      redrawMound(m);
      spawnFlakes(m, relX, peakLocal);
      m.holdUntil = performance.now() + 900;
      activeRegrowth.add(m);
      startRegrowTimer();
    }
  };

  const spawnAvalanche = (m: MoundState) => {
    const snowyCols: number[] = [];
    let snowArea = 0;
    for (let i = 0; i < m.heights.length; i++) {
      if (m.heights[i] > 0.3) {
        snowyCols.push(i);
        snowArea += m.heights[i] * COL_STEP;
      }
    }
    if (snowyCols.length === 0 || snowArea < 4) return;

    const pieces = Math.min(32, Math.max(3, Math.round(snowArea / 45)));
    for (let i = 0; i < pieces; i++) {
      const colIdx = snowyCols[Math.floor(Math.random() * snowyCols.length)];
      const h = m.heights[colIdx];
      const piece = document.createElement("i");
      piece.className = CHUNK;
      piece.style.left = `${dec(m.xs[colIdx] + rand(-4, 4))}px`;
      piece.style.top = `${dec(EDGE - rand(0, Math.max(2, h * 0.7)))}px`;
      piece.style.setProperty("--dx", `${dec(rand(-28, 28))}px`);
      piece.style.setProperty("--dy", `${dec(rand(24, 54))}px`);
      piece.style.setProperty("--rot", `${dec(rand(-160, 160))}deg`);
      piece.style.setProperty("--delay", `${dec(rand(0, 80))}ms`);
      piece.style.setProperty("--size", `${dec(rand(2.5, 5))}px`);
      piece.addEventListener("animationend", () => piece.remove(), { once: true });
      m.span.appendChild(piece);
    }
  };

  const knock = (el: HTMLElement) => {
    const m = mounds.get(el);
    if (!m || m.sheltered) return;

    el.classList.add(HIT);
    later(() => el.classList.remove(HIT), 260);

    spawnAvalanche(m);
    for (let i = 0; i < m.heights.length; i++) {
      m.heights[i] = 0;
    }
    redrawMound(m);
    m.holdUntil = performance.now() + AVALANCHE_HOLD_MS;
    activeRegrowth.add(m);
    startRegrowTimer();
  };

  const press = (event: Event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const el = target.closest<HTMLElement>(`[${MARK}]`);
    if (el) knock(el);
  };

  const onWindowResize = () => {
    if (resizeTimer !== null) window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => {
      resizeTimer = null;
      // Read phase for outside placements, then write phase.
      const placements: Array<{ el: HTMLElement; span: HTMLElement; left: number; top: number; width: number }> = [];
      outside.forEach((span, el) => {
        if (el.isConnected) {
          placements.push({ el, span, left: el.offsetLeft, top: el.offsetTop, width: el.offsetWidth });
        }
      });
      for (const p of placements) {
        placeOutside(p.el, p.span, p.left, p.top, p.width);
      }
      updateShelter();
    }, RESIZE_DEBOUNCE_MS);
  };

  // New elements show up as the page goes; one observer picks them up.
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      record.addedNodes.forEach((node) => {
        if (node.nodeType === 1) scan(node as Element);
      });
      // If the app re-rendered an element and took our snow with it, put it back.
      record.removedNodes.forEach((node) => {
        if (node.nodeType !== 1) return;
        const el = node as Element;
        if (!el.classList.contains(CAP)) return;
        const owner = owners.get(el);
        if (owner && owner.isConnected) {
          const old = mounds.get(owner);
          if (old) activeRegrowth.delete(old);
          mounds.delete(owner);
          outside.delete(owner);
          owner.removeAttribute(MARK);
          scan(owner);
        }
      });
    }
  });

  if (page) {
    scan(page);
    observer.observe(page, { childList: true, subtree: true });
  }
  document.addEventListener("pointerdown", press, true);
  document.addEventListener("pointermove", onPointerMove, { passive: true });
  window.addEventListener("resize", onWindowResize);

  return () => {
    observer.disconnect();
    sizeWatch?.disconnect();
    if (regrowTimer !== null) {
      window.clearInterval(regrowTimer);
      regrowTimer = null;
    }
    if (resizeTimer !== null) {
      window.clearTimeout(resizeTimer);
      resizeTimer = null;
    }
    activeRegrowth.clear();
    mounds.clear();
    outside.clear();
    document.removeEventListener("pointerdown", press, true);
    document.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("resize", onWindowResize);
    document.querySelectorAll(`[${HOST}]`).forEach((el) => el.removeAttribute(HOST));
    timers.forEach((id) => window.clearTimeout(id));
    timers.clear();
    document.querySelectorAll(`.${CAP}`).forEach((span) => span.remove());
    document.querySelectorAll(`.${HIT}`).forEach((el) => el.classList.remove(HIT));
    document.querySelectorAll(`[${MARK}]`).forEach((el) => el.removeAttribute(MARK));
  };
}
