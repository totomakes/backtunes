"use client";

import { useRouter } from "next/navigation";
import { useState, useSyncExternalStore } from "react";
import { euclid } from "@/audio/scheduler";
import { Board } from "@/board/Board";
import { cellOf, type Cells } from "@/board/cells";
import { explain, type Room } from "@/lib/room";
import { db, ensureUser } from "@/lib/supabase";

/** A silent sample groove for the front page. */
const demo: Cells = (() => {
  const cells = new Array<number>(16 * 12).fill(0);
  [[0, 5, 2], [1, 2, 11], [3, 4, 0], [5, 5, 1], [6, 4, 3], [8, 3, 7], [9, 3, 4], [11, 5, 6]].forEach(([row, hits, shift]) =>
    euclid(16, hits, shift).forEach((on, s) => { if (on) cells[cellOf(s, row)] = 1 + ((s * 7 + row) % 5); }));
  return cells;
})();
const demoStep = () => Math.floor(performance.now() / 121) % 16;

export default function Home() {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Buttons do nothing until the page is interactive, so keep them disabled until then.
  const ready = useSyncExternalStore(() => () => {}, () => true, () => false);

  const create = async () => {
    setBusy(true);
    setError("");
    try {
      await ensureUser();
      const { data, error } = await db().rpc("create_room");
      if (error) throw error;
      router.push(`/stage/${(data as Room).code}`);
    } catch (e) {
      setError(explain(e));
      setBusy(false);
    }
  };

  return (
    <main className="mx-auto grid min-h-dvh max-w-7xl content-center gap-10 p-6 lg:grid-cols-[5fr_6fr] lg:items-center lg:gap-16 lg:p-12">
      <div>
        <p className="text-xl font-bold">BackTunes</p>
        <h1 className="mt-6 max-w-[12ch] text-5xl font-extrabold leading-[1.02] text-balance sm:text-6xl xl:text-7xl">A whole room, one tune</h1>
        <p className="mt-5 max-w-[44ch] text-lg text-muted">
          Everyone taps dots on their phone. Math and chords turn all of it into smooth background music, so nobody can hit a wrong note.
        </p>
        <button className="btn btn-main mt-8 min-h-14 px-8 text-lg" onClick={create} disabled={busy || !ready}>{busy ? "Starting" : "Start a room"}</button>
        <form className="mt-8 flex max-w-sm items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (code.length === 4) router.push(`/j/${code}`); }}>
          <label className="min-w-0 flex-1">
            <span className="mb-1.5 block text-muted">Joining? Enter the room code</span>
            <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4))}
              autoCapitalize="characters" autoComplete="off" spellCheck={false} placeholder="ABCD"
              className="h-12 w-full rounded-full border border-line bg-panel px-5 text-lg font-bold tracking-wide placeholder:text-muted/50" />
          </label>
          <button className="btn min-h-12" disabled={code.length !== 4}>Join</button>
        </form>
        {error && <p className="mt-4 text-live" role="alert">{error}</p>}
      </div>
      <Board className="h-[46dvh] w-full lg:h-[72dvh]" cells={demo} steps={16} playhead={demoStep} label="Example board with dots lighting up in time" />
    </main>
  );
}
