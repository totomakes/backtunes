"use client";

import { useCallback, useRef, useState } from "react";
import { MAX_DOTS, type Dot } from "@/audio/types";
import { db } from "./supabase";

const TAP_GAP_MS = 120;
/** While dragging, the Stage gets an update this often, so the sound follows the finger. */
const DRAG_GAP_MS = 250;
/** How long this device trusts its own position over one coming back from the server. */
const SETTLE_MS = 3000;
const FAILED = "That did not go through. Try again.";

/** One person's dots. Shows each change at once, then saves it. Used by phones and by the host. */
export function useMyDots(roomId: string | undefined, userId: string | undefined, limit = MAX_DOTS) {
  const [mine, setMine] = useState<Dot[]>([]);
  const [note, setNote] = useState("");
  /** Places these dots just left. The crowd picture still shows them there for a moment. */
  const [left, setLeft] = useState<{ x: number; y: number; at: number }[]>([]);
  const lastTap = useRef(0);
  const moved = useRef(new Map<string, number>());
  const warned = useRef({ id: "", at: 0 });

  const add = useCallback(async (x: number, y: number, clipId?: string) => {
    if (!roomId || !userId || (!clipId && Date.now() - lastTap.current < TAP_GAP_MS)) return;
    lastTap.current = Date.now();
    const dot: Dot = { id: crypto.randomUUID(), userId, x, y, clipId };
    setMine((m) => {
      setNote(clipId ? "Your voice is in. Drag it anywhere." : m.length >= limit ? "Your oldest dot moved here." : "");
      return [...m, dot].slice(-limit);
    });
    const { error } = await db().from("dots").insert({ id: dot.id, room_id: roomId, x, y, clip_id: clipId ?? null });
    if (error) {
      setMine((m) => m.filter((d) => d.id !== dot.id));
      setNote(FAILED);
    }
  }, [roomId, userId, limit]);

  const remove = useCallback(async (dot: Dot) => {
    // A voice note is work to redo, so one stray tap must not delete it.
    if (dot.clipId && !(warned.current.id === dot.id && Date.now() - warned.current.at < 4000)) {
      warned.current = { id: dot.id, at: Date.now() };
      setNote("That is your voice. Drag it to move it, or tap it again to remove it.");
      return;
    }
    setNote("");
    setMine((m) => m.filter((d) => d.id !== dot.id));
    const { error } = await db().from("dots").delete().eq("id", dot.id);
    if (error) setNote(FAILED);
  }, []);

  /** Called for every drag movement, and once more with `done` when the finger lifts. */
  const move = useCallback(async (dot: Dot, x: number, y: number, done: boolean) => {
    const now = Date.now();
    lastTap.current = now;
    setMine((m) => m.map((d) => (d.id === dot.id ? { ...d, x, y } : d)));
    if (!done && now - (moved.current.get(dot.id) ?? 0) < DRAG_GAP_MS) return;
    moved.current.set(dot.id, now);
    setLeft((all) => [...all.filter((p) => now - p.at < SETTLE_MS), { x: dot.x, y: dot.y, at: now }, { x, y, at: now }]);
    const { error } = await db().from("dots").update({ x, y }).eq("id", dot.id);
    if (error && done) setNote(FAILED);
  }, []);

  /** Merge in what the server says, without pulling a dot out from under the finger. */
  const sync = useCallback((own: Dot[], keep: (d: Dot) => boolean) => {
    const now = Date.now();
    setMine((m) => [
      ...own.map((d) => (now - (moved.current.get(d.id) ?? 0) < SETTLE_MS ? m.find((x) => x.id === d.id) ?? d : d)),
      ...m.filter((d) => !own.some((o) => o.id === d.id) && keep(d)),
    ].slice(-MAX_DOTS));
  }, []);

  return { mine, setMine, add, remove, move, sync, note, setNote, left, lastTap };
}
