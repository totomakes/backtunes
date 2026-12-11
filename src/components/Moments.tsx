"use client";

import { useEffect, useRef } from "react";
import { SECTION_BARS, sectionAt } from "@/audio/conductor";
import { genreAt, type Song } from "@/audio/song";
import { STEPS_PER_BAR } from "@/audio/types";
import { vibeOf } from "@/audio/vibes";

/** The countdown shows over the last bars of a breakdown. */
const COUNT_BARS = 4;
/** How long the flash lasts when the beat lands, in 16ths. */
const FLASH_STEPS = 6;

/**
 * Where the room is heading at song position `tick`: the bars left before a drop, or how far into
 * the drop it is. Worked out from the song's seed and clock alone, so every screen counts together.
 */
export function dropAt(song: Song, tick: number): { left: number } | { landed: number } | null {
  const vibe = vibeOf(genreAt(song, tick));
  // Calm genres have breakdowns too, but no drop to shout about.
  if (vibe.calm) return null;
  const length = SECTION_BARS * STEPS_PER_BAR;
  const n = Math.floor(tick / length);
  const into = tick - n * length;
  if (sectionAt(n, song.seed, vibe).name === "breakdown") {
    const left = Math.ceil((length - into) / STEPS_PER_BAR);
    return left <= COUNT_BARS ? { left } : null;
  }
  if (n > 0 && into < FLASH_STEPS && sectionAt(n - 1, song.seed, vibe).name === "breakdown") return { landed: into / FLASH_STEPS };
  return null;
}

/** "Drop in 3": counts the bars down on every screen, then flashes as the full beat comes back. */
export function DropCountdown({ song, tick }: { song: Song; tick: () => number | null }) {
  const label = useRef<HTMLParagraphElement>(null);
  const flash = useRef<HTMLDivElement>(null);
  const songRef = useRef(song);
  useEffect(() => { songRef.current = song; }, [song]);
  useEffect(() => {
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let frame = 0;
    let shown = "";
    const step = () => {
      frame = requestAnimationFrame(step);
      const t = tick();
      const at = t === null ? null : dropAt(songRef.current, t);
      const text = at && "left" in at ? `Drop in ${at.left}` : "";
      if (text !== shown && label.current) {
        shown = text;
        label.current.textContent = text;
        label.current.style.opacity = text ? "1" : "0";
        // Each new number pops in.
        if (text && !still) label.current.animate([{ transform: "scale(1.35)" }, { transform: "scale(1)" }], { duration: 260, easing: "ease-out" });
      }
      if (flash.current) flash.current.style.opacity = at && "landed" in at && !still ? String(0.45 * (1 - at.landed)) : "0";
    };
    step();
    return () => cancelAnimationFrame(frame);
  }, [tick]);
  return (
    <>
      <div ref={flash} aria-hidden className="pointer-events-none absolute inset-0 bg-cream opacity-0" />
      <p ref={label} aria-live="polite" className="pointer-events-none absolute inset-x-0 top-[38%] text-center text-[clamp(2rem,9vw,5rem)] font-extrabold tracking-tight text-cream opacity-0 drop-shadow-[0_4px_18px_rgb(0_0_0/0.6)] transition-opacity duration-300" />
    </>
  );
}
