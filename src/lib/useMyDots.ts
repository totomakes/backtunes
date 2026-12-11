"use client";

import { useCallback, useRef, useState } from "react";
import { MAX_DOTS, type Dot } from "@/audio/types";
import { db } from "./supabase";

const TAP_GAP_MS = 120;
const FAILED = "That did not go through. Try again.";

/** One person's dots. Shows each tap at once, then saves it. Used by phones and by the host. */
export function useMyDots(roomId: string | undefined, userId: string | undefined) {
  const [mine, setMine] = useState<Dot[]>([]);
  const [note, setNote] = useState("");
  const lastTap = useRef(0);

  const add = useCallback(async (x: number, y: number, clipId?: string) => {
    if (!roomId || !userId || Date.now() - lastTap.current < TAP_GAP_MS) return;
    lastTap.current = Date.now();
    const dot: Dot = { id: crypto.randomUUID(), userId, x, y, clipId };
    setMine((m) => {
      setNote(m.length >= MAX_DOTS ? "Your oldest dot moved here." : "");
      return [...m, dot].slice(-MAX_DOTS);
    });
    const { error } = await db().from("dots").insert({ id: dot.id, room_id: roomId, x, y, clip_id: clipId ?? null });
    if (error) {
      setMine((m) => m.filter((d) => d.id !== dot.id));
      setNote(FAILED);
    }
  }, [roomId, userId]);

  const remove = useCallback(async (dot: Dot) => {
    setMine((m) => m.filter((d) => d.id !== dot.id));
    const { error } = await db().from("dots").delete().eq("id", dot.id);
    if (error) setNote(FAILED);
  }, []);

  return { mine, setMine, add, remove, note, lastTap };
}
