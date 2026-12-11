"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { unpackDots } from "@/audio/field";
import { MAX_DOTS, type Dot } from "@/audio/types";
import { vibeOf } from "@/audio/vibes";
import { Field } from "@/board/Field";
import { unpack, useCursorSender, type Cursor, type PackedCursor } from "@/lib/cursors";
import { explain, joinRoom, loadDots, playerColor, roomTopic, type Room, type Snapshot } from "@/lib/room";
import { db, ensureUser } from "@/lib/supabase";
import { useListen } from "@/lib/useListen";
import { useMyDots } from "@/lib/useMyDots";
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
  const point = useCursorSender(room?.id, me?.number, snap?.n ?? 1);
  const clock = useRef<{ phase: number; lap: number; at: number } | null>(null);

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
          setNews({ data: s, at: Date.now() });
          const seen = unpackDots(s.d);
          setCrowd({ dots: seen, at: Date.now() });
          const missing = latestMine.current.some((m) => !seen.some((d) => Math.abs(m.x - d.x) < 0.012 && Math.abs(m.y - d.y) < 0.012));
          if (missing && Date.now() - Math.max(checked, lastTap.current) > 5000) void recount();
          clock.current = s.b ? { phase: s.b[0], lap: s.b[1] * 1000, at: performance.now() } : null;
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
  }, [code, setMine, setNote, lastTap]);

  const otherPointers = useCallback(() => pointers.current, []);
  const beam = useCallback(() => {
    const c = clock.current;
    return c ? (c.phase + (performance.now() - c.at) / c.lap) % 1 : null;
  }, []);
  // A new voice note lands just ahead of the beam, so it is heard almost at once. Sung notes go
  // to the melody, claps and beatbox to the sparkle. From there it can be dragged anywhere.
  const voice = useVoiceNote(room?.id, me?.id, (clip, melodic) => {
    const ahead = ((beam() ?? Math.random()) + 0.15) % 1;
    void add(Math.min(0.95, Math.max(0.05, ahead)), melodic ? 0.34 + Math.random() * 0.16 : 0.14, clip);
  });

  // The crowd picture includes this person's dots at lower precision. Leave those out.
  const others = useMemo(() => {
    const own = [...mine, ...left.filter((p) => p.at > crowd.at - 3000)];
    return crowd.dots.filter((d) => d.userId || !own.some((m) => Math.abs(m.x - d.x) < 0.008 && Math.abs(m.y - d.y) < 0.008));
  }, [crowd, mine, left]);

  const everyone = useMemo(() => [...others, ...mine], [others, mine]);
  const listen = useListen(news, everyone);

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

  return (
    <main className="mx-auto flex h-dvh max-w-2xl flex-col">
      <header className="flex items-center gap-3 p-3">
        <span className="size-4 shrink-0 rounded-full" style={{ background: playerColor(me.number) }} />
        <h1 className="font-bold whitespace-nowrap">Player {me.number}</h1>
        <p className="ml-auto min-w-0 truncate text-sm text-muted">{vibeOf(snap?.v ?? room.vibe).name}{snap && `, ${snap.n} here`}</p>
      </header>
      <div className="relative min-h-0 flex-1">
        <Field className="absolute inset-0 size-full" dots={others} mine={mine} beam={beam} cursors={otherPointers} onCursor={point} onTap={add} onTapDot={remove} onMove={move}
          label={`Open field. You have ${mine.length} of ${limit} dots. Tap anywhere to add one.`} />
        <button data-mute onClick={listen.toggleMute} aria-pressed={listen.muted} aria-label={listen.muted ? "Turn sound on" : "Mute"}
          className="absolute right-3 top-3 grid size-12 cursor-pointer place-items-center rounded-full border border-line bg-ink/70 text-cream">
          <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" fill="currentColor" />
            {listen.muted ? <path d="m16 9.5 5 5m0-5-5 5" /> : <path d="M15.5 9a4.2 4.2 0 0 1 0 6M18.5 6.5a7.8 7.8 0 0 1 0 11" />}
          </svg>
        </button>
      </div>
      <footer className="p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <div className="flex items-center gap-1.5" aria-hidden>
          {Array.from({ length: Math.max(limit, mine.length) }, (_, i) => (
            <span key={i} className={`h-2 flex-1 rounded-full ${i < mine.length ? "bg-cream" : "bg-line"}`} />
          ))}
        </div>
        <div className="mt-3 flex gap-2">
          <button className={`btn flex-1 ${voice.state === "recording" ? "btn-live" : ""}`} disabled={voice.state === "working" || voice.state === "asking"}
            onClick={voice.state === "recording" ? voice.stop : async () => {
              // The phone must not record its own music.
              listen.hold();
              await voice.record();
              listen.release();
            }}>
            {{ idle: "Record your voice", asking: "Tap Allow to use the microphone", recording: "Recording. Tap to stop", working: "Tuning your voice" }[voice.state]}
          </button>
        </div>
        <p className="mt-3 min-h-10 text-sm text-muted" role="status">
          {voice.note || note || (mine.length === 0 ? "Tap anywhere. Left to right is time, low to high is pitch. Stack dots for a chord."
            : `${mine.length} of ${limit} dots. Drag yours to move them, tap one to remove it.`)}
        </p>
      </footer>
    </main>
  );
}
