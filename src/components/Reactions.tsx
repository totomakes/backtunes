"use client";

import { useEffect, useRef, useState } from "react";
import { REACTIONS } from "@/lib/useRoom";

/** Most emojis floating at once. Past this, the oldest go first. */
const MOST = 24;

/** Emojis from everyone, floating up the canvas and fading out. */
export function ReactionLayer({ onReaction }: { onReaction: (show: (emoji: string) => void) => () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => onReaction((emoji) => {
    const el = box.current;
    if (!el) return;
    while (el.childElementCount >= MOST) el.firstElementChild?.remove();
    const s = document.createElement("span");
    s.textContent = emoji;
    s.className = "absolute bottom-2 text-4xl will-change-transform";
    s.style.left = `${8 + Math.random() * 80}%`;
    el.append(s);
    const drift = (Math.random() - 0.5) * 80;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const run = s.animate(still
      ? [{ opacity: 1 }, { opacity: 0 }]
      : [{ transform: "translate(0,0) scale(0.6)", opacity: 0 }, { transform: "translate(0,-40px) scale(1.15)", opacity: 1, offset: 0.12 }, { transform: `translate(${drift}px,-${(el.clientHeight || 400) * 0.75}px) scale(1)`, opacity: 0 }],
      { duration: 2600 + Math.random() * 800, easing: "cubic-bezier(.2,.6,.3,1)" });
    run.onfinish = () => s.remove();
  }), [onReaction]);
  return <div ref={box} aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden" />;
}

/** A button that opens a small row of emojis. Tapping one sends it to every screen. */
export function ReactButton({ onReact, className = "" }: { onReact: (emoji: string) => void; className?: string }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  return (
    <div ref={wrap} className={`relative ${className}`}>
      {open && (
        <div role="group" aria-label="Send a reaction" className="absolute right-0 bottom-full z-20 mb-2 flex gap-1 rounded-full border border-line bg-ink/95 p-1 shadow-lg">
          {REACTIONS.map((e) => (
            <button key={e} className="grid size-11 cursor-pointer place-items-center rounded-full text-2xl hover:bg-panel active:scale-90" aria-label={`Send ${e}`} onClick={() => onReact(e)}>{e}</button>
          ))}
        </div>
      )}
      <button className={`btn size-11 px-0 text-xl ${open ? "btn-on" : ""}`} aria-expanded={open} aria-label="Reactions" onClick={() => setOpen(!open)}>🔥</button>
    </div>
  );
}
