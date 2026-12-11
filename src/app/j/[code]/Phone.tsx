"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LANES, MAX_DOTS, type Dot } from "@/audio/types";
import { vibeOf } from "@/audio/vibes";
import { Board } from "@/board/Board";
import { cellOf, countCells, unpackCells, type Cells } from "@/board/cells";
import { explain, loadDots, playerColor, roomTopic, type Room, type Snapshot } from "@/lib/room";
import { db, ensureUser } from "@/lib/supabase";

/** Steps shown at once. Eight columns keep each cell big enough for a thumb. */
const PAGE = 8;
const HEARTBEAT_MS = 40_000;
const TAP_GAP_MS = 150;

export function Phone({ code }: { code: string }) {
  const [room, setRoom] = useState<Room | null>(null);
  const [me, setMe] = useState<{ id: string; number: number } | null>(null);
  const [mine, setMine] = useState<Dot[]>([]);
  const [crowd, setCrowd] = useState<Cells>([]);
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [page, setPage] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const clock = useRef<{ step: number; ms: number; at: number; steps: number } | null>(null);
  const lastTap = useRef(0);

  useEffect(() => {
    let off = false;
    let beat: ReturnType<typeof setInterval>;
    let channel: ReturnType<ReturnType<typeof db>["channel"]> | null = null;
    (async () => {
      const id = await ensureUser();
      const join = async () => {
        const { data, error } = await db().rpc("join_room", { room_code: code });
        if (error) throw error;
        return data[0] as { room: Room; player_number: number };
      };
      const joined = await join();
      if (off) return;
      setRoom(joined.room);
      setMe({ id, number: joined.player_number });
      const dots = await loadDots(joined.room.id);
      if (off) return;
      setMine(dots.filter((d) => d.userId === id));
      setCrowd(countCells(dots, joined.room.bars * 16));

      channel = db().channel(roomTopic(joined.room.id), { config: { private: true } })
        .on("broadcast", { event: "snapshot" }, ({ payload }) => {
          const s = payload as Snapshot;
          setSnap(s);
          setCrowd(unpackCells(s.c));
          clock.current = s.p ? { step: s.p[0], ms: s.p[1], at: performance.now(), steps: s.s } : null;
        })
        .subscribe();
      beat = setInterval(() => {
        join().then((j) => {
          if (off) return;
          setRoom(j.room);
          // The host may have cleared the board, so check what is still there.
          return db().from("dots").select("id").eq("room_id", j.room.id).eq("user_id", id).then(({ data }) => {
            if (data && !off) setMine((m) => m.filter((d) => data.some((x) => x.id === d.id) || Date.now() - lastTap.current < 5000));
          });
        }).catch((e) => {
          if (!off && String(e?.message).includes("REMOVED")) setError(explain(e));
        });
      }, HEARTBEAT_MS);
    })().catch((e) => !off && setError(explain(e)));
    return () => {
      off = true;
      clearInterval(beat);
      if (channel) db().removeChannel(channel);
    };
  }, [code]);

  const steps = snap?.s ?? (room?.bars ?? 1) * 16;
  const pages = steps / PAGE;
  const view = Math.min(page, pages - 1);
  const locked = snap?.l ?? room?.locked ?? false;
  const own = useMemo(() => new Set(mine.map((d) => cellOf(d.step % steps, d.row))), [mine, steps]);

  const playhead = useCallback(() => {
    const c = clock.current;
    if (!c) return null;
    return Math.floor(c.step + (performance.now() - c.at) / c.ms) % c.steps;
  }, []);

  const tap = async (step: number, row: number) => {
    if (!room || !me) return;
    if (locked) return setNote("The host has paused new dots.");
    if (Date.now() - lastTap.current < TAP_GAP_MS) return;
    lastTap.current = Date.now();
    setNote("");
    const before = mine;
    const there = mine.find((d) => d.step % steps === step && d.row === row);
    if (there) {
      setMine(mine.filter((d) => d !== there));
      const { error } = await db().from("dots").delete().eq("id", there.id);
      if (error) { setMine(before); setNote("That did not go through. Try again."); }
      return;
    }
    const dot: Dot = { id: crypto.randomUUID(), userId: me.id, step, row };
    const next = [...mine, dot];
    if (next.length > MAX_DOTS) setNote("Your oldest dot moved here.");
    setMine(next.slice(-MAX_DOTS));
    navigator.vibrate?.(10);
    const { error } = await db().from("dots").insert({ id: dot.id, room_id: room.id, step, row });
    if (error) {
      setMine((m) => m.filter((d) => d.id !== dot.id));
      setNote("That did not go through. Try again.");
    }
  };

  if (error) {
    return (
      <main className="grid min-h-dvh place-content-center gap-5 p-6 text-center">
        <p className="max-w-sm text-xl">{error}</p>
        <button className="btn btn-main justify-self-center" onClick={() => location.reload()}>Try again</button>
      </main>
    );
  }
  if (!room || !me) return <main className="grid min-h-dvh place-content-center text-muted">Joining the room</main>;

  const label = (i: number) => (pages === 2 ? ["First half", "Second half"][i] : `Part ${i + 1}`);

  return (
    <main className="mx-auto flex h-dvh max-w-lg flex-col gap-3 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <header className="flex items-center gap-3">
        <span className="size-4 rounded-full" style={{ background: playerColor(me.number) }} />
        <h1 className="font-bold">Player {me.number}</h1>
        <p className="ml-auto text-muted">{vibeOf(snap?.v ?? room.vibe).name}{snap && `, ${snap.n} here`}</p>
      </header>

      <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${pages}, 1fr)` }} role="tablist" aria-label="Part of the beat">
        {Array.from({ length: pages }, (_, i) => (
          <button key={i} role="tab" aria-selected={view === i} onClick={() => setPage(i)}
            className={`cursor-pointer rounded-xl border p-2 text-sm font-semibold ${view === i ? "border-cream" : "border-line text-muted"}`}>
            <Board className="pointer-events-none mb-1 h-9 w-full" cells={crowd} mine={own} steps={steps} from={i * PAGE} count={PAGE} playhead={playhead} label="" />
            {label(i)}
          </button>
        ))}
      </div>

      <div className="flex min-h-0 flex-1 gap-2">
        <div className="flex w-5 shrink-0 flex-col">
          {[...LANES].reverse().map((l) => (
            <span key={l.id} className="grid place-items-center text-sm font-semibold" style={{ flex: l.rows, color: `var(--color-${l.id})` }}>
              <span className="[writing-mode:vertical-rl] rotate-180">{l.label}</span>
            </span>
          ))}
        </div>
        <Board className="h-full min-w-0 flex-1" cells={crowd} mine={own} steps={steps} from={view * PAGE} count={PAGE} playhead={playhead} onTap={tap}
          label={`Board, ${label(view).toLowerCase()}. You have ${mine.length} of ${MAX_DOTS} dots.`} />
      </div>

      <footer className="min-h-12">
        <div className="flex items-center gap-1.5" aria-hidden>
          {Array.from({ length: MAX_DOTS }, (_, i) => (
            <span key={i} className={`h-2 flex-1 rounded-full ${i < mine.length ? "bg-cream" : "bg-line"}`} />
          ))}
        </div>
        <p className="mt-2 text-sm text-muted" role="status">
          {note || (locked ? "The host has paused new dots."
            : mine.length === 0 ? "Tap anywhere on the board. It always sounds right."
            : `${mine.length} of ${MAX_DOTS} dots. Tap one of yours to remove it.`)}
        </p>
      </footer>
    </main>
  );
}
