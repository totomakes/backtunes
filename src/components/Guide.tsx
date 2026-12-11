"use client";

import { useEffect, useState, useSyncExternalStore } from "react";

const SEEN = "backtunes-guided";
const seenBefore = () => { try { return localStorage.getItem(SEEN) === "1"; } catch { return true; } };

/**
 * The first visit teaches by doing, in three steps over the canvas: tap, then drag a line, then
 * "that is you". It reads only how many dots the person has, and never shows again once done.
 */
export function Guide({ dots, touch }: { dots: number; touch: boolean }) {
  const before = useSyncExternalStore(() => () => {}, seenBefore, () => true);
  const [done, setDone] = useState(false);
  const step = dots === 0 ? 0 : dots < 4 ? 1 : 2;
  useEffect(() => {
    if (before || step !== 2) return;
    const t = setTimeout(() => {
      setDone(true);
      try { localStorage.setItem(SEEN, "1"); } catch { /* private mode: it may show again next time */ }
    }, 4000);
    return () => clearTimeout(t);
  }, [before, step]);
  if (before || done) return null;

  const text = [
    "Tap anywhere to play a note",
    touch ? "Now hold, then drag a line" : "Now drag a line across",
    "That is you playing. Listen for your rings",
  ][step];
  return (
    <div aria-live="polite" className="pointer-events-none absolute inset-0 grid place-items-center">
      {step === 0 && <span className="absolute top-1/2 left-1/2 size-20 -translate-1/2 animate-ping rounded-full border-2 border-cream/70 motion-reduce:animate-none" />}
      {step === 1 && (
        <svg viewBox="0 0 200 60" className="absolute top-1/2 left-1/2 w-56 -translate-1/2 overflow-visible" aria-hidden>
          <path d="M10 45 C 60 5, 110 55, 190 15" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeDasharray="6 9" className="text-cream/80 [animation:guide-draw_1.6s_linear_infinite] motion-reduce:animate-none" />
        </svg>
      )}
      <p className="absolute inset-x-6 top-[calc(50%+3.5rem)] text-center text-lg font-bold text-cream drop-shadow-[0_2px_10px_rgb(0_0_0/0.7)]">{text}</p>
    </div>
  );
}
