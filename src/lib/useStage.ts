"use client";

import { useCallback, useEffect, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import type { Dot } from "@/audio/types";
import { db, ensureUser } from "./supabase";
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
  const [online, setOnline] = useState(true);

  useEffect(() => {
    let off = false;
    let timer: ReturnType<typeof setInterval>;
    let channel: RealtimeChannel | null = null;
    const arrived = new Map<string, number>();
    (async () => {
      const id = await ensureUser();
      // The host plays too, so the Stage joins like everyone else.
      const { room: r, number: mine } = await joinRoom(code);
      const { data: role } = await db().from("room_hosts").select("room_id").eq("room_id", r.id).maybeSingle();
      if (off) return;
      if (!role) {
        setError("This screen belongs to the person who started the room. Start your own room, or join with the code.");
        return;
      }
      setUserId(id);
      setNumber(mine);
      setRoom(r);

      const refresh = async () => {
        const started = Date.now();
        const since = new Date(started - HERE_MS).toISOString();
        const [all, here] = await Promise.all([
          loadDots(r.id),
          db().from("players").select("user_id", { count: "exact", head: true }).eq("room_id", r.id).gte("last_seen", since),
          joinRoom(code),
        ]);
        if (off) return;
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
          setDots((all) => all.map((d) => (d.id === dot.id ? dot : d)));
        })
        .on("broadcast", { event: "dot-removed" }, ({ payload }) => setDots((all) => all.filter((d) => d.id !== payload.id)))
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

  const setGenre = useCallback(async (vibe: string) => {
    if (!room) return;
    setRoom({ ...room, vibe });
    await db().from("rooms").update({ vibe }).eq("id", room.id);
  }, [room]);

  const clear = useCallback(async () => {
    if (!room) return;
    setDots([]);
    await db().rpc("clear_board", { room: room.id });
    // Delete the recordings too, not just the dots that played them.
    const { data } = await db().from("clips").select("storage_path").eq("room_id", room.id);
    if (data?.length) await db().storage.from("voice-clips").remove(data.map((c) => c.storage_path));
  }, [room]);

  return { room, userId, number, dots, people, error, online, setGenre, clear };
}
