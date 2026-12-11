"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import type { Dot } from "@/audio/types";
import { db, ensureUser } from "./supabase";
import { ROOM_DOTS } from "./fullRoom";
import { explain, joinRoom, loadDots, stageTopic, type Room } from "./room";

/** Counted as "here" if the phone checked in during this window. */
const HERE_MS = 100_000;

/**
 * Live room state for the Stage. Listens to the database feed, and re-reads everything on each
 * reconnect and every 20 seconds, so a dropped message can never leave the field wrong for long.
 */
export function useStage(code: string) {
  const [room, setRoom] = useState<Room | null>(null);
  const [userId, setUserId] = useState<string>();
  const [number, setNumber] = useState(0);
  const [dots, setDots] = useState<Dot[]>([]);
  const [people, setPeople] = useState(0);
  const [error, setError] = useState<string | null>(null);
  /** When the host last moved each dot, so late echoes do not pull it back. */
  const moved = useRef(new Map<string, number>());
  const [online, setOnline] = useState(true);
  const [thinning, setThinning] = useState(false);
  /** Removed dots, so a slower full read cannot bring them back. */
  const gone = useRef(new Set<string>());

  useEffect(() => {
    let off = false;
    let timer: ReturnType<typeof setInterval>;
    let channel: RealtimeChannel | null = null;
    const arrived = new Map<string, number>();
    (async () => {
      const id = await ensureUser();
      // The host link makes this device a host too. The key sits behind the #, so it is never sent
      // to a web server, and leaves the address bar so a screenshot or a shared address keeps it secret.
      const key = new URLSearchParams(location.hash.slice(1)).get("host");
      if (key) {
        const { error } = await db().rpc("claim_host", { room_code: code, key });
        if (error) throw error;
        history.replaceState(null, "", location.pathname);
      }
      // The host plays too, so the Stage joins like everyone else.
      const { room: r, number: mine } = await joinRoom(code);
      const { data: role } = await db().from("room_hosts").select("room_id").eq("room_id", r.id).maybeSingle();
      if (off) return;
      if (!role) {
        setError("This screen is for the host. Go to the start page to join and play, or open the host link from the Stage.");
        return;
      }
      setUserId(id);
      setNumber(mine);
      setRoom(r);
      if (r.thinning) setThinning(true);

      const refresh = async () => {
        const started = Date.now();
        const since = new Date(started - HERE_MS).toISOString();
        const [read, here, joined] = await Promise.all([
          loadDots(r.id),
          db().from("players").select("user_id", { count: "exact", head: true }).eq("room_id", r.id).gte("last_seen", since),
          joinRoom(code),
        ]);
        if (off) return;
        if (joined.room.thinning) setThinning(true);
        const all = read.filter((d) => !gone.current.has(d.id));
        // Keep a dot that arrived over the feed while this request was running.
        setDots((old) => {
          const ids = new Set(all.map((d) => d.id));
          return [...all, ...old.filter((d) => !ids.has(d.id) && (arrived.get(d.id) ?? 0) > started)];
        });
        setPeople(here.count ?? 0);
      };

      channel = db().channel(stageTopic(r.id), { config: { private: true } })
        .on("broadcast", { event: "dot-added" }, ({ payload }) => {
          const dot = payload as Dot;
          arrived.set(dot.id, Date.now());
          setDots((all) => (all.some((d) => d.id === dot.id) ? all : [...all, dot]));
        })
        .on("broadcast", { event: "dot-moved" }, ({ payload }) => {
          const dot = payload as Dot;
          if (Date.now() - (moved.current.get(dot.id) ?? 0) < 1500) return;
          setDots((all) => all.map((d) => (d.id === dot.id ? dot : d)));
        })
        .on("broadcast", { event: "dot-removed" }, ({ payload }) => {
          gone.current.add(payload.id);
          setDots((all) => all.filter((d) => d.id !== payload.id));
        })
        .on("broadcast", { event: "cleared" }, () => setDots([]))
        .subscribe((s) => {
          if (off) return;
          setOnline(s === "SUBSCRIBED");
          if (s === "SUBSCRIBED") refresh().catch(() => {});
        });
      timer = setInterval(() => refresh().catch(() => {}), 20_000);
    })().catch((e) => !off && setError(explain(e)));
    return () => {
      off = true;
      clearInterval(timer);
      if (channel) db().removeChannel(channel);
    };
  }, [code]);

  // A full room goes back to 50 dots, a few each second. The database picks which.
  const roomId = room?.id;
  const full = dots.length >= ROOM_DOTS;
  useEffect(() => {
    if (!roomId || (!full && !thinning)) return;
    const t = setInterval(async () => {
      const { data } = await db().rpc("thin_dots", { room: roomId });
      if (!data) return;
      (data.gone as string[]).forEach((id) => gone.current.add(id));
      setDots((all) => all.filter((d) => !gone.current.has(d.id)));
      setThinning(!data.done);
    }, 1000);
    return () => clearInterval(t);
  }, [roomId, full, thinning]);

  const setGenre = useCallback(async (vibe: string) => {
    if (!room) return;
    setRoom({ ...room, vibe });
    await db().from("rooms").update({ vibe }).eq("id", room.id);
  }, [room]);

  /** The host drags anyone's dot. Saved a few times a second, so the sound follows. */
  const saved = useRef(0);
  const move = useCallback(async (dot: Dot, x: number, y: number, done: boolean) => {
    const now = Date.now();
    moved.current.set(dot.id, now);
    setDots((all) => all.map((d) => (d.id === dot.id ? { ...d, x, y } : d)));
    if (!done && now - saved.current < 250) return;
    saved.current = now;
    await db().from("dots").update({ x, y }).eq("id", dot.id);
  }, []);

  const clear = useCallback(async () => {
    if (!room) return;
    setDots([]);
    await db().rpc("clear_board", { room: room.id });
    // Delete the recordings too, not just the dots that played them.
    const { data } = await db().from("clips").select("storage_path").eq("room_id", room.id);
    if (data?.length) await db().storage.from("voice-clips").remove(data.map((c) => c.storage_path));
  }, [room]);

  return { room, userId, number, dots, people, error, online, setGenre, move, clear };
}
