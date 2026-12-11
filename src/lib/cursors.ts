"use client";

import { useCallback, useEffect, useRef } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { db } from "./supabase";

/** Someone's pointer. `n` is their player number, negative for pretend people. */
export interface Cursor { n: number; x: number; y: number; at: number }
/** The same over the wire: [player, x, y] in thousandths. */
export type PackedCursor = [number, number, number];

/**
 * Live messages per second the Supabase plan can take. Free allows 100 and Pro 2,500, so after
 * an upgrade set NEXT_PUBLIC_REALTIME_BUDGET=2000 and cursors get smooth for a full room.
 */
const BUDGET = Number(process.env.NEXT_PUBLIC_REALTIME_BUDGET) || 90;
/** Milliseconds between messages that reach `people` phones, using a share of the budget. */
export const paceFor = (people: number, share: number, floor: number) =>
  Math.max(floor, (people / (BUDGET * share)) * 1000);

/** A cursor that has not moved for this long is gone. */
export const CURSOR_MS = 6000;
export const cursorTopic = (roomId: string) => `cursor:${roomId}`;

export const pack = (c: Cursor): PackedCursor => [c.n, Math.round(c.x * 1000), Math.round(c.y * 1000)];
export const unpack = ([n, x, y]: PackedCursor, at: number): Cursor => ({ n, x: x / 1000, y: y / 1000, at });

/** Phone side: sends this person's pointer to the Stage, as often as the room size allows. */
export function useCursorSender(roomId: string | undefined, number: number | undefined, people: number) {
  const channel = useRef<RealtimeChannel | null>(null);
  const ready = useRef(false);
  const last = useRef(0);
  const later = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // About a third of a room moves at the same moment.
  const gap = paceFor(people / 3, 0.25, 70);

  const send = useCallback((x: number, y: number) => {
    if (!number) return;
    clearTimeout(later.current);
    const go = () => {
      if (!ready.current) return;
      last.current = Date.now();
      channel.current?.send({ type: "broadcast", event: "at", payload: pack({ n: number, x, y, at: 0 }) });
    };
    // Always deliver the final position, even when it comes too soon after the previous one.
    const wait = last.current + gap - Date.now();
    if (wait <= 0) go();
    else later.current = setTimeout(go, wait);
  }, [number, gap]);

  const hello = useRef(send);
  useEffect(() => { hello.current = send; });
  useEffect(() => {
    if (!roomId || !number) return;
    const ch = db().channel(cursorTopic(roomId), { config: { private: true } });
    channel.current = ch;
    ch.subscribe((s) => {
      const first = !ready.current && s === "SUBSCRIBED";
      ready.current = s === "SUBSCRIBED";
      // Show up on arrival, before the first touch.
      if (first) hello.current(0.2 + Math.random() * 0.6, 0.2 + Math.random() * 0.6);
    });
    return () => {
      ready.current = false;
      clearTimeout(later.current);
      db().removeChannel(ch);
    };
  }, [roomId, number]);

  return send;
}
