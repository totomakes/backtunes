"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { unpackDots } from "@/audio/field";
import { MAX_DOTS, type Dot } from "@/audio/types";
import { vibeOf } from "@/audio/vibes";
import { Field } from "@/board/Field";
import { Dancer } from "@/components/Dancer";
import { InviteSheet, ShareButton, TigerQr } from "@/components/Invite";
import { unpack, useCursorSender, type Cursor, type PackedCursor } from "@/lib/cursors";
import { explain, joinRoom, loadDots, playerColor, roomTopic, type Room, type Snapshot } from "@/lib/room";
import { db, ensureUser } from "@/lib/supabase";
import { useListen } from "@/lib/useListen";
import { useMyDots } from "@/lib/useMyDots";
import { usePeers } from "@/lib/usePeers";
import { useVoiceNote } from "@/lib/useVoiceNote";

const HEARTBEAT_MS = 40_000;

export function Phone({ code }: { code: string }) {
  const [room, setRoom] = useState<Room | null>(null);
  const [me, setMe] = useState<{ id: string; number: number } | null>(null);
  const [crowd, setCrowd] = useState<{ dots: Dot[]; at: number }>({ dots: [], at: 0 });
  const [news, setNews] = useState<{ data: Snapshot; at: number } | null>(null);
  const snap = news?.data;
  const limit = snap?.m ?? MAX_DOTS;
  const [error, setError] = useState<string | null>(null);
  const { mine, setMine, add, remove, move, note, setNote, left, lastTap } = useMyDots(room?.id, me?.id, limit);
  const pointers = useRef<Cursor[]>([]);
  const clock = useRef<{ phase: number; lap: number; at: number } | null>(null);
  /** Shows a picture of the room, from the Stage or, without one, from this device itself. */
  const show = useCallback((s: Snapshot) => {
    const at = Date.now();
    setNews({ data: s, at });
    setCrowd({ dots: unpackDots(s.d), at });
    clock.current = s.b ? { phase: s.b[0], lap: s.b[1] * 1000, at: performance.now() } : null;
  }, []);
  const { heardStage, peers, peerCursors } = usePeers(room, me?.number, show);
  const point = useCursorSender(room?.id, me?.number, snap?.n ?? 1, peers);

  const latestMine = useRef(mine);
  useEffect(() => { latestMine.current = mine; }, [mine]);

  useEffect(() => {
    let off = false;
    let checked = 0;
    let beat: ReturnType<typeof setInterval>;
    let channel: ReturnType<ReturnType<typeof db>["channel"]> | null = null;
    (async () => {
      const id = await ensureUser();
      const joined = await joinRoom(code);
      const all = await loadDots(joined.room.id);
      if (off) return;
      setRoom(joined.room);
      setMe({ id, number: joined.number });
      setMine(all.filter((d) => d.userId === id));
      setCrowd({ dots: all.filter((d) => d.userId !== id), at: Date.now() });

      // A full room thins out and the host can clear it, so check which of these dots are still there.
      const recount = async () => {
        checked = Date.now();
        const { data } = await db().from("dots").select("id").eq("room_id", joined.room.id).eq("user_id", id);
        if (!data || off || Date.now() - lastTap.current < 5000) return;
        const still = new Set((data as { id: string }[]).map((d) => d.id));
        if (latestMine.current.every((d) => still.has(d.id))) return;
        setMine((m) => m.filter((d) => still.has(d.id)));
        setNote("Your older dots made room for new ones. Tap to add more.");
      };

      channel = db().channel(roomTopic(joined.room.id), { config: { private: true } })
        .on("broadcast", { event: "snapshot" }, ({ payload }) => {
          const s = payload as Snapshot;
          heardStage(s.v);
          show(s);
          const seen = unpackDots(s.d);
          const missing = latestMine.current.some((m) => !seen.some((d) => Math.abs(m.x - d.x) < 0.012 && Math.abs(m.y - d.y) < 0.012));
          if (missing && Date.now() - Math.max(checked, lastTap.current) > 5000) void recount();
        })
        .on("broadcast", { event: "moved" }, ({ payload }) => {
          // The host moved one of this person's dots.
          setMine((m) => m.map((d) => (d.id === payload.id ? { ...d, x: payload.x, y: payload.y } : d)));
        })
        .on("broadcast", { event: "cursors" }, ({ payload }) => {
          const at = Date.now();
          pointers.current = (payload.c as PackedCursor[]).filter(([n]) => n !== joined.number).map((c) => unpack(c, at));
        })
        .subscribe();
      beat = setInterval(async () => {
        try {
          await joinRoom(code);
          await recount();
        } catch (e) {
          if (!off && String((e as Error)?.message).includes("REMOVED")) setError(explain(e));
        }
      }, HEARTBEAT_MS);
    })().catch((e) => !off && setError(explain(e)));
    return () => {
      off = true;
      clearInterval(beat);
      if (channel) db().removeChannel(channel);
    };
  }, [code, setMine, setNote, lastTap, heardStage, show]);

  const otherPointers = useCallback(() => [...pointers.current, ...peerCursors()], [peerCursors]);
  // The crowd picture includes this person's dots at lower precision. Leave those out.
  const others = useMemo(() => {
    const own = [...mine, ...left.filter((p) => p.at > crowd.at - 3000)];
    return crowd.dots.filter((d) => d.userId || !own.some((m) => Math.abs(m.x - d.x) < 0.008 && Math.abs(m.y - d.y) < 0.008));
  }, [crowd, mine, left]);

  const everyone = useMemo(() => [...others, ...mine], [others, mine]);
  const listen = useListen(news, everyone, room?.vibe);
  const { position } = listen;
  const beam = useCallback(() => {
    const c = clock.current;
    return c ? (c.phase + (performance.now() - c.at) / c.lap) % 1 : position()?.phase ?? null;
  }, [position]);
  // The tiger dances to what this device plays. While muted, it follows the Stage.
  const tick = useCallback(() => {
    const here = position();
    if (here) return here.tick;
    return news?.data.k ? news.data.k[1] + (Date.now() - news.at) / 1000 / (15 / vibeOf(news.data.v).bpm) : null;
  }, [position, news]);
  const [inviting, setInviting] = useState(false);
  const closeInvite = useCallback(() => setInviting(false), []);
  const origin = useSyncExternalStore(() => () => {}, () => location.origin, () => "");
  // A new voice note lands just ahead of the beam, so it is heard almost at once. Sung notes go
  // to the melody, claps and beatbox to the sparkle. From there it can be dragged anywhere.
  const voice = useVoiceNote(room?.id, me?.id, (clip, melodic) => {
    const ahead = ((beam() ?? Math.random()) + 0.15) % 1;
    void add(Math.min(0.95, Math.max(0.05, ahead)), melodic ? 0.34 + Math.random() * 0.16 : 0.14, clip);
  });

  if (error) {
    return (
      <main className="grid min-h-dvh place-content-center gap-5 p-6 text-center">
        <p className="max-w-sm text-xl">{error}</p>
        <div className="flex flex-wrap justify-center gap-2">
          <Link className="btn btn-main" href="/">Go to the start page</Link>
          <button className="btn" onClick={() => location.reload()}>Try again</button>
        </div>
      </main>
    );
  }
  if (!room || !me) return <main className="grid min-h-dvh place-content-center text-muted">Joining the room</main>;

  const link = `${origin}/j/${room.code}`;
  const color = playerColor(me.number);
  const dotCount = Math.max(snap?.t ?? everyone.length, mine.length);

  return (
    <main className="relative grid h-dvh grid-cols-1 grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden md:grid-cols-[minmax(0,1fr)_clamp(12rem,22vw,22rem)] md:grid-rows-[minmax(0,1fr)_auto]">
      {listen.needsTap && (
        // The tap itself turns the sound on (useListen hears every tap). This stops it from also placing a dot.
        <button className="absolute inset-0 z-20 grid cursor-pointer place-items-center bg-ink/80">
          <span className="btn btn-main pointer-events-none min-h-16 px-10 text-xl">Tap to join the music</span>
        </button>
      )}
      {inviting && <InviteSheet link={link} tick={tick} onClose={closeInvite} />}
      <header className="flex items-center gap-3 px-3 pt-2 md:hidden">
        <span className="size-4 shrink-0 rounded-full" style={{ background: color }} />
        <div className="min-w-0 py-2">
          <h1 className="font-bold whitespace-nowrap">Player {me.number}</h1>
          <p className="truncate text-sm text-muted">{snap ? `${snap.n} here, ${dotCount} ${dotCount === 1 ? "dot" : "dots"}` : "You are in"}</p>
        </div>
        {/* Stands on the edge of the field. */}
        <Dancer tick={tick} className="ml-auto w-14 shrink-0 self-end" />
        <button className="btn shrink-0 px-4" onClick={() => setInviting(true)}>Invite</button>
      </header>
      <div className="relative min-h-0 min-w-0">
        <Field className="absolute inset-0 size-full" dots={others} mine={mine} beam={beam} cursors={otherPointers} onCursor={point} onTap={add} onTapDot={remove} onMove={move}
          label={`Open field. You have ${mine.length} of ${limit} dots. Tap anywhere to add one.`} />
        {/* The host picks the genre. Guests see it change. */}
        <p aria-live="polite" className="pointer-events-none absolute right-[4.5rem] top-3 flex h-12 items-center rounded-full border border-line bg-ink/70 px-5 font-bold">
          <span className="sr-only">Genre: </span>{vibeOf(snap?.v ?? room.vibe).name}
        </p>
        <button data-mute onClick={listen.toggleMute} aria-pressed={listen.muted} aria-label={listen.muted ? "Turn sound on" : "Mute"}
          className="absolute right-3 top-3 grid size-12 cursor-pointer place-items-center rounded-full border border-line bg-ink/70 text-cream">
          <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" fill="currentColor" />
            {listen.muted ? <path d="m16 9.5 5 5m0-5-5 5" /> : <path d="M15.5 9a4.2 4.2 0 0 1 0 6M18.5 6.5a7.8 7.8 0 0 1 0 11" />}
          </svg>
        </button>
      </div>
      {/* On a computer, the same side panel as the Stage. */}
      <aside className="hidden min-h-0 flex-col justify-center-safe gap-4 overflow-y-auto p-6 md:flex">
        <div className="shrink-0"><TigerQr link={link} tick={tick} /></div>
        <div>
          <p className="text-[clamp(1.5rem,2.6vw,2.5rem)] leading-tight font-extrabold text-balance">Scan to play</p>
          <p className="mt-1 break-words text-muted">or share the link with anyone</p>
          {snap && <p className="mt-1"><strong>{snap.n}</strong> {snap.n === 1 ? "person" : "people"}, <strong>{dotCount}</strong> {dotCount === 1 ? "dot" : "dots"}</p>}
        </div>
        <ShareButton link={link} className="w-full shrink-0" />
      </aside>
      <footer className="p-4 pb-[max(1rem,env(safe-area-inset-bottom))] md:col-span-2 md:flex md:items-center md:gap-6 md:px-6">
        <p className="hidden shrink-0 items-center gap-3 font-bold md:flex"><span className="size-4 rounded-full" style={{ background: color }} />Player {me.number}</p>
        <div className="flex items-center gap-1.5 md:w-48" aria-hidden>
          {Array.from({ length: Math.max(limit, mine.length) }, (_, i) => (
            <span key={i} className={`h-2 flex-1 rounded-full ${i < mine.length ? "bg-cream" : "bg-line"}`} />
          ))}
        </div>
        <p className="mt-3 min-h-10 text-sm text-muted md:m-0 md:grid md:min-w-0 md:flex-1 md:content-center" role="status">
          {voice.note || note || (mine.length === 0 ? "Tap anywhere. Left to right is time, low to high is pitch. Stack dots for a chord."
            : `${mine.length} of ${limit} dots. Drag yours to move them, tap one to remove it.`)}
        </p>
        <button className={`btn mt-2 w-full md:m-0 md:w-auto md:shrink-0 ${voice.state === "recording" ? "btn-live" : ""}`} disabled={voice.state === "working" || voice.state === "asking"}
          onClick={voice.state === "recording" ? voice.stop : async () => {
            // The phone must not record its own music.
            listen.hold();
            await voice.record();
            listen.release();
          }}>
          {{ idle: "Record your voice", asking: "Tap Allow to use the microphone", recording: "Recording. Tap to stop", working: "Tuning your voice" }[voice.state]}
        </button>
      </footer>
    </main>
  );
}
