"use client";

import { useCallback, useEffect, useRef } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { packDots } from "@/audio/field";
import { STARTERS } from "@/audio/scheduler";
import { STEPS_PER_BAR } from "@/audio/types";
import { vibeOf } from "@/audio/vibes";
import { CURSOR_MS, unpack, type Cursor, type PackedCursor } from "./cursors";
import { shareFor } from "./fullRoom";
import { loadDots, type Room, type Snapshot } from "./room";
import { db } from "./supabase";

/** The Stage speaks at least every 5 seconds, a little slower in a big room. */
const STAGE_GONE_MS = 12_000;
/** A newcomer does not wait that long to find out. */
const FIRST_WAIT_MS = 3000;
const LOOK_MS = 4000;
const DAY_MS = 86_400_000;

/**
 * Keeps a room together while its Stage is closed. Each player reads the room from the database and
 * builds the picture the Stage would have sent. The song follows the clock on the wall, so every
 * device plays the same thing at the same moment. Cursors go from player to player.
 */
export function usePeers(room: Room | null, number: number | undefined, onSnapshot: (s: Snapshot) => void) {
  const channel = useRef<RealtimeChannel | null>(null);
  const alone = useRef(false);
  const stage = useRef<{ at: number; vibe: string | null }>({ at: 0, vibe: null });
  const cursors = useRef(new Map<number, Cursor>());
  const show = useRef(onSnapshot);
  useEffect(() => { show.current = onSnapshot; });

  /** Call for every message from the Stage. */
  const heardStage = useCallback((vibe: string) => {
    stage.current = { at: Date.now(), vibe };
    alone.current = false;
    cursors.current.clear();
  }, []);

  useEffect(() => {
    if (!room || !number) return;
    let off = false;
    const joined = Date.now();
    const seed = parseInt(room.id.slice(0, 7), 16);
    const ch = db().channel(`peers:${room.id}`, { config: { private: true } })
      .on("broadcast", { event: "at" }, ({ payload }) => {
        const c = unpack(payload.c as PackedCursor, Date.now());
        if (c.n !== number) cursors.current.set(c.n, c);
      })
      .subscribe((s) => { channel.current = s === "SUBSCRIBED" ? ch : null; });

    const look = async () => {
      const gone = () => (stage.current.at ? Date.now() - stage.current.at > STAGE_GONE_MS : Date.now() - joined >= FIRST_WAIT_MS);
      if (!gone()) return;
      const [dots, here] = await Promise.all([loadDots(room.id), db().rpc("people_here", { room: room.id })]);
      // The Stage may have come back while this was loading.
      if (off || !gone()) return;
      alone.current = true;
      const n = Math.max(1, (here.data as number | null) ?? 1);
      const v = stage.current.vibe ?? room.vibe;
      const { bpm } = vibeOf(v);
      const tick = (Date.now() % DAY_MS) / 1000 / (15 / bpm);
      // The same four starter notes as on the Stage keep an empty room from being silent.
      const shown = dots.length < STARTERS.length ? [...STARTERS, ...dots] : dots;
      show.current({ d: packDots(shown), t: dots.length, n, m: shareFor(n), v, k: [seed, tick, 1], b: [(tick / STEPS_PER_BAR) % 1, (60 / bpm) * 4] });
    };
    const safely = () => void look().catch(() => {});
    const first = setTimeout(safely, FIRST_WAIT_MS);
    const t = setInterval(safely, LOOK_MS);
    document.addEventListener("visibilitychange", safely);
    return () => {
      off = true;
      clearTimeout(first);
      clearInterval(t);
      document.removeEventListener("visibilitychange", safely);
      channel.current = null;
      db().removeChannel(ch);
    };
  }, [room, number]);

  /** The players' own channel while there is no Stage, otherwise null. */
  const peers = useCallback(() => (alone.current ? channel.current : null), []);
  const peerCursors = useCallback(() => [...cursors.current.values()].filter((c) => Date.now() - c.at < CURSOR_MS), []);
  return { heardStage, peers, peerCursors };
}
