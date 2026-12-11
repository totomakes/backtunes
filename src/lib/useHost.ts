"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import type { Dot } from "@/audio/types";
import { db, ensureUser } from "./supabase";
import { explain, loadDots, loadRoom, stageTopic, type Command, type Player, type Room, type RoomPatch, type StageStatus } from "./room";

/** Counted as "here" if the phone checked in during this window. */
const HERE_MS = 100_000;

/**
 * Live room state for host devices (the Stage and the host's phone).
 * Listens to the Stage feed, and re-reads everything on each reconnect and every 20 seconds,
 * so a dropped message can never leave the board wrong for long.
 */
export function useHost(code: string, key?: string | null) {
  const [room, setRoom] = useState<Room | null>(null);
  const [dots, setDots] = useState<Dot[]>([]);
  const [players, setPlayers] = useState<Player[]>([]);
  const [now, setNow] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [online, setOnline] = useState(false);
  const [status, setStatus] = useState<StageStatus | null>(null);
  const channel = useRef<RealtimeChannel | null>(null);
  const onCommandRef = useRef<(c: Command) => void>(() => {});

  useEffect(() => {
    let off = false;
    let timer: ReturnType<typeof setInterval>;
    (async () => {
      await ensureUser();
      if (key) {
        const { error } = await db().rpc("claim_host", { room_code: code, key });
        if (error) throw error;
      }
      const r = await loadRoom(code);
      if (off) return;
      const { data: role } = r ? await db().from("room_hosts").select("room_id").eq("room_id", r.id).maybeSingle() : { data: null };
      if (off) return;
      if (!r || !role) {
        setError("This screen belongs to the host. Start your own room, or open the host link from the Stage.");
        return;
      }
      setRoom(r);

      const refresh = async () => {
        const started = Date.now();
        const [d, p, fresh] = await Promise.all([
          loadDots(r.id),
          db().from("players").select("user_id,number,last_seen,banned").eq("room_id", r.id).order("number"),
          loadRoom(code),
        ]);
        if (off) return;
        // Keep a dot that arrived over the feed while this request was running.
        setDots((old) => {
          const ids = new Set(d.map((x) => x.id));
          return [...d, ...old.filter((o) => !ids.has(o.id) && (arrived.get(o.id) ?? 0) > started)];
        });
        if (p.data) setPlayers(p.data as Player[]);
        if (fresh) setRoom(fresh);
        setNow(Date.now());
      };
      const arrived = new Map<string, number>();

      channel.current = db().channel(stageTopic(r.id), { config: { private: true } })
        .on("broadcast", { event: "dot-added" }, ({ payload }) => {
          const dot = payload as Dot;
          arrived.set(dot.id, Date.now());
          setDots((all) => (all.some((x) => x.id === dot.id) ? all : [...all, dot]));
        })
        .on("broadcast", { event: "dot-removed" }, ({ payload }) => setDots((all) => all.filter((d) => d.id !== payload.id)))
        .on("broadcast", { event: "cleared" }, () => setDots([]))
        .on("broadcast", { event: "room" }, ({ payload }) => setRoom(payload as Room))
        .on("broadcast", { event: "command" }, ({ payload }) => onCommandRef.current(payload as Command))
        .on("broadcast", { event: "status" }, ({ payload }) => setStatus(payload as StageStatus))
        .subscribe((s) => {
          if (off) return;
          setOnline(s === "SUBSCRIBED");
          if (s === "SUBSCRIBED") refresh().catch(() => {});
        });
      timer = setInterval(() => refresh().catch(() => {}), 20_000);
      await refresh();
    })().catch((e) => !off && setError(explain(e)));
    return () => {
      off = true;
      clearInterval(timer);
      if (channel.current) db().removeChannel(channel.current);
    };
  }, [code, key]);

  const patch = useCallback(async (p: RoomPatch) => {
    if (!room) return;
    setRoom({ ...room, ...p });
    const { error } = await db().from("rooms").update(p).eq("id", room.id);
    if (error) setRoom(room);
  }, [room]);

  const clear = useCallback(async () => {
    if (!room) return;
    setDots([]);
    await db().rpc("clear_board", { room: room.id });
    // Delete the recordings too, not just the dots that played them.
    const { data } = await db().from("clips").select("storage_path").eq("room_id", room.id);
    if (data?.length) await db().storage.from("voice-clips").remove(data.map((c) => c.storage_path));
  }, [room]);

  const ban = useCallback(async (userId: string, on: boolean) => {
    if (!room) return;
    setPlayers((all) => all.map((p) => (p.user_id === userId ? { ...p, banned: on } : p)));
    await db().rpc("set_banned", { room: room.id, player: userId, ban: on });
  }, [room]);

  const say = useCallback((event: "command" | "status", payload: Command | StageStatus) => {
    channel.current?.send({ type: "broadcast", event, payload });
  }, []);

  const here = useMemo(
    () => players.filter((p) => p.banned || now - Date.parse(p.last_seen) < HERE_MS),
    [players, now],
  );
  const people = here.filter((p) => !p.banned).length;
  const dotCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const d of dots) m.set(d.userId, (m.get(d.userId) ?? 0) + 1);
    return m;
  }, [dots]);

  return { room, dots, players: here, people, dotCounts, error, online, status, patch, clear, ban, say, onCommandRef };
}
