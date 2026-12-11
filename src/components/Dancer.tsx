"use client";

import { useEffect, useRef } from "react";

const POSES = 8;
/** From this many dots on the canvas the tiger gets excited. */
export const HYPE_FROM = 70;
/** And at this many it is at its wildest. */
const HYPE_FULL = 150;

/** How hard the tiger dances for a number of dots: 0 calm, up to 1 wild. */
export const hype = (dots: number) => Math.min(1, Math.max(0, (dots - HYPE_FROM) / (HYPE_FULL - HYPE_FROM)));

/**
 * Which pose to show at a moment of the song, in 16ths. Calm: a new pose every eighth note. Past
 * 70 dots, every 16th; then it skips ahead 2, then 3 poses a 16th, so it spins faster and faster.
 * Always on the grid of the song, so it stays on the beat whatever the genre.
 */
export function poseAt(tick: number, dots: number) {
  const step = Math.floor(tick);
  if (dots <= HYPE_FROM) return Math.floor(step / 2) % POSES;
  const jump = 1 + Math.floor(hype(dots) * 2.99);
  return (step * jump) % POSES;
}

/**
 * A tiger that dances to the actual music, read from the song's own clock. The more dots on the
 * canvas, the faster it goes and the higher it hops on each beat.
 */
export function Dancer({ tick, dots = 0, className }: { tick: () => number | null; dots?: number; className?: string }) {
  const el = useRef<HTMLDivElement>(null);
  const busy = useRef(dots);
  useEffect(() => { busy.current = dots; }, [dots]);
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let frame = 0;
    let shown = -1;
    let lifted = "";
    const step = () => {
      frame = requestAnimationFrame(step);
      const t = tick();
      const box = el.current;
      if (!box) return;
      const pose = t === null ? 0 : poseAt(t, busy.current);
      if (pose !== shown) {
        shown = pose;
        box.style.backgroundPositionX = `${(pose / (POSES - 1)) * 100}%`;
      }
      // A hop on every beat, bigger the busier the room. Even a quiet room gets a small bob, so it looks alive.
      const h = Math.max(0.25, hype(busy.current));
      const into = t === null ? 1 : (t % 4) / 4;
      const up = h * 14 * (1 - into) ** 2;
      const lean = h * 6 * Math.sin((t ?? 0) * Math.PI / 4);
      const style = h ? `translateY(${-up.toFixed(1)}%) rotate(${lean.toFixed(1)}deg)` : "";
      if (style !== lifted) box.style.transform = lifted = style;
    };
    step();
    return () => cancelAnimationFrame(frame);
  }, [tick]);
  return <div ref={el} aria-hidden className={`aspect-[386/360] origin-bottom bg-[url(/tiger.webp)] bg-[length:800%_100%] bg-no-repeat ${className ?? ""}`} />;
}
