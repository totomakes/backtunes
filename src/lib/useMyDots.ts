"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ROOM_DOTS, type Dot } from "@/audio/types";
import type { DotChange } from "./room";
import { db } from "./supabase";

const TAP_GAP_MS = 120;
/** While dragging, the new place is saved this often, so the sound follows the finger. */
const DRAG_GAP_MS = 250;
/** How long this device trusts itself over a reading of the room that may have been on its way. */
const SETTLE_MS = 3000;
const FAILED = "That did not go through. Try again.";

/** This person's dots. Shows each change at once, then saves it. */
export function useMyDots(announce: (change?: DotChange) => void) {
  const [mine, setMine] = useState<Dot[]>([]);
  const [note, setNote] = useState("");
  // Messages make way for the hint after a while.
  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(""), 8000);
    return () => clearTimeout(t);
  }, [note]);
  const lastTap = useRef(0);
  /** When each dot was last placed, moved or removed here. */
  const touched = useRef(new Map<string, number>());
  const warned = useRef({ id: "", at: 0 });

  /** `trail` is a dot laid by dragging: those come fast on purpose. */
  const add = useCallback(async (roomId: string, limit: number, x: number, y: number, clipId?: string, trail = false) => {
    if (!clipId && !trail && Date.now() - lastTap.current < TAP_GAP_MS) return;
    lastTap.current = Date.now();
    const dot: Dot = { id: crypto.randomUUID(), userId: "me", x, y, clipId };
    touched.current.set(dot.id, Date.now());
    setMine((m) => {
      setNote(clipId ? "Your sound is in. Drag it anywhere." : m.length >= limit ? (trail ? `That is all ${limit} of your dots, so the start of your line made way.` : "Your oldest dot moved here.") : "");
      return [...m, dot].slice(-limit);
    });
    // Told to the room at once, saved at the same time.
    announce({ add: dot });
    const { error } = await db().from("dots").insert({ id: dot.id, room_id: roomId, x, y, clip_id: clipId ?? null });
    touched.current.set(dot.id, Date.now());
    if (!error) return;
    announce({ del: [dot.id] });
    setMine((m) => m.filter((d) => d.id !== dot.id));
    setNote(FAILED);
  }, [announce]);

  const remove = useCallback(async (dot: Dot) => {
    // A recording is work to redo, so one stray tap must not delete it.
    if (dot.clipId && !(warned.current.id === dot.id && Date.now() - warned.current.at < 4000)) {
      warned.current = { id: dot.id, at: Date.now() };
      setNote("That is your sound. Drag it to move it, or tap it again to remove it.");
      return;
    }
    setNote("");
    touched.current.set(dot.id, Date.now());
    setMine((m) => m.filter((d) => d.id !== dot.id));
    announce({ del: [dot.id] });
    const { error } = await db().from("dots").delete().eq("id", dot.id);
    if (!error) return;
    touched.current.delete(dot.id);
    setNote(FAILED);
  }, [announce]);

  /** Removes all of this person's dots at once. Only theirs: the database allows nothing else. */
  const removeAll = useCallback(async (gone: Dot[]) => {
    if (!gone.length) return;
    const ids = new Set(gone.map((d) => d.id));
    setMine((m) => m.filter((d) => !ids.has(d.id)));
    const now = Date.now();
    for (const d of gone) touched.current.set(d.id, now);
    announce({ del: [...ids] });
    const { error } = await db().from("dots").delete().in("id", gone.map((d) => d.id));
    if (!error) { setNote(`Your ${gone.length === 1 ? "dot is" : `${gone.length} dots are`} gone.`); return; }
    for (const d of gone) touched.current.delete(d.id);
    setMine((m) => [...gone, ...m.filter((d) => !ids.has(d.id))]);
    setNote(FAILED);
  }, [announce]);

  /** Called for every drag movement, and once more with `done` when the finger lifts. */
  const saved = useRef(0);
  const move = useCallback(async (dot: Dot, x: number, y: number, done: boolean) => {
    const now = Date.now();
    lastTap.current = now;
    touched.current.set(dot.id, now);
    setMine((m) => m.map((d) => (d.id === dot.id ? { ...d, x, y } : d)));
    // Others watch it slide along with the finger.
    announce({ move: { id: dot.id, x, y } });
    if (!done && now - saved.current < DRAG_GAP_MS) return;
    saved.current = now;
    const { error } = await db().from("dots").update({ x, y }).eq("id", dot.id);
    if (done && error) setNote(FAILED);
    else if (done) announce();
  }, [announce]);

  /** Takes over what the database says, except for dots touched here a moment ago. */
  const sync = useCallback((own: Dot[]) => {
    const now = Date.now();
    const fresh = (id: string) => now - (touched.current.get(id) ?? 0) < SETTLE_MS;
    setMine((m) => [
      ...own.flatMap((d) => (fresh(d.id) ? m.find((x) => x.id === d.id) ?? [] : d)),
      ...m.filter((d) => fresh(d.id) && !own.some((o) => o.id === d.id)),
    ].slice(-ROOM_DOTS));
  }, []);

  /** The canvas was cleared for everyone. */
  const forget = useCallback(() => { touched.current.clear(); setMine([]); }, []);

  return { mine, forget, add, remove, removeAll, move, sync, note, setNote };
}
