"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useState, useSyncExternalStore } from "react";
import { chance } from "@/audio/conductor";
import type { Dot } from "@/audio/types";
import { vibeOf } from "@/audio/vibes";
import { Field } from "@/board/Field";
import { HOSTED_KEY, explain, type Room } from "@/lib/room";
import { db, ensureUser } from "@/lib/supabase";
import { useLiveSession } from "@/lib/useLiveSession";

/** A silent sample crowd, shown when nobody is playing. Same spots on every visit. */
const demo: Dot[] = Array.from({ length: 60 }, (_, i) => ({ id: `demo-${i}`, userId: "", x: chance(4, i * 2), y: chance(4, i * 2 + 1) }));

const STEPS = [
  { title: "Join", text: "Scan the QR code at the event, or join the live session here. No account and nothing to install." },
  { title: "Tap", text: "Put a dot anywhere. Left to right is when it plays, low to high is its pitch. You get 10 dots, and you can drag them around." },
  { title: "Sing", text: "Record two seconds of your voice. It gets tuned to the music and lands on the canvas with everyone else's dots." },
];

export default function Home() {
  const router = useRouter();
  const live = useLiveSession();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Buttons do nothing until the page is interactive, so keep them disabled until then.
  const ready = useSyncExternalStore(() => () => {}, () => true, () => false);

  const hosted = useSyncExternalStore(() => () => {}, () => localStorage.getItem(HOSTED_KEY), () => null);

  // One bar per pass, at the genre's own tempo.
  const bar = (60 / vibeOf(live?.vibe ?? "house").bpm) * 4000;
  const moving = live ? live.playing : true;
  const beam = useCallback(() => (moving ? (performance.now() / bar) % 1 : null), [bar, moving]);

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

  // One room at a time: while one is open, the only ways in are joining it or, for its host,
  // going back to the Stage.
  const start = live ? hosted === live.code && (
    <Link className="btn min-h-14 px-8 text-lg" href={`/stage/${live.code}`}>Back to your Stage</Link>
  ) : (
    <button className="btn btn-main min-h-14 px-8 text-lg" onClick={create} disabled={busy || !ready || live === undefined}>
      {busy ? "Starting" : "Start a room"}
    </button>
  );

  return (
    <main className="mx-auto max-w-7xl p-6 lg:p-12">
      <div className="grid gap-8 lg:min-h-[calc(100dvh-6rem)] lg:grid-cols-[5fr_6fr] lg:items-center lg:gap-16">
        <div>
          <p className="text-xl font-bold">BackTunes</p>
          <h1 className="mt-6 max-w-[12ch] text-5xl font-extrabold leading-[1.02] text-balance sm:text-6xl xl:text-7xl">A whole room, one tune</h1>
          <p className="mt-5 max-w-[44ch] text-lg text-muted">
            Everyone taps dots on their phone. Math and chords turn all of it into smooth background music, so nobody can hit a wrong note.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            {live && <Link className="btn btn-main min-h-14 px-8 text-lg" href={`/j/${live.code}`}>Join and play</Link>}
            {start}
          </div>
          <form className="mt-8 flex max-w-sm items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (code.length === 4) router.push(`/j/${code}`); }}>
            <label className="min-w-0 flex-1">
              <span className="mb-1.5 block text-muted">Have a room code?</span>
              <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4))}
                autoCapitalize="characters" autoComplete="off" spellCheck={false} placeholder="ABCD"
                className="h-12 w-full rounded-full border border-line bg-panel px-5 text-lg font-bold tracking-wide placeholder:text-muted/50" />
            </label>
            <button className="btn min-h-12" disabled={code.length !== 4}>Join</button>
          </form>
          {error && <p className="mt-4 text-live" role="alert">{error}</p>}
        </div>

        <div className="order-first lg:order-none">
          <div className="mb-3 flex min-h-7 items-center gap-2.5" aria-live="polite">
            {live ? (
              <>
                <span className={`size-3 shrink-0 rounded-full ${live.playing ? "bg-live" : "bg-muted"}`} />
                <p><strong>{live.playing ? "Playing now" : "Room open, music starts soon"}</strong> <span className="text-muted">{vibeOf(live.vibe).name}, {live.people} {live.people === 1 ? "person" : "people"}, {live.dots.length} {live.dots.length === 1 ? "dot" : "dots"}</span></p>
              </>
            ) : live === null && <p className="text-muted">Nobody is playing right now. This is an example.</p>}
          </div>
          <Field className="h-[42dvh] w-full overflow-hidden rounded-3xl lg:h-[72dvh]" dots={live ? live.dots : live === null ? demo : []} beam={beam}
            onTap={live ? () => router.push(`/j/${live.code}`) : undefined}
            label={live ? `The live session, with ${live.dots.length} dots. Tap to join.` : "Example canvas with dots lighting up as a beam passes"} />
        </div>
      </div>

      <section className="mt-16 border-t border-line pt-12 lg:mt-8">
        <h2 className="text-3xl font-bold">How it works</h2>
        <ol className="mt-8 grid gap-8 md:grid-cols-3 md:gap-12">
          {STEPS.map((s, i) => (
            <li key={s.title}>
              <h3 className="text-xl font-bold"><span className="mr-2 text-muted">{i + 1}</span>{s.title}</h3>
              <p className="mt-2 max-w-[38ch] text-muted">{s.text}</p>
            </li>
          ))}
        </ol>
        <h3 className="mt-12 text-xl font-bold">Why it never sounds like a mess</h3>
        <p className="mt-2 max-w-[65ch] text-muted">
          Your dot marks a place, not a note. The app picks the note from the chord playing at that moment, pulls it onto the beat, and lets
          crowded spots take turns. So 70 people can tap at random, and it still comes out as one song.
        </p>
      </section>
    </main>
  );
}
