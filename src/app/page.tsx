"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback } from "react";
import { chance } from "@/audio/conductor";
import type { Dot } from "@/audio/types";
import { vibeOf } from "@/audio/vibes";
import { Field } from "@/board/Field";
import { Dancer } from "@/components/Dancer";
import { HomeLogo, XLink } from "@/components/Logo";
import { MAINTENANCE, showMaintenance } from "@/components/Maintenance";
import { useLiveSession } from "@/lib/useLiveSession";

/** A silent sample crowd, shown when nobody is playing. Same spots on every visit. */
const demo: Dot[] = Array.from({ length: 60 }, (_, i) => ({ id: `demo-${i}`, userId: "", x: chance(4, i * 2), y: chance(4, i * 2 + 1) }));

const STEPS = [
  { title: "Join", text: "Scan the QR code at the event, or join here. Everyone plays in the same room. No account and nothing to install." },
  { title: "Tap", text: "Put a dot anywhere. Left to right is when it plays, low to high is its pitch. The room holds 150 dots, shared by everyone in it, and you can drag yours around." },
  { title: "Sing", text: "Record two seconds of your voice. It gets tuned to the music and lands on the canvas, where everyone hears it." },
  { title: "Decide", text: "Nobody is in charge. Vote for a genre, and when half the room agrees, the music morphs into it. Clearing the canvas works the same way." },
];

const SUPABASE = [
  { tool: "Auth", text: "Anonymous sign-in. You scan, you're in, and your dots are still yours if you reload." },
  { tool: "Realtime", text: "Private Broadcast channels carry everyone's live cursors and tell the room when something changed." },
  { tool: "Postgres", text: "Holds the room, the dots and the clock of the song, so every device plays the same note at the same moment. A trigger splits the room's 150 dots between the people in it, replaces your oldest when you reach your share, thins a full room back to 50, and lets dots older than 2 minutes drift away until 25 are left." },
  { tool: "Row Level Security", text: "You can only move or remove your own dots, and nobody can change the room alone." },
  { tool: "Storage", text: "Keeps the sounds. Only people in the room can play them, and only while they are on the canvas." },
  { tool: "Database Functions", text: "Handle joining, count the votes, and show the live session on this page without signing in." },
];

export default function Home() {
  const router = useRouter();
  const live = useLiveSession();

  // One bar per pass, at the genre's own tempo.
  const bar = (60 / vibeOf(live?.vibe ?? "house").bpm) * 4000;
  const beam = useCallback(() => (performance.now() / bar) % 1, [bar]);
  // The tiger counts 16ths: sixteen to the bar, on the same clock as the beam.
  const tick = useCallback(() => (performance.now() / bar) * 16, [bar]);

  return (
    <main className="mx-auto max-w-7xl p-6 lg:p-12">
      <div className="grid gap-8 lg:min-h-[calc(100dvh-6rem)] lg:grid-cols-[5fr_6fr] lg:items-center lg:gap-16">
        <div>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <HomeLogo full className="-ml-1 text-xl" />
            <XLink />
          </div>
          <h1 className="mt-6 max-w-[12ch] text-5xl font-extrabold leading-[1.02] text-balance sm:text-6xl xl:text-7xl">A whole room, one tune</h1>
          <p className="mt-5 max-w-[44ch] text-lg text-muted">
            Everyone taps dots on their phone. Math and chords turn all of it into smooth background music, so nobody can hit a wrong note.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-3">
            {MAINTENANCE ? (
              // Crossed out while the room is paused. A tap brings the notice back.
              <button type="button" onClick={showMaintenance} aria-label="Join and play, paused while we do maintenance"
                className="btn btn-main relative min-h-14 cursor-not-allowed px-8 text-lg opacity-60 hover:bg-cream">
                <span className="line-through decoration-live decoration-[3px]">Join and play</span>
                <span className="absolute -top-2 -right-2 rotate-6 rounded-full bg-live px-2 py-0.5 text-xs font-bold text-ink">Paused</span>
              </button>
            ) : (
              <Link className="btn btn-main min-h-14 px-8 text-lg" href="/play">Join and play</Link>
            )}
            {!!live?.played && (
              <p className="text-muted"><strong className="text-2xl font-extrabold text-cream tabular-nums">{live.played.toLocaleString("en")}</strong> {live.played === 1 ? "person has" : "people have"} danced so far</p>
            )}
          </div>
          <p className="mt-8 text-muted">
            <a className="inline-flex min-h-11 items-center underline decoration-line underline-offset-4 hover:text-cream hover:decoration-cream" href="#supabase">Built with Supabase</a>
          </p>
        </div>

        <div className="order-first min-w-0 lg:order-none">
          <div className="mb-1 flex min-h-14 items-center gap-2.5" aria-live="polite">
            {live ? (
              <>
                <span className="size-3 shrink-0 rounded-full bg-live" />
                <p><strong>Playing now</strong> <span className="text-muted">{vibeOf(live.vibe).name}, {live.people} {live.people === 1 ? "person" : "people"}, {live.dots.length} {live.dots.length === 1 ? "dot" : "dots"}</span></p>
              </>
            ) : live === null && <p className="text-muted">Nobody has played yet. This is an example.</p>}
            {/* Dances to the beam, and harder the busier the room. */}
            <Dancer tick={tick} dots={live?.dots.length ?? 0} className="-mb-1 ml-auto w-16 shrink-0 self-end" />
          </div>
          <Field className="h-[42dvh] w-full overflow-hidden rounded-3xl lg:h-[72dvh]" dots={live ? live.dots : live === null ? demo : []} beam={beam}
            onTap={MAINTENANCE ? showMaintenance : live ? () => router.push("/play") : undefined}
            label={live ? `The live session, with ${live.dots.length} dots. Tap to join.` : "Example canvas with dots lighting up as a beam passes"} />
        </div>
      </div>

      <section className="mt-16 border-t border-line pt-12 lg:mt-8">
        <h2 className="text-3xl font-bold">How it works</h2>
        <ol className="mt-8 grid gap-8 sm:grid-cols-2 lg:grid-cols-4 lg:gap-10">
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

      <section id="supabase" className="mt-16 scroll-mt-6 border-t border-line pt-12">
        <h2 className="text-3xl font-bold">Built with <a className="text-pad underline decoration-2 underline-offset-4" href="https://supabase.com" target="_blank" rel="noreferrer">Supabase</a></h2>
        <p className="mt-3 max-w-[65ch] text-muted">Everything people share in a session runs on Supabase. The sound itself is made in your browser.</p>
        <dl className="mt-8 grid gap-x-12 gap-y-7 md:grid-cols-2">
          {SUPABASE.map(({ tool, text }) => (
            <div key={tool}>
              <dt className="text-xl font-bold">{tool}</dt>
              <dd className="mt-1.5 max-w-[52ch] text-muted">{text}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-10 pb-6 text-muted">
          See how it is made in the <a className="text-cream underline underline-offset-4" href="https://github.com/totomakes/backtunes" target="_blank" rel="noreferrer">code on GitHub</a>.
        </p>
      </section>

      <footer className="mt-4 flex flex-wrap items-center justify-between gap-4 border-t border-line pt-6 pb-4">
        <HomeLogo full />
        <p className="text-muted">Made by <a className="text-cream underline underline-offset-4" href="https://x.com/Totomakes" target="_blank" rel="noreferrer">@Totomakes</a> for Supabase Builder Day San Salvador</p>
      </footer>
    </main>
  );
}
