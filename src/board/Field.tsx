"use client";

import { useEffect, useRef } from "react";
import type { Hit } from "@/audio/engine";
import { LANES, type Dot } from "@/audio/types";
import { CURSOR_MS, type Cursor } from "@/lib/cursors";
import { playerColor } from "@/lib/room";

const CREAM = "244,236,219";
const TURN = Math.PI * 2;
/** How long a removed dot takes to disappear. */
const FADE_MS = 1500;
/** How long a dot about to go takes to dim, and how faint it gets before it goes. */
const LEAVE_MS = 12000;
const LEAVE_FLOOR = 0.25;
/** Most dots one stroke can lay. */
const TRAIL_MAX = 16;
/** On a touch screen a line starts only after the finger rests this long, so a sloppy tap or a slide to aim stays one dot. */
const HOLD_MS = 350;
/** Moving further than this before the hold is up makes it an aim instead. */
const HOLD_SLOP = 10;
/** Colour by height, blended so the zones melt into each other. `up` is 0 at the bottom. */
const STOPS: [number, number[]][] = [[0, [92, 141, 255]], [0.14, [92, 141, 255]], [0.33, [53, 199, 159]], [0.61, [255, 127, 80]], [0.9, [255, 216, 100]], [1.01, [255, 226, 140]]];
const colorAt = (up: number) => {
  const i = Math.max(1, STOPS.findIndex(([at]) => up <= at));
  const [[a, from], [b, to]] = [STOPS[i - 1], STOPS[i]];
  const t = (up - a) / (b - a);
  return from.map((v, k) => Math.round(v + (to[k] - v) * t)).join(",");
};
const hash = (s: string) => {
  let h = 7;
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0;
  return ((h >>> 0) % 1000) / 1000;
};

/** How long a new dot shows its owner's number. */
const TAG_MS = 2200;

export interface FieldProps {
  dots: Dot[];
  /** This person's own dots, drawn with a ring. */
  mine?: Dot[];
  /** Active genre id for subtle visual atmosphere tint. */
  vibe?: string;
  /** 0-1 position of the beam, left to right, or null when stopped. Called every frame. */
  beam?: () => number | null;
  /** Notes that just sounded. Without it, dots bloom as the beam passes. */
  hits?: () => Hit[];
  /** 0-1 loudness, makes the colours breathe. */
  energy?: () => number;
  /** Dots the room is about to let go of (the tide back to 25). They dim slowly before they go. */
  leaving?: Set<string>;
  /** Everyone else's pointers right now. Called every frame. */
  cursors?: () => Cursor[];
  /** This person's pointer moved. */
  onCursor?: (x: number, y: number) => void;
  onTap?: (x: number, y: number) => void;
  onTapDot?: (dot: Dot) => void;
  /** Dragging across empty space lays a trail of dots, one per call, so a stroke becomes a melody. */
  onDraw?: (x: number, y: number) => void;
  /** Dragging a dot. `done` is true when the finger lifts. */
  onMove?: (dot: Dot, x: number, y: number, done: boolean) => void;
  label: string;
  className?: string;
}

/**
 * The open field. Dots stay exactly where people put them: left to right is time, bottom to top
 * is pitch. It fills its box at any size, and dots are sized from the shorter side so they stay
 * round and in proportion.
 */
const VIBE_BEAM: Record<string, string> = {
  house: "120,235,255",
  cumbia: "255,178,76",
  synthwave: "242,120,255",
  lofi: "255,210,130",
  ambient: "110,240,195",
};

export function Field(props: FieldProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const hover = useRef<{ x: number; y: number } | null>(null);
  const latest = useRef(props);
  useEffect(() => { latest.current = props; });

  useEffect(() => {
    const el = canvas.current!;
    const g = el.getContext("2d")!;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const lit = new Map<string, number>();
    const born = new Map<string, number>();
    let threads: { points: { x: number; y: number }[]; at: number }[] = [];
    let lastHit: { dot: Dot; at: number }[] = [];
    let lastPhase: number | null = null;
    const glide = new Map<number, { x: number; y: number }>();
    let before = 0;
    let frame = 0;
    let first = true;
    // Dots that were just removed, fading out where they were.
    let shown = { dots: [] as Dot[], mine: undefined as Dot[] | undefined };
    let fading: { dot: Dot; at: number }[] = [];
    /** When each dot about to go was first marked, so its dimming is smooth across readings. */
    const going = new Map<string, number>();

    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      const p = latest.current;
      const dpr = Math.min(devicePixelRatio || 1, 2);
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (!w || !h) return;
      if (el.width !== Math.round(w * dpr) || el.height !== Math.round(h * dpr)) {
        el.width = Math.round(w * dpr);
        el.height = Math.round(h * dpr);
      }
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);
      const side = Math.min(w, h);

      // Drift: slow, small, different for each dot.
      const place = (d: Dot) => {
        const k = hash(d.id) * TURN;
        const sway = still ? 0 : side * 0.0025;
        return {
          x: d.x * w + Math.sin(now / 1700 + k) * sway,
          y: d.y * h + Math.cos(now / 2100 + k * 2) * sway,
        };
      };

      // Colour haze: blue lows to gold highs.
      const energy = p.energy?.() ?? 0.3;
      const haze = g.createLinearGradient(0, h, 0, 0);
      for (const at of [0, 0.14, 0.33, 0.61, 0.9, 1]) haze.addColorStop(at, `rgba(${colorAt(at)},${0.1 + energy * 0.07})`);
      g.fillStyle = haze;
      g.fillRect(0, 0, w, h);

      // Where you are: 16-step beat grid + clearly defined register band dividers and subtitles.
      for (let s = 1; s < 16; s++) {
        const isBeat = s % 4 === 0;
        g.fillStyle = `rgba(${CREAM},${isBeat ? 0.09 : 0.03})`;
        g.fillRect((s / 16) * w - 0.5, 0, 1, h);
      }
      const SUBTITLES: Record<string, string> = {
        bass: "60–180 Hz · Low End",
        pad: "200–600 Hz · Harmony",
        lead: "500–2 kHz · Voice & Lead",
        sparkle: "2–6 kHz · Bells & Highs",
      };
      const type = Math.max(12, Math.min(17, side * 0.023));
      const subType = Math.max(9.5, Math.min(11.5, side * 0.015));
      g.textBaseline = "middle";
      let floor = h;
      for (let idx = 0; idx < LANES.length; idx++) {
        const lane = LANES[idx];
        const bandH = lane.height * h;
        const topEdge = floor - bandH;
        const middle = floor - bandH / 2;
        const laneColor = colorAt(1 - middle / h);
        // Subtle crisp horizontal divider between register bands
        if (idx < LANES.length - 1) {
          g.fillStyle = `rgba(${CREAM},0.11)`;
          g.fillRect(0, topEdge, w, 1);
        }
        g.font = `700 ${type}px ${getComputedStyle(el).fontFamily}`;
        g.fillStyle = `rgba(${laneColor},0.85)`;
        g.fillText(lane.label, 12, topEdge + 18);
        g.font = `500 ${subType}px ${getComputedStyle(el).fontFamily}`;
        g.fillStyle = `rgba(${CREAM},0.38)`;
        g.fillText(SUBTITLES[lane.id] ?? "", 12, topEdge + 18 + type * 0.95);
        floor = topEdge;
      }

      // The beam: a soft trail of light moving right, tinted subtly to the active genre.
      const phase = p.beam?.() ?? null;
      const beamRgb = VIBE_BEAM[p.vibe ?? ""] ?? CREAM;
      if (phase !== null) {
        const trail = w * 0.16;
        for (const head of [phase * w, phase * w + w]) {
          const light = g.createLinearGradient(head - trail, 0, head, 0);
          light.addColorStop(0, `rgba(${beamRgb},0)`);
          light.addColorStop(1, `rgba(${beamRgb},0.2)`);
          g.fillStyle = light;
          g.fillRect(head - trail, 0, trail, h);
        }
      }

      const everyone = [...p.dots, ...(p.mine ?? [])];
      if (p.hits) {
        for (const hit of p.hits()) {
          for (const d of hit.dots) lit.set(d.id, now);
          if (hit.lane === "bass") continue;
          const dot = hit.dots[0];
          lastHit = lastHit.filter((x) => now - x.at < 260);
          const near = lastHit.at(-1);
          // A thread between notes that follow each other: the harmony made visible.
          if (near && threads.length < 14 && near.dot.id !== dot.id && dot.x > near.dot.x) threads.push({ points: [near.dot, dot], at: now });
          lastHit.push({ dot, at: now });
        }
      } else if (phase !== null && lastPhase !== null) {
        const span = (phase - lastPhase + 1) % 1;
        if (span < 0.2) for (const d of everyone) {
          if ((d.x - lastPhase + 1) % 1 < span) lit.set(d.id, now);
        }
      }
      lastPhase = phase;

      threads = threads.filter((t) => now - t.at < 700);
      g.lineWidth = Math.max(1, side * 0.002);
      for (const t of threads) {
        const [a, b] = t.points.map((q) => ({ x: q.x * w, y: q.y * h }));
        g.strokeStyle = `rgba(${CREAM},${0.4 * (1 - (now - t.at) / 700)})`;
        g.beginPath();
        g.moveTo(a.x, a.y);
        g.bezierCurveTo((a.x + b.x) / 2, a.y, (a.x + b.x) / 2, b.y, b.x, b.y);
        g.stroke();
      }

      // Smaller dots in a fuller field, so a big crowd stays readable.
      const base = Math.min(9, Math.max(4, side * 0.0095)) * (1 - 0.3 * Math.min(1, p.dots.length / 700));
      const paint = (d: Dot, own: boolean) => {
        const since = going.get(d.id);
        g.globalAlpha = since === undefined ? 1 : Math.max(LEAVE_FLOOR, 1 - (now - since) / LEAVE_MS);
        if (!born.has(d.id)) born.set(d.id, first || !d.userId ? -1e9 : now);
        const age = Math.min(1, (now - born.get(d.id)!) / 350);
        const heat = Math.max(0, 1 - (now - (lit.get(d.id) ?? -1e9)) / 420);
        const { x, y } = place(d);
        const color = colorAt(1 - d.y);
        const size = base * (0.8 + hash(d.id + "s") * 0.5) * (own ? 1.3 : 1) * (d.clipId ? 1.5 : 1) * (1 + heat * 0.6) * (1.8 - 0.8 * age);
        if (heat > 0) {
          const bloom = g.createRadialGradient(x, y, 0, x, y, size * 3.4);
          bloom.addColorStop(0, `rgba(${color},${0.55 * heat})`);
          bloom.addColorStop(1, `rgba(${color},0)`);
          g.fillStyle = bloom;
          g.fillRect(x - size * 3.4, y - size * 3.4, size * 6.8, size * 6.8);
        }
        g.fillStyle = `rgba(${color},${(own ? 0.95 : 0.5 + 0.5 * heat) * age})`;
        g.beginPath();
        g.arc(x, y, size, 0, TURN);
        g.fill();
        if (d.clipId) {
          // Voice notes have an open centre + concentric audio-reactive waveform halo when sounding.
          g.fillStyle = "#0e1513";
          g.beginPath();
          g.arc(x, y, size * 0.45, 0, TURN);
          g.fill();
          if (heat > 0 && !still) {
            g.strokeStyle = `rgba(${color},${0.7 * heat})`;
            g.lineWidth = 1.8;
            g.beginPath();
            g.arc(x, y, size * (1.4 + (1 - heat) * 2.2), 0, TURN);
            g.stroke();
          }
        }
        if (own) {
          g.strokeStyle = `rgb(${CREAM})`;
          g.lineWidth = 2;
          g.beginPath();
          g.arc(x, y, size + 3, 0, TURN);
          g.stroke();
          // Your own note sounding: a ring ripples out, so you hear which part of the music is yours.
          if (heat > 0 && !still) {
            g.strokeStyle = `rgba(${CREAM},${0.8 * heat})`;
            g.lineWidth = 2.5;
            g.beginPath();
            g.arc(x, y, size + 3 + (1 - heat) * size * 2.6, 0, TURN);
            g.stroke();
          }
        }
      };
      if (shown.dots !== p.dots || shown.mine !== p.mine) {
        const here = new Set(everyone.map((d) => d.id));
        // Ids without an owner come from positions, so a moved dot would look like a removed one.
        for (const d of [...shown.dots, ...(shown.mine ?? [])]) if (d.userId && !here.has(d.id)) fading.push({ dot: d, at: now });
        shown = { dots: p.dots, mine: p.mine };
      }
      fading = fading.filter((f) => now - f.at < FADE_MS);
      for (const { dot, at } of fading) {
        const left = 1 - (now - at) / FADE_MS;
        const { x, y } = place(dot);
        g.fillStyle = `rgba(${colorAt(1 - dot.y)},${0.5 * left})`;
        g.beginPath();
        g.arc(x, y, base * (0.5 + 0.5 * left), 0, TURN);
        g.fill();
      }
      for (const id of p.leaving ?? []) if (!going.has(id)) going.set(id, now);
      for (const id of going.keys()) if (!p.leaving?.has(id)) going.delete(id);
      for (const d of p.dots) paint(d, false);
      for (const d of p.mine ?? []) paint(d, true);
      g.globalAlpha = 1;
      // A new dot from someone else says who placed it, for a moment.
      const tagSize = Math.max(1, Math.min(1.4, side / 560));
      g.font = `700 ${10 * tagSize}px ${getComputedStyle(el).fontFamily}`;
      for (const d of p.dots) {
        const since = now - (born.get(d.id) ?? -1e9);
        if (!d.owner || since > TAG_MS) continue;
        const { x, y } = place(d);
        g.globalAlpha = Math.min(1, (TAG_MS - since) / 500);
        const text = String(d.owner);
        const wide = g.measureText(text).width + 8 * tagSize;
        g.fillStyle = playerColor(d.owner);
        g.beginPath();
        g.roundRect(x + base + 2, y - base - 14 * tagSize, wide, 14 * tagSize, 7 * tagSize);
        g.fill();
        g.fillStyle = "#0e1513";
        g.fillText(text, x + base + 2 + 4 * tagSize, y - base - 3.5 * tagSize);
      }
      g.globalAlpha = 1;

      // Other people's pointers. Positions arrive a few times a second and glide in between.
      const ease = 1 - Math.exp(-(now - before) / 110);
      before = now;
      const seen = new Set<number>();
      const clock = Date.now();
      for (const c of p.cursors?.() ?? []) {
        const age = clock - c.at;
        if (age > CURSOR_MS) continue;
        seen.add(c.n);
        const pos = glide.get(c.n) ?? { x: c.x, y: c.y };
        pos.x += (c.x - pos.x) * (still ? 1 : ease);
        pos.y += (c.y - pos.y) * (still ? 1 : ease);
        glide.set(c.n, pos);
        const [x, y] = [pos.x * w, pos.y * h];
        const s = Math.max(1, Math.min(1.5, side / 560));
        g.globalAlpha = Math.min(1, (CURSOR_MS - age) / 1200);
        g.fillStyle = playerColor(Math.abs(c.n));
        g.strokeStyle = "#0e1513";
        g.lineWidth = 1.5;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x + 4.5 * s, y + 15 * s);
        g.lineTo(x + 7.5 * s, y + 8.5 * s);
        g.lineTo(x + 14 * s, y + 7 * s);
        g.closePath();
        g.fill();
        g.stroke();
        if (c.n > 0) {
          g.font = `700 ${11 * s}px ${getComputedStyle(el).fontFamily}`;
          const text = String(c.n);
          const wide = g.measureText(text).width + 10 * s;
          g.beginPath();
          g.roundRect(x + 11 * s, y + 13 * s, wide, 17 * s, 8.5 * s);
          g.fill();
          g.fillStyle = "#0e1513";
          g.fillText(text, x + 16 * s, y + 22 * s);
        }
      }
      for (const n of glide.keys()) if (!seen.has(n)) glide.delete(n);
      // Local hover ghost preview: shows exact beat step & register zone before tapping.
      if (hover.current) {
        const hx = hover.current.x * w;
        const hy = hover.current.y * h;
        const hCol = colorAt(1 - hover.current.y);
        const stepNum = Math.min(16, Math.floor(hover.current.x * 16) + 1);
        let rem = 1 - hover.current.y;
        let zoneLabel = LANES[LANES.length - 1].label;
        for (const ln of LANES) {
          if (rem < ln.height) { zoneLabel = ln.label; break; }
          rem -= ln.height;
        }
        g.globalAlpha = 0.72;
        g.strokeStyle = `rgba(${hCol},0.85)`;
        g.lineWidth = 1.5;
        g.beginPath();
        g.arc(hx, hy, base * 1.35, 0, TURN);
        g.stroke();
        const tag = `${zoneLabel} · ${stepNum}/16`;
        g.font = `600 11px ${getComputedStyle(el).fontFamily}`;
        const tw = g.measureText(tag).width + 12;
        const tx = Math.min(w - tw - 8, hx + 12);
        const ty = Math.max(24, hy - 14);
        g.fillStyle = "rgba(14,21,19,0.82)";
        g.beginPath();
        g.roundRect(tx, ty - 10, tw, 20, 10);
        g.fill();
        g.fillStyle = `rgb(${hCol})`;
        g.fillText(tag, tx + 6, ty);
      }
      g.globalAlpha = 1;
      if (everyone.length) first = false;
      if (born.size > 4000) born.clear();
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, []);

  const drag = useRef<{
    dot: Dot | null; x: number; y: number; moving: boolean;
    trail?: { x: number; y: number; n: number };
    /** Touch only: waiting for the finger to rest before a line may start. */
    hold?: ReturnType<typeof setTimeout>;
    touch: boolean;
  } | null>(null);
  // A pending hold must not fire after the finger is gone or the board is gone.
  useEffect(() => () => clearTimeout(drag.current?.hold), []);
  const at = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const clamp = (v: number) => Math.min(1, Math.max(0, v));
    return { x: clamp((e.clientX - box.left) / box.width), y: clamp((e.clientY - box.top) / box.height), box };
  };

  const down = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!e.isPrimary) return;
    const { x, y, box } = at(e);
    const gap = (d: Dot) => Math.hypot((d.x - x) * box.width, (d.y - y) * box.height);
    // The own dot under the finger: voice notes first, then the closest.
    const near = (props.mine ?? []).filter((d) => gap(d) < (d.clipId ? 26 : 16)).sort((a, b) => Number(!!b.clipId) - Number(!!a.clipId) || gap(a) - gap(b))[0];
    props.onCursor?.(x, y);
    // On empty space, aim first: the dot lands where the finger lifts.
    const touch = e.pointerType !== "mouse";
    const d: NonNullable<typeof drag.current> = { dot: near ?? null, x: e.clientX, y: e.clientY, moving: false, touch };
    if (touch && !near && props.onDraw) {
      // Resting the finger starts a line right there: the first dot appears, and phones that can buzz do.
      d.hold = setTimeout(() => {
        const el = canvas.current;
        if (drag.current !== d || !el) return;
        d.hold = undefined;
        const box = el.getBoundingClientRect();
        d.trail = { x: d.x, y: d.y, n: 1 };
        props.onDraw?.(Math.min(1, Math.max(0, (d.x - box.left) / box.width)), Math.min(1, Math.max(0, (d.y - box.top) / box.height)));
        navigator.vibrate?.(12);
      }, HOLD_MS);
    }
    drag.current = d;
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const slide = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!e.isPrimary) return;
    const pos = at(e);
    if (e.pointerType === "mouse") hover.current = { x: pos.x, y: pos.y };
    props.onCursor?.(pos.x, pos.y);
    const d = drag.current;
    if (d && !d.dot && props.onDraw) {
      if (d.touch && !d.trail) {
        // Moving before the hold is up: this is a slide to aim one dot, not a line.
        if (d.hold && Math.hypot(e.clientX - d.x, e.clientY - d.y) > HOLD_SLOP) { clearTimeout(d.hold); d.hold = undefined; }
        return;
      }
      return draw(e, d);
    }
    if (!d?.dot) return;
    d.moving ||= Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6;
    if (d.moving) props.onMove?.(d.dot, at(e).x, at(e).y, false);
  };
  // A trail starts where the finger went down, once it clearly moves. Then a dot every so often along
  // the way: far enough apart to be separate notes, close enough to read as one line.
  const draw = (e: React.PointerEvent<HTMLCanvasElement>, d: NonNullable<typeof drag.current>) => {
    const { box } = at(e);
    const spacing = Math.max(18, Math.min(box.width, box.height) * 0.055);
    if (!d.trail) {
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 10) return;
      const start = { x: (d.x - box.left) / box.width, y: (d.y - box.top) / box.height };
      d.trail = { x: d.x, y: d.y, n: 1 };
      props.onDraw?.(Math.min(1, Math.max(0, start.x)), Math.min(1, Math.max(0, start.y)));
    }
    const t = d.trail;
    // Fast strokes skip ahead in several steps, so the spacing stays even.
    while (t.n < TRAIL_MAX && Math.hypot(e.clientX - t.x, e.clientY - t.y) >= spacing) {
      const k = spacing / Math.hypot(e.clientX - t.x, e.clientY - t.y);
      t.x += (e.clientX - t.x) * k;
      t.y += (e.clientY - t.y) * k;
      t.n++;
      props.onDraw?.(Math.min(1, Math.max(0, (t.x - box.left) / box.width)), Math.min(1, Math.max(0, (t.y - box.top) / box.height)));
    }
  };

  const up = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    if (!d || !e.isPrimary) return;
    clearTimeout(d.hold);
    drag.current = null;
    if (!d.dot) {
      if (e.type === "pointerup" && !d.trail) props.onTap?.(at(e).x, at(e).y);
    } else if (d.moving) props.onMove?.(d.dot, at(e).x, at(e).y, true);
    else if (e.type === "pointerup") props.onTapDot?.(d.dot);
  };

  const live = !!props.onTap;
  return (
    <canvas ref={canvas} role="img" aria-label={props.label}
      onPointerDown={live ? down : undefined} onPointerMove={live ? slide : undefined}
      onPointerUp={live ? up : undefined} onPointerCancel={live ? up : undefined}
      onPointerLeave={() => { hover.current = null; }}
      className={`block select-none ${live ? "cursor-pointer touch-none" : ""} ${props.className ?? ""}`} />
  );
}
