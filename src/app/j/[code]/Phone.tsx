"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { unpackDots } from "@/audio/field";
import { MAX_DOTS, type Dot } from "@/audio/types";
import { vibeOf } from "@/audio/vibes";
import { Field } from "@/board/Field";
import { explain, joinRoom, loadDots, playerColor, roomTopic, type Room, type Snapshot } from "@/lib/room";
import { db, ensureUser } from "@/lib/supabase";
import { useMyDots } from "@/lib/useMyDots";
import { useVoiceNote } from "@/lib/useVoiceNote";

const HEARTBEAT_MS = 40_000;

export function Phone({ code }: { code: string }) {
  const [room, setRoom] = useState<Room | null>(null);
  const [me, setMe] = useState<{ id: string; number: number } | null>(null);
  const [crowd, setCrowd] = useState<{ dots: Dot[]; at: number }>({ dots: [], at: 0 });
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { mine, setMine, add, remove, move, note, left, lastTap } = useMyDots(room?.id, me?.id);
  // A new voice note lands somewhere in the open middle, ready to be dragged.
  const voice = useVoiceNote(room?.id, me?.id, (clip) => void add(0.2 + Math.random() * 0.6, 0.3 + Math.random() * 0.4, clip));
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
          setSnap(s);
          setCrowd({ dots: unpackDots(s.d), at: Date.now() });
          clock.current = s.b ? { phase: s.b[0], lap: s.b[1] * 1000, at: performance.now() } : null;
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

  const beam = useCallback(() => {
    const c = clock.current;
    return c ? (c.phase + (performance.now() - c.at) / c.lap) % 1 : null;
  }, []);
  // The crowd picture includes this person's dots at lower precision. Leave those out.
  const others = useMemo(() => {
    const own = [...mine, ...left.filter((p) => p.at > crowd.at - 3000)];
    return crowd.dots.filter((d) => d.userId || !own.some((m) => Math.abs(m.x - d.x) < 0.008 && Math.abs(m.y - d.y) < 0.008));
  }, [crowd, mine, left]);

  if (error) {
    return (
      <main className="grid min-h-dvh place-content-center gap-5 p-6 text-center">
        <p className="max-w-sm text-xl">{error}</p>
        <button className="btn btn-main justify-self-center" onClick={() => location.reload()}>Try again</button>
      </main>
    );
  }
  if (!room || !me) return <main className="grid min-h-dvh place-content-center text-muted">Joining the room</main>;

  return (
    <main className="mx-auto flex h-dvh max-w-2xl flex-col">
      <header className="flex items-center gap-3 p-4">
        <span className="size-4 rounded-full" style={{ background: playerColor(me.number) }} />
        <h1 className="font-bold">Player {me.number}</h1>
        <p className="ml-auto text-muted">{vibeOf(snap?.v ?? room.vibe).name}{snap && `, ${snap.n} here`}</p>
      </header>
      <Field className="min-h-0 w-full flex-1" dots={others} mine={mine} beam={beam} onTap={add} onTapDot={remove} onMove={move}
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
