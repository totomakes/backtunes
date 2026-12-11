"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { getLines, getNoLines, subscribe, type Kind, type Line } from "@/lib/console";

const COLORS: Record<Kind, string> = {
  rpc: "text-pad", db: "text-bass", storage: "text-lead", auth: "text-muted", realtime: "text-sparkle", room: "text-cream",
};
const time = (at: number) => new Date(at).toLocaleTimeString([], { hour12: false });
const size = (b?: number) => (b === undefined ? "" : b < 1000 ? `${b} B` : `${(b / 1000).toFixed(1)} KB`);

/** One line: when, what kind, which way, what, and how it went. */
function Row({ l }: { l: Line }) {
  return (
    <li className="flex gap-2 md:whitespace-nowrap">
      <span className="hidden text-muted sm:inline">{time(l.at)}</span>
      <span className={`w-16 shrink-0 ${COLORS[l.kind]}`}>{l.kind}</span>
      <span className="w-3 shrink-0 text-muted">{l.dir}</span>
      <span className={`min-w-0 break-words md:truncate ${l.ok ? "text-cream" : "text-live"}`}>
        {l.text}
        {l.count > 1 && <span className="text-muted"> ×{l.count}</span>}
        {l.note && <span className={l.ok ? "text-muted" : "text-live"}> · {l.note}</span>}
      </span>
      {l.ms !== undefined && <span className="ml-auto shrink-0 pl-2 text-muted tabular-nums">{l.ms} ms{!!l.bytes && ` · ${size(l.bytes)}`}</span>}
    </li>
  );
}

/** Typing speed of the one-line console, in characters per second. */
const TYPE_CPS = 45;
/** With nothing new for this long, the line replays recent requests, so it never sits still. */
const IDLE_MS = 5000;
/** Cursor messages come many times a second: they stay in the full console only. */
const worth = (l: Line) => !l.text.includes("cursor");
const spell = (l: Line) => `${l.dir ? `${l.dir} ` : ""}${l.text}${l.note ? ` · ${l.note}` : ""}${l.ms !== undefined ? `  ${l.ms} ms` : ""}`;

/**
 * The console as one line, always on: each request types itself out behind a blinking cursor, and
 * when the room is quiet it loops through the last few. Tap it to open the full console.
 */
/** `docked`: a strip of its own in the page (phones), instead of floating over the canvas. */
export function ConsoleLine({ onOpen, docked = false }: { onOpen: () => void; docked?: boolean }) {
  const lines = useSyncExternalStore(subscribe, getLines, getNoLines);
  const [shown, setShown] = useState<{ line: Line; typed: number } | null>(null);

  useEffect(() => {
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let line: Line | null = null, typed = 0, lastNew = 0, seen = 0, replay = 0;
    // What was last put on screen, so a finished line is not set again every tick.
    let drawn = "";
    const timer = setInterval(() => {
      const list = getLines().filter(worth);
      const newest = list.at(-1);
      if (newest && newest.id > seen) {
        // Something new: type it now, even if the last one was not finished.
        line = newest; typed = 0; lastNew = Date.now(); seen = newest.id; replay = 0;
      } else if (line && typed >= spell(line).length && Date.now() - lastNew > IDLE_MS && list.length > 1) {
        // Quiet: replay the last dozen lines, round and round, one every few seconds.
        const recent = list.slice(-12);
        replay = (replay + 1) % recent.length;
        line = recent[replay]; typed = 0; lastNew = Date.now() - IDLE_MS + 2500;
      }
      if (!line) return;
      const full = spell(line).length;
      typed = still ? full : Math.min(full, typed + Math.ceil(TYPE_CPS / 25));
      if (drawn === `${line.id}:${typed}`) return;
      drawn = `${line.id}:${typed}`;
      setShown({ line, typed });
    }, 40);
    return () => clearInterval(timer);
  }, []);

  // The count of a repeated line keeps going up while it shows.
  const line = shown && (lines.find((l) => l.id === shown.line.id) ?? shown.line);
  const typed = shown?.typed ?? 0;
  const done = !!line && typed >= spell(line).length;
  return (
    <button onClick={onOpen} aria-label="Open the Supabase console"
      className={`flex cursor-pointer items-center gap-2 overflow-hidden rounded-full border border-line px-3 text-left font-mono text-[11px] whitespace-nowrap hover:border-muted md:text-xs ${docked
        ? "h-7 w-full shrink-0 bg-ink"
        : "absolute inset-x-3 bottom-3 z-10 h-8 bg-ink/80 backdrop-blur-sm md:right-auto md:max-w-[min(42rem,calc(100%-1.5rem))]"}`}>
      <span className="shrink-0 font-bold text-sparkle">&gt;_</span>
      {line ? (
        <span className="min-w-0 truncate">
          <span className="hidden text-muted sm:inline">{time(line.at)} </span>
          <span className={COLORS[line.kind]}>{line.kind} </span>
          <span className={line.ok ? "text-cream" : "text-live"}>{spell(line).slice(0, typed)}</span>
          {done && line.count > 1 && <span className="text-muted"> ×{line.count}</span>}
        </span>
      ) : <span className="text-muted">connecting to supabase</span>}
      <span className="caret -ml-1.5 shrink-0 text-cream" aria-hidden>▍</span>
      <span className="ml-auto shrink-0 pl-1 text-muted" aria-hidden>▴</span>
    </button>
  );
}

/**
 * The Supabase console: every request this device makes, every live message, and what changed in
 * the room, as it happens. Other people's requests cannot be shown without a secret key, so their
 * actions appear as changes in the room.
 */
export function Console({ onClose }: { onClose: () => void }) {
  const lines = useSyncExternalStore(subscribe, getLines, getNoLines);
  const list = useRef<HTMLOListElement>(null);
  // Follows the newest line, unless someone scrolled up to read.
  const follow = useRef(true);
  useEffect(() => {
    const el = list.current;
    if (el && follow.current) el.scrollTop = el.scrollHeight;
  }, [lines]);

  return (
    <section aria-label="Supabase console" className="absolute inset-x-3 bottom-3 z-10 flex h-[min(15rem,60%)] flex-col overflow-hidden rounded-2xl border border-line bg-ink/92 font-mono text-[11px] leading-5 md:text-xs">
      <header className="flex items-center gap-3 border-b border-line px-3 py-1.5">
        <span className="font-bold text-cream">&gt;_ supabase, live</span>
        <span className="hidden gap-3 sm:flex" aria-hidden>
          {(Object.keys(COLORS) as Kind[]).map((k) => <span key={k} className={COLORS[k]}>{k}</span>)}
        </span>
        <button onClick={onClose} aria-label="Close the console" className="ml-auto -mr-1 grid size-8 cursor-pointer place-items-center rounded-full text-muted hover:text-cream">✕</button>
      </header>
      <ol ref={list} aria-live="off" className="flex-1 overflow-y-auto px-3 py-1.5"
        onScroll={(e) => { const el = e.currentTarget; follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24; }}>
        {lines.length ? lines.map((l) => <Row key={l.id} l={l} />) : <li className="text-muted">Waiting for the next request…</li>}
      </ol>
    </section>
  );
}
