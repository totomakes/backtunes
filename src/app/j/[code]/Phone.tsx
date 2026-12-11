"use client";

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
  const [choosing, setChoosing] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { mine, setMine, add, remove, move, note, left, lastTap } = useMyDots(room?.id, me?.id);
  const pointers = useRef<Cursor[]>([]);
  const point = useCursorSender(room?.id, me?.number, snap?.n ?? 1);
  const clock = useRef<{ phase: number; lap: number; at: number } | null>(null);

  useEffect(() => {
    let off = false;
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

      channel = db().channel(roomTopic(joined.room.id), { config: { private: true } })
        .on("broadcast", { event: "snapshot" }, ({ payload }) => {
          const s = payload as Snapshot;
          setNews({ data: s, at: Date.now() });
          setCrowd({ dots: unpackDots(s.d), at: Date.now() });
          clock.current = s.b ? { phase: s.b[0], lap: s.b[1] * 1000, at: performance.now() } : null;
        })
        .on("broadcast", { event: "cursors" }, ({ payload }) => {
          const at = Date.now();
          pointers.current = (payload.c as PackedCursor[]).filter(([n]) => n !== joined.number).map((c) => unpack(c, at));
        })
        .subscribe();
      beat = setInterval(async () => {
        try {
          await joinRoom(code);
          // The host may have cleared the field, so check what is still there.
          const { data } = await db().from("dots").select("id").eq("room_id", joined.room.id).eq("user_id", id);
          if (data && !off && Date.now() - lastTap.current > 5000) setMine((m) => m.filter((d) => data.some((x) => x.id === d.id)));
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
  }, [code, setMine, lastTap]);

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
        <button className="btn btn-main justify-self-center" onClick={() => location.reload()}>Try again</button>
      </main>
    );
  }
  if (!room || !me) return <main className="grid min-h-dvh place-content-center text-muted">Joining the room</main>;

  if (choosing) {
    return (
      <main className="mx-auto grid min-h-dvh max-w-sm content-center gap-3 p-6">
        <h1 className="text-4xl font-extrabold text-balance">You are player {me.number}</h1>
        <p className="mb-5 text-lg text-muted">Tap dots, and the whole room turns into one tune.</p>
        <button className="btn btn-main min-h-14 text-lg" disabled={!listen.ready} onClick={() => { listen.turnOn(); setChoosing(false); }}>Play sound on this phone</button>
        <button className="btn min-h-14 text-lg" onClick={() => setChoosing(false)}>Use the room speakers</button>
        <p className="mt-2 text-sm text-muted">Playing on your phone? Headphones sound best.</p>
      </main>
    );
  }

  return (
    <main className="mx-auto flex h-dvh max-w-2xl flex-col">
      <header className="flex items-center gap-3 p-3">
        <span className="size-4 shrink-0 rounded-full" style={{ background: playerColor(me.number) }} />
        <h1 className="font-bold whitespace-nowrap">Player {me.number}</h1>
        <p className="ml-auto min-w-0 truncate text-sm text-muted">{vibeOf(snap?.v ?? room.vibe).name}{snap && `, ${snap.n} here`}</p>
        <button className={`btn shrink-0 px-4 text-sm whitespace-nowrap ${listen.on ? "btn-on" : "text-muted"}`} aria-pressed={listen.on} disabled={!listen.ready}
          onClick={listen.on ? listen.turnOff : listen.turnOn}>{listen.on ? "Sound on" : "Sound off"}</button>
      </header>
      <Field className="min-h-0 w-full flex-1" dots={others} mine={mine} beam={beam} cursors={otherPointers} onCursor={point} onTap={add} onTapDot={remove} onMove={move}
        label={`Open field. You have ${mine.length} of ${MAX_DOTS} dots. Tap anywhere to add one.`} />
      <footer className="p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <div className="flex items-center gap-1.5" aria-hidden>
          {Array.from({ length: MAX_DOTS }, (_, i) => (
            <span key={i} className={`h-2 flex-1 rounded-full ${i < mine.length ? "bg-cream" : "bg-line"}`} />
          ))}
        </div>
        <div className="mt-3 flex gap-2">
          <button className={`btn flex-1 ${voice.state === "recording" ? "btn-live" : ""}`} disabled={voice.state === "working"}
            onClick={voice.state === "recording" ? voice.stop : voice.record}>
            {{ idle: "Record your voice", recording: "Recording. Tap to stop", working: "Tuning your voice" }[voice.state]}
          </button>
        </div>
        <p className="mt-3 min-h-10 text-sm text-muted" role="status">
          {voice.note || note || (mine.length === 0 ? "Tap anywhere. Left to right is time, low to high is pitch. Stack dots for a chord."
            : `${mine.length} of ${MAX_DOTS} dots. Drag yours to move them, tap one to remove it.`)}
        </p>
      </footer>
    </main>
  );
}
