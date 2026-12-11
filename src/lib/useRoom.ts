"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { songAt, type Song } from "@/audio/song";
import type { Dot } from "@/audio/types";
import { vibeOf } from "@/audio/vibes";
import { annotate, lastLine, log } from "./console";
import { CURSOR_MS, LIVE_CURSORS, cursorPace, pack, unpack, type Cursor, type PackedCursor } from "./cursors";
import { explain, joinRoom, unpackDot, type DotChange, type Room, type RoomState } from "./room";
import { db, ensureUser } from "./supabase";

/** How often each device reads the room. Slower in a crowd, to go easy on the database. */
const paceFor = (people: number) => Math.max(4000, people * 120);
/** Up to this many people, a change is also announced, so it shows everywhere at once. */
const SMALL_ROOM = 12;
/** Announcements closer together than this go out as one, so drawing a trail sends one message. */
const ANNOUNCE_MS = 400;
/** Dot changes go out in batches this often: quick enough to feel live, few enough for a crowd. */
const batchFor = (people: number) => (people > 20 ? 300 : 100);
/** A change heard from another player outranks a reading of the database for this long. */
const HEARD_MS = 4000;
type Heard = { at: number; dot: Dot | null };
/** Packed for the wire: [id, x, y, clip]. Four decimals is finer than any screen. */
type WireDot = [string, number, number, string | null];
const wire = (n: number) => Math.round(n * 1e4) / 1e4;

/** The emojis anyone can send. Only these are shown, whatever arrives. */
export const REACTIONS = ["🔥", "🙌", "💃", "😂", "❤️"];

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
  /** Whoever wants to see reactions as they arrive. */
  const reactors = useRef(new Set<(emoji: string) => void>());
  /** Recent changes heard from other players, by dot id. A null dot was removed. */
  const heard = useRef(new Map<string, Heard>());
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
      // What other players just told us wins over a reading that may have left before their change.
      const t = Date.now();
      const base = new Map(s.dots.filter((d) => !d[1]).map((d) => [d[0], unpackDot(d, "someone")]));
      for (const [id, h] of heard.current) {
        if (t - h.at > HEARD_MS) heard.current.delete(id);
        else if (h.dot) base.set(id, h.dot);
        else base.delete(id);
      }
      setOthers([...base.values()]);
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
      const id = await ensureUser();
      const joined = await joinRoom();
      if (off) return;
      const roomId = joined.room.id;
      setRoom(joined.room);
      setMe({ id, number: joined.number });
      playerNumber.current = joined.number;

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
        .on("broadcast", { event: "dots" }, ({ payload }) => {
          // Another player's changes, straight from their phone.
          const { a = [], m = [], d = [] } = payload as { a?: WireDot[]; m?: [string, number, number][]; d?: string[] };
          const t = Date.now();
          const owner = typeof payload.n === "number" ? payload.n : undefined;
          for (const [id, x, y, clip] of a) heard.current.set(id, { at: t, dot: { id, userId: "someone", x, y, clipId: clip, owner } });
          for (const id of d) heard.current.set(id, { at: t, dot: null });
          setOthers((list) => {
            const byId = new Map(list.map((o) => [o.id, o]));
            for (const [id, x, y, clip] of a) byId.set(id, { id, userId: "someone", x, y, clipId: clip, owner });
            for (const [id, x, y] of m) {
              const o = byId.get(id);
              if (!o) continue;
              const moved = { ...o, x, y };
              byId.set(id, moved);
              heard.current.set(id, { at: t, dot: moved });
            }
            for (const id of d) byId.delete(id);
            return [...byId.values()];
          });
          log({ kind: "realtime", dir: "←", text: `dots from player ${payload.n}: ${[a.length && `+${a.length}`, m.length && `${m.length} moved`, d.length && `−${d.length}`].filter(Boolean).join(", ")}`, merge: true });
        })
        .on("broadcast", { event: "react" }, ({ payload }) => {
          const e = (payload as { e?: string }).e;
          if (!e || !REACTIONS.includes(e)) return;
          for (const show of reactors.current) show(e);
          log({ kind: "realtime", dir: "←", text: `reaction ${e}`, merge: true });
        })
        .on("broadcast", { event: "look" }, ({ payload }) => {
          // Phones on this version already sent the change itself. Older ones only say "look".
          if ((payload as { v?: number } | undefined)?.v === 2) return;
          log({ kind: "realtime", dir: "←", text: "someone changed something", merge: true });
          // Several changes close together are read once.
          soon ??= setTimeout(() => { soon = undefined; if (!off) void look(); }, 150);
        })
        .subscribe((s) => {
          channel.current = s === "SUBSCRIBED" ? ch : null;
          log({ kind: "realtime", dir: "", text: `peers channel ${s.toLowerCase().replace("_", " ")}`, ok: s === "SUBSCRIBED" || s === "CLOSED" });
        });
      await look();
    })().catch((e) => !off && setError(explain(e)));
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

  /**
   * Call after changing something, so the others see it without waiting. A dot change goes out
   * itself, in small batches. A short "look" follows for phones on the older version, which only
   * know to read the room again.
   */
  const announcing = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const outbox = useRef<{ a: Map<string, WireDot>; m: Map<string, [string, number, number]>; d: Set<string>; timer?: ReturnType<typeof setTimeout> }>({ a: new Map(), m: new Map(), d: new Set() });
  const playerNumber = useRef(0);
  const announce = useCallback((change?: DotChange) => {
    const box = outbox.current;
    if (change) {
      const { add, move, del } = change;
      if (add) box.a.set(add.id, [add.id, wire(add.x), wire(add.y), add.clipId ?? null]);
      if (move) {
        // A dot added in this same batch just goes out at its newest place.
        const added = box.a.get(move.id);
        if (added) box.a.set(move.id, [move.id, wire(move.x), wire(move.y), added[3]]);
        else box.m.set(move.id, [move.id, wire(move.x), wire(move.y)]);
      }
      for (const id of del ?? []) { box.a.delete(id); box.m.delete(id); box.d.add(id); }
      box.timer ??= setTimeout(() => {
        box.timer = undefined;
        const ch = channel.current;
        const payload = { n: playerNumber.current, a: [...box.a.values()], m: [...box.m.values()], d: [...box.d] };
        box.a.clear(); box.m.clear(); box.d.clear();
        if (!ch || !(payload.a.length || payload.m.length || payload.d.length)) return;
        void ch.send({ type: "broadcast", event: "dots", payload });
        log({ kind: "realtime", dir: "→", text: `my dots: ${[payload.a.length && `+${payload.a.length}`, payload.m.length && `${payload.m.length} moved`, payload.d.length && `−${payload.d.length}`].filter(Boolean).join(", ")}`, merge: true });
      }, batchFor(people.current));
      // A drag in progress is not worth a "look": the older phones get it when the finger lifts or on the next reading.
      if (move && !add && !del) return;
    }
    if (people.current > SMALL_ROOM || announcing.current) return;
    announcing.current = setTimeout(() => {
      announcing.current = undefined;
      const ch = channel.current;
      if (!ch) return;
      void ch.send({ type: "broadcast", event: "look", payload: { v: 2 } });
      log({ kind: "realtime", dir: "→", text: "tell the room something changed", merge: true });
    }, ANNOUNCE_MS);
  }, []);
  useEffect(() => () => { clearTimeout(announcing.current); clearTimeout(outbox.current.timer); }, []);

  /** Sends an emoji to every screen, this one included. At most one every 250 ms. */
  const lastReaction = useRef(0);
  const react = useCallback((emoji: string) => {
    if (Date.now() - lastReaction.current < 250) return;
    lastReaction.current = Date.now();
    for (const show of reactors.current) show(emoji);
    void channel.current?.send({ type: "broadcast", event: "react", payload: { e: emoji } });
    log({ kind: "realtime", dir: "→", text: `reaction ${emoji}`, merge: true });
  }, []);
  const onReaction = useCallback((show: (emoji: string) => void) => {
    reactors.current.add(show);
    return () => { reactors.current.delete(show); };
  }, []);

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

  return { room, me, state, others, error, online, now, songTick, announce, vote, point, readCursors, react, onReaction };
}
