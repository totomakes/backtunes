"use client";

import { useEffect, useRef } from "react";
import type { Hit } from "@/audio/engine";
import { phaseOf, reachOf } from "@/audio/field";
import type { Dot } from "@/audio/types";

const CREAM = "244,236,219";
const TURN = Math.PI * 2;
/** Colour by distance from the centre, blended so no boundary is ever visible. */
const STOPS: [number, number[]][] = [[0, [92, 141, 255]], [0.34, [53, 199, 159]], [0.68, [255, 127, 80]], [1.02, [255, 216, 100]], [1.5, [255, 236, 180]]];
const colorAt = (r: number) => {
  const i = Math.max(1, STOPS.findIndex(([at]) => r <= at));
  const [[a, from], [b, to]] = [STOPS[i - 1], STOPS[i]];
  const t = (r - a) / (b - a);
  return from.map((v, k) => Math.round(v + (to[k] - v) * t)).join(",");
};
const hash = (s: string) => {
  let h = 7;
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0;
  return ((h >>> 0) % 1000) / 1000;
};

export interface FieldProps {
  dots: Dot[];
  /** This person's own dots, drawn with a ring. */
  mine?: Dot[];
  /** 0-1 position of the beam, or null when stopped. Called every frame. */
  beam?: () => number | null;
  /** Notes that just sounded. Without it, dots bloom as the beam passes. */
  hits?: () => Hit[];
  /** 0-1 loudness, makes the centre breathe. */
  energy?: () => number;
  onTap?: (x: number, y: number) => void;
  onTapDot?: (dot: Dot) => void;
  label: string;
  className?: string;
}

/**
 * The open field. Dots stay exactly where people put them and drift a little, like things
 * floating in water. It always draws as a true square fitted inside its box, so positions
 * look the same on every phone and at every window size.
 */
export function Field(props: FieldProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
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
    let frame = 0;
    let first = true;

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
      const [ox, oy] = [(w - side) / 2, (h - side) / 2];
      const [cx, cy] = [w / 2, h / 2];

      // Drift: slow, small, different for each dot.
      const place = (d: Dot) => {
        const k = hash(d.id) * TURN;
        const sway = still ? 0 : side * 0.004;
        return {
          x: ox + d.x * side + Math.sin(now / 1700 + k) * sway,
          y: oy + d.y * side + Math.cos(now / 2100 + k * 2) * sway,
        };
      };

      // The beam: a soft trail of light, no hard line.
      const phase = p.beam?.() ?? null;
      if (phase !== null) {
        const light = g.createConicGradient(phase * TURN - Math.PI / 2, cx, cy);
        light.addColorStop(0, `rgba(${CREAM},0)`);
        light.addColorStop(0.72, `rgba(${CREAM},0)`);
        light.addColorStop(0.985, `rgba(${CREAM},0.15)`);
        light.addColorStop(1, `rgba(${CREAM},0)`);
        g.fillStyle = light;
        g.beginPath();
        g.arc(cx, cy, side * 0.7, 0, TURN);
        g.fill();
        // Fade it out towards the edge.
        const fade = g.createRadialGradient(cx, cy, side * 0.3, cx, cy, side * 0.68);
        fade.addColorStop(0, "#000");
        fade.addColorStop(1, "transparent");
        g.globalCompositeOperation = "destination-in";
        g.fillStyle = fade;
        g.fillRect(0, 0, w, h);
        g.globalCompositeOperation = "source-over";
      }

      // Colour haze, fading into the page so the field has no edge.
      const energy = p.energy?.() ?? 0.3;
      const haze = g.createRadialGradient(cx, cy, 0, cx, cy, side * 0.72);
      haze.addColorStop(0, `rgba(${colorAt(0)},${0.2 + energy * 0.16})`);
      haze.addColorStop(0.3, `rgba(${colorAt(0.4)},0.09)`);
      haze.addColorStop(0.62, `rgba(${colorAt(0.8)},0.05)`);
      haze.addColorStop(1, "rgba(255,216,100,0)");
      g.fillStyle = haze;
      g.fillRect(0, 0, w, h);

      const everyone = [...p.dots, ...(p.mine ?? [])];
      if (p.hits) {
        for (const hit of p.hits()) {
          for (const d of hit.dots) lit.set(d.id, now);
          if (hit.lane === "bass") continue;
          const dot = hit.dots[0];
          lastHit = lastHit.filter((x) => now - x.at < 260);
          const near = lastHit.at(-1);
          // A thread between notes that follow each other: the harmony made visible.
          if (near && threads.length < 14 && near.dot.id !== dot.id) threads.push({ points: [near.dot, dot], at: now });
          lastHit.push({ dot, at: now });
        }
      } else if (phase !== null && lastPhase !== null) {
        const span = (phase - lastPhase + 1) % 1;
        if (span < 0.2) for (const d of everyone) {
          if ((phaseOf(d.x, d.y) - lastPhase + 1) % 1 < span) lit.set(d.id, now);
        }
      }
      lastPhase = phase;

      threads = threads.filter((t) => now - t.at < 700);
      g.lineWidth = Math.max(1, side * 0.002);
      for (const t of threads) {
        const [a, b] = t.points.map((q) => ({ x: ox + q.x * side, y: oy + q.y * side }));
        g.strokeStyle = `rgba(${CREAM},${0.4 * (1 - (now - t.at) / 700)})`;
        g.beginPath();
        g.moveTo(a.x, a.y);
        g.quadraticCurveTo((a.x + b.x + cx) / 3, (a.y + b.y + cy) / 3, b.x, b.y);
        g.stroke();
      }

      // Smaller dots in a fuller field, so a big crowd stays readable.
      const base = Math.max(side < 500 ? 6 : 5, side * 0.0165 * (1 - 0.5 * Math.min(1, p.dots.length / 700)));
      const paint = (d: Dot, own: boolean) => {
        if (!born.has(d.id)) born.set(d.id, first || !d.userId ? -1e9 : now);
        const age = Math.min(1, (now - born.get(d.id)!) / 350);
        const heat = Math.max(0, 1 - (now - (lit.get(d.id) ?? -1e9)) / 420);
        const { x, y } = place(d);
        const color = colorAt(reachOf(d.x, d.y));
        const size = base * (0.8 + hash(d.id + "s") * 0.5) * (own ? 1.25 : 1) * (1 + heat * 0.5) * (1.8 - 0.8 * age);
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
        if (own) {
          g.strokeStyle = `rgb(${CREAM})`;
          g.lineWidth = 2.5;
          g.beginPath();
          g.arc(x, y, size + 3.5, 0, TURN);
          g.stroke();
        }
      };
      for (const d of p.dots) paint(d, false);
      for (const d of p.mine ?? []) paint(d, true);
      if (everyone.length) first = false;
      if (born.size > 4000) born.clear();
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, []);

  const tap = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const { onTap, onTapDot, mine = [] } = props;
    if (!onTap) return;
    const box = e.currentTarget.getBoundingClientRect();
    const side = Math.min(box.width, box.height);
    const clamp = (v: number) => Math.min(1, Math.max(0, v));
    const x = clamp((e.clientX - box.left - (box.width - side) / 2) / side);
    const y = clamp((e.clientY - box.top - (box.height - side) / 2) / side);
    const near = mine.find((d) => Math.hypot(d.x - x, d.y - y) * side < 20);
    if (near && onTapDot) onTapDot(near);
    else onTap(x, y);
  };

  return (
    <canvas ref={canvas} role="img" aria-label={props.label} onPointerDown={props.onTap ? tap : undefined}
      className={`block touch-manipulation select-none ${props.onTap ? "cursor-pointer" : ""} ${props.className ?? ""}`} />
  );
}
