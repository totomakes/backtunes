"use client";

import { useEffect, useRef } from "react";

const POSES = 8;

/**
 * A tiger that dances to the actual music: one pose per eighth note, read from the engine's own
 * clock, so it is always on the beat whatever the genre. Stands still when the music stops.
 */
export function Dancer({ tick, className }: { tick: () => number | null; className?: string }) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let frame = 0;
    let shown = -1;
    const step = () => {
      frame = requestAnimationFrame(step);
      const t = tick();
      const pose = t === null ? 0 : Math.floor(t / 2) % POSES;
      if (pose === shown || !el.current) return;
      shown = pose;
      el.current.style.backgroundPositionX = `${(pose / (POSES - 1)) * 100}%`;
    };
    step();
    return () => cancelAnimationFrame(frame);
  }, [tick]);
  return <div ref={el} aria-hidden className={`aspect-[386/360] bg-[url(/tiger.webp)] bg-[length:800%_100%] bg-no-repeat ${className ?? ""}`} />;
}
