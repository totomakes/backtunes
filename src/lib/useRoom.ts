"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { songAt, type Song } from "@/audio/song";
import type { Dot } from "@/audio/types";
import { vibeOf } from "@/audio/vibes";
import { annotate, lastLine, log } from "./console";
import { CURSOR_MS, LIVE_CURSORS, cursorPace, pack, unpack, type Cursor, type PackedCursor } from "./cursors";
import { explain, joinRoom, outOfOurHands, unpackDot, type Room, type RoomState } from "./room";
import { db, ensureUser, forgetUser } from "./supabase";

/** How often each device reads the room. Slower in a crowd, to go easy on the database. */
const paceFor = (people: number) => Math.max(4000, people * 120);
/** Up to this many people, a change is also announced, so it shows everywhere at once. */
const SMALL_ROOM = 12;
/** Announcements closer together than this go out as one, so drawing a trail sends one message. */
const ANNOUNCE_MS = 400;

const choiceName = (c: string) => (c === "clear" ? "Clear all" : vibeOf(c).name);

/** What changed in the room between two readings, in words, for the console. */
function changes(was: RoomState | null, now: RoomState): string[] {
  if (!was) return [`joined: ${now.people} here, ${now.dots?.length ?? 0} dots, ${vibeOf(now.song.vibe).name}`];
  const out: string[] = [];
  if (now.people !== was.people) out.push(`${now.people} here (was ${was.people})`);
  if (now.song.vibe !== was.song.vibe) out.push(`the room chose ${vibeOf(now.song.vibe).name}`);
  if (now.cleared !== was.cleared) out.push("the canvas was cleared by vote");
  for (const c of new Set([...Object.keys(was.votes), ...Object.keys(now.votes)])) {
    const a = was.votes[c] ?? 0, b = now.votes[c] ?? 0;
    if (a !== b && now.song.vibe === was.song.vibe) out.push(`${choiceName(c)}: ${b} of ${now.need} votes`);
  }
  return out;
}

/**
 * The room, shared by equals. Every device reads it from the database every few seconds. Cursors and
 * "something changed" go straight from player to player on peers:<room>.
 */
export function useRoom(onDots: (mine: Dot[]) => void) {
  const [room, setRoom] = useState<Room | null>(null);
  const [me, setMe] = useState<{ id: string; number: number } | null>(null);
  const [state, setState] = useState<Omit<RoomState, "dots" | "key" | "now"> | null>(null);
  const [others, setOthers] = useState<Dot[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [online, setOnline] = useState(true);

  const gotDots = useRef(onDots);
  useEffect(() => { gotDots.current = onDots; });
  const song = useRef<Song | null>(null);
  /** Server clock minus this device's. Phones can be seconds off. */
  const clock = useRef({ offset: 0, trip: Infinity });
  const key = useRef<string | null>(null);
  const own = useRef<Dot[]>([]);
  const people = useRef(1);
  const channel = useRef<RealtimeChannel | null>(null);
  const cursors = useRef(new Map<number, Cursor>());
  const lookNow = useRef<() => void>(() => {});
  const pointer = useRef<{ last: number; timer?: ReturnType<typeof setTimeout>; x?: number; y?: number }>({ last: 0 });

  const now = useCallback(() => Date.now() + clock.current.offset, []);
  /** Where the song is, in 16ths, or null before the first reading. */
  const songTick = useCallback(() => (song.current ? songAt(song.current, now()) : null), [now]);

  const last = useRef<RoomState | null>(null);
  const dotCount = useRef<number | null>(null);
  const take = useCallback((s: RoomState, asked: number, via = "room_state") => {
    // For the console: what this answer carried, and what changed since the last one.
    const line = lastLine(via);
    if (line) annotate(line, `${s.dots ? `${s.dots.length} dots sent` : "dots unchanged"}, ${s.people} here`);
    for (const text of changes(last.current, s)) log({ kind: "room", dir: "", text });
    if (s.dots && dotCount.current !== null && s.dots.length !== dotCount.current) {
      const d = s.dots.length - dotCount.current;
      log({ kind: "room", dir: "", text: `${d > 0 ? "+" : "−"}${Math.abs(d)} ${Math.abs(d) === 1 ? "dot" : "dots"}, ${s.dots.length} on the canvas` });
    }
    if (s.dots) dotCount.current = s.dots.length;
    last.current = s;

    const trip = Date.now() - asked;
    // The quickest answer gives the best reading of the clock. Older readings slowly lose their weight.
    if (trip < clock.current.trip * 1.1) clock.current = { offset: s.now - (asked + trip / 2), trip };
    else clock.current.trip *= 1.02;
    song.current = s.song;
    people.current = s.people;
    for (const c of s.cursors) cursors.current.set(c[0], unpack(c, Date.now()));
    if (s.dots) {
      key.current = s.key;
      setOthers(s.dots.filter((d) => !d[1]).map((d) => unpackDot(d, "someone")));
      own.current = s.dots.filter((d) => d[1]).map((d) => unpackDot(d, "me"));
    }
    // Also when nothing changed: a tap made in between may have been turned down since.
    gotDots.current(own.current);
    setState(s);
  }, []);

  useEffect(() => {
    let off = false;
    let timer: ReturnType<typeof setTimeout>;
    let ch: RealtimeChannel | null = null;
    (async () => {
      let id: string;
      let joined: Awaited<ReturnType<typeof joinRoom>>;
      try {
        id = await ensureUser();
        joined = await joinRoom();
      } catch (e) {
        // A guest saved on this device can stop being valid (after maintenance on the project, say).
        // Start again as a new guest, once, unless the problem is the connection.
        if (outOfOurHands(e)) throw e;
        console.warn("Joining failed, trying again as a new guest:", e);
        await forgetUser();
        id = await ensureUser();
        joined = await joinRoom();
      }
      if (off) return;
      const roomId = joined.room.id;
      setRoom(joined.room);
      setMe({ id, number: joined.number });

      let running = false;
      let again = false;
      const look = async () => {
        clearTimeout(timer);
        if (running) { again = true; return; }
        running = true;
        const asked = Date.now();
        const { x, y } = pointer.current;
        pointer.current.x = pointer.current.y = undefined;
        const { data, error } = await db().rpc("room_state", { room: roomId, seen: key.current, x, y });
        running = false;
        if (off) return;
        if (data) take(data as RoomState, asked);
        if (error?.message?.includes("REMOVED")) return setError(explain(error));
        setOnline(!error);
        timer = setTimeout(look, again ? 200 : paceFor(people.current));
        again = false;
      };
      lookNow.current = () => void look();

      let soon: ReturnType<typeof setTimeout> | undefined;
      ch = db().channel(`peers:${roomId}`, { config: { private: true } })
        .on("broadcast", { event: "at" }, ({ payload }) => {
          const c = unpack(payload.c as PackedCursor, Date.now());
          if (c.n !== joined.number) cursors.current.set(c.n, c);
          log({ kind: "realtime", dir: "←", text: `cursor of player ${c.n}`, merge: true });
        })
        .on("broadcast", { event: "look" }, () => {
          log({ kind: "realtime", dir: "←", text: "someone changed something", merge: true });
          // Several changes close together are read once.
          soon ??= setTimeout(() => { soon = undefined; if (!off) void look(); }, 150);
        })
        .subscribe((s) => {
          channel.current = s === "SUBSCRIBED" ? ch : null;
          log({ kind: "realtime", dir: "", text: `peers channel ${s.toLowerCase().replace("_", " ")}`, ok: s === "SUBSCRIBED" || s === "CLOSED" });
        });
      await look();
    })().catch((e) => {
      console.error("Could not join the room:", e);
      if (!off) setError(explain(e));
    });
    const back = () => { if (!document.hidden) lookNow.current(); };
    document.addEventListener("visibilitychange", back);
    window.addEventListener("online", back);
    return () => {
      off = true;
      clearTimeout(timer);
      lookNow.current = () => {};
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("online", back);
      channel.current = null;
      if (ch) db().removeChannel(ch);
    };
  }, [take]);

  /** Call after changing something, so the others see it without waiting. */
  const announcing = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const announce = useCallback(() => {
    if (people.current > SMALL_ROOM || announcing.current) return;
    announcing.current = setTimeout(() => {
      announcing.current = undefined;
      const ch = channel.current;
      if (!ch) return;
      void ch.send({ type: "broadcast", event: "look", payload: {} });
      log({ kind: "realtime", dir: "→", text: "tell the room something changed", merge: true });
    }, ANNOUNCE_MS);
  }, []);
  useEffect(() => () => clearTimeout(announcing.current), []);

  /** For a genre or "clear". Voting again takes it back. Returns the room after the vote, or null. */
  const vote = useCallback(async (choice: string): Promise<RoomState | null> => {
    if (!room) return null;
    const asked = Date.now();
    const { data, error } = await db().rpc("vote", { room: room.id, choice });
    if (error) return null;
    take(data as RoomState, asked, "vote");
    announce();
    return data as RoomState;
  }, [room, take, announce]);

  // This person's pointer. Always ends on the newest position.
  const number = me?.number;
  const point = useCallback((x: number, y: number) => {
    if (!number) return;
    const p = pointer.current;
    clearTimeout(p.timer);
    if (people.current > LIVE_CURSORS) { p.x = x; p.y = y; return; }
    p.timer = setTimeout(() => {
      p.last = Date.now();
      void channel.current?.send({ type: "broadcast", event: "at", payload: { c: pack({ n: number, x, y, at: 0 }) } });
      if (channel.current) log({ kind: "realtime", dir: "→", text: "my cursor", merge: true });
    }, Math.max(0, p.last + cursorPace(people.current) - Date.now()));
  }, [number]);
  useEffect(() => { const p = pointer.current; return () => clearTimeout(p.timer); }, []);
  const readCursors = useCallback(() => [...cursors.current.values()].filter((c) => Date.now() - c.at < CURSOR_MS), []);

  return { room, me, state, others, error, online, now, songTick, announce, vote, point, readCursors };
}
