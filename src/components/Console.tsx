"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";
import { getLines, getNoLines, subscribe, type Kind, type Line } from "@/lib/console";

const COLORS: Record<Kind, string> = {
  rpc: "text-pad", db: "text-bass", storage: "text-lead", auth: "text-muted", realtime: "text-sparkle", room: "text-cream",
};
const time = (at: number) => new Date(at).toLocaleTimeString([], { hour12: false });
const size = (b?: number) => (b === undefined ? "" : b < 1000 ? `${b} B` : `${(b / 1000).toFixed(1)} KB`);

/** One line: when, what kind, which way, what, and how it went. */
function Row({ l }: { l: Line }) {
  return (
    <li className="flex gap-2 whitespace-nowrap">
      <span className="text-muted">{time(l.at)}</span>
      <span className={`w-16 shrink-0 ${COLORS[l.kind]}`}>{l.kind}</span>
      <span className="w-3 shrink-0 text-muted">{l.dir}</span>
      <span className={`min-w-0 truncate ${l.ok ? "text-cream" : "text-live"}`}>
        {l.text}
        {l.count > 1 && <span className="text-muted"> ×{l.count}</span>}
        {l.note && <span className={l.ok ? "text-muted" : "text-live"}> · {l.note}</span>}
      </span>
      {l.ms !== undefined && <span className="ml-auto shrink-0 pl-2 text-muted tabular-nums">{l.ms} ms{l.bytes !== undefined && ` · ${size(l.bytes)}`}</span>}
    </li>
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
    <section aria-label="Supabase console" className="absolute inset-x-3 bottom-3 z-10 flex h-[min(15rem,45%)] flex-col overflow-hidden rounded-2xl border border-line bg-ink/92 font-mono text-[11px] leading-5 md:text-xs">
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
