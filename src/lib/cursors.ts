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
export const CURSOR_MS = 15_000;
export const cursorTopic = (roomId: string) => `cursor:${roomId}`;

export const pack = (c: Cursor): PackedCursor => [c.n, Math.round(c.x * 1000), Math.round(c.y * 1000)];
export const unpack = ([n, x, y]: PackedCursor, at: number): Cursor => ({ n, x: x / 1000, y: y / 1000, at });

/**
 * Phone side: sends this person's pointer to the Stage, as often as the room size allows.
 * Goes over HTTP without joining the channel: joining would need read access, and then every
 * phone would receive every raw movement. Only while the Stage is closed do players speak to each
 * other directly, on the channel `peers` returns, and slower because every message reaches everyone.
 */
export function useCursorSender(roomId: string | undefined, number: number | undefined, people: number, peers: () => RealtimeChannel | null) {
  const state = useRef({ last: 0, busy: false, next: null as { x: number; y: number } | null });
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const channel = useRef<RealtimeChannel | null>(null);
  // About a third of a room moves at the same moment.
  const toStage = paceFor(people / 3, 0.25, 120);
  const toPeers = paceFor((people * people) / 3, 0.5, 120);

  const send = useCallback((x: number, y: number) => {
    if (!number) return;
    const s = state.current;
    s.next = { x, y };
    // One request at a time, always ending on the newest position.
    const go = async () => {
      const at = s.next;
      if (!at || s.busy || !channel.current) return;
      s.next = null;
      s.busy = true;
      s.last = Date.now();
      const payload = { c: pack({ n: number, ...at, at: 0 }) };
      const direct = peers();
      const gap = direct ? toPeers : toStage;
      await (direct ? direct.send({ type: "broadcast", event: "at", payload }) : channel.current.httpSend("at", payload)).catch(() => {});
      s.busy = false;
      if (s.next) timer.current = setTimeout(go, Math.max(0, s.last + gap - Date.now()));
    };
    clearTimeout(timer.current);
    timer.current = setTimeout(go, Math.max(0, s.last + (peers() ? toPeers : toStage) - Date.now()));
  }, [number, toStage, toPeers, peers]);

  const hello = useRef(send);
  useEffect(() => { hello.current = send; });
  useEffect(() => {
    if (!roomId || !number) return;
    const ch = db().channel(cursorTopic(roomId), { config: { private: true } });
    channel.current = ch;
    // Show up on arrival, before the first touch.
    hello.current(0.2 + Math.random() * 0.6, 0.2 + Math.random() * 0.6);
    return () => {
      channel.current = null;
      clearTimeout(timer.current);
      db().removeChannel(ch);
    };
  }, [roomId, number]);

  return send;
}
