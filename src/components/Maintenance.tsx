"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Dancer } from "@/components/Dancer";

/**
 * Pauses the room with a notice in the middle of the screen. Set MAINTENANCE to false and deploy to
 * take it down. On the home page the notice can be closed, and the crossed-out join button opens it
 * again. Anywhere else (the room, where QR codes land) it stays up and leads home.
 */
export const MAINTENANCE = true;

/** Ask the notice to open, from anywhere on the page. */
export const showMaintenance = () => window.dispatchEvent(new Event("maintenance"));

/** The tiger keeps dancing at an easy 96 BPM, counted in 16ths. */
const easyTick = () => performance.now() / (60_000 / 96 / 4);

export function Maintenance() {
  const home = usePathname() === "/";
  const [open, setOpen] = useState(MAINTENANCE);
  const action = useRef<HTMLButtonElement & HTMLAnchorElement>(null);

  useEffect(() => {
    const show = () => setOpen(true);
    window.addEventListener("maintenance", show);
    return () => window.removeEventListener("maintenance", show);
  }, []);

  useEffect(() => {
    if (!open) return;
    action.current?.focus();
    if (!home) return;
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [open, home]);

  if (!MAINTENANCE || !open) return null;
  return (
    <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-ink/80 p-5 backdrop-blur-md"
      onClick={home ? () => setOpen(false) : undefined}>
      <div role="dialog" aria-modal="true" aria-labelledby="maintenance-title" aria-describedby="maintenance-text"
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-md overflow-hidden rounded-3xl border border-line bg-panel p-6 text-center shadow-2xl shadow-black/60 sm:p-9">
        <div aria-hidden className="pointer-events-none absolute inset-x-0 -top-24 h-48 bg-[radial-gradient(closest-side,rgba(255,127,80,0.28),transparent)]" />
        <Dancer tick={easyTick} className="relative mx-auto w-20 sm:w-28" />
        <span className="relative mt-4 inline-flex items-center gap-2 rounded-full border border-live/50 bg-live/10 px-3 py-1 text-sm font-semibold text-live">
          <span aria-hidden className="size-2 animate-pulse rounded-full bg-live" />
          Paused
        </span>
        <h2 id="maintenance-title" className="relative mt-4 text-3xl font-extrabold leading-[1.05] sm:text-4xl text-balance">The band is on a break</h2>
        <p id="maintenance-text" className="relative mt-3 text-base text-muted text-pretty sm:mt-4 sm:text-lg">
          Supabase, the database behind the room, is under maintenance. Taps can&apos;t reach the room right now, so we paused it. We&apos;ll be back soon.
        </p>
        <div aria-hidden className="relative mt-5 flex justify-center gap-2 sm:mt-6">
          {["bg-bass", "bg-pad", "bg-lead", "bg-sparkle"].map((c, i) => (
            <span key={c} className={`size-2.5 animate-pulse rounded-full ${c}`} style={{ animationDelay: `${i * 0.25}s` }} />
          ))}
        </div>
        {home ? (
          <button ref={action} type="button" className="btn btn-main relative mt-6 min-h-12 w-full text-lg sm:mt-7" onClick={() => setOpen(false)}>Got it</button>
        ) : (
          <Link ref={action} href="/" className="btn btn-main relative mt-6 min-h-12 w-full text-lg sm:mt-7">Go home</Link>
        )}
      </div>
    </div>
  );
}
