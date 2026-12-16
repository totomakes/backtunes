"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { TakeProgress } from "@/audio/engine";
import { STARTERS } from "@/audio/scheduler";
import { phaseAt } from "@/audio/song";
import { MAX_DOTS } from "@/audio/types";

/** Up to this share, each dot gets its own mark. Beyond it, one bar fills up. */
const MARKS = 12;
import { vibeOf } from "@/audio/vibes";
import { Field } from "@/board/Field";
import { ClearVote, GenreVote, Tally } from "@/components/Ballot";
import { Console, ConsoleLine } from "@/components/Console";
import { Dancer } from "@/components/Dancer";
import { CopyLink, InviteSheet, TigerQr } from "@/components/Invite";
import { HomeLogo } from "@/components/Logo";
import { Guide } from "@/components/Guide";
import { ReactButton, ReactionLayer } from "@/components/Reactions";
import { Takes } from "@/components/Takes";
import { playerColor, type DotChange } from "@/lib/room";
import { useListen } from "@/lib/useListen";
import { useMyDots } from "@/lib/useMyDots";
import { REACTIONS, useRoom } from "@/lib/useRoom";
import { useSamples } from "@/lib/useSamples";
import { useVoiceNote } from "@/lib/useVoiceNote";
import { useWakeLock } from "@/lib/useWakeLock";

const PHASES: Record<TakeProgress["phase"], string> = {
  waiting: "Recording starts on the next bar",
  intro: "Recording the intro",
  crowd: "Recording the room",
  closing: "Recording the closing",
  recording: "Recording the loop",
  saving: "Saving",
};
const VOICE = { idle: "Record your voice", asking: "Allow the microphone", recording: "Recording. Tap to stop", working: "Tuning your voice" };
const count = (n: number, one: string, many: string) => <><strong>{n}</strong> {n === 1 ? one : many}</>;

/** Removes all of your own dots, after a second tap: your recorded sounds go too. */
function ClearMine({ count, onClear }: { count: number; onClear: () => void }) {
  const [sure, setSure] = useState(false);
  useEffect(() => {
    if (!sure) return;
    const t = setTimeout(() => setSure(false), 4000);
    return () => clearTimeout(t);
  }, [sure]);
  return (
    <button className={`btn whitespace-nowrap ${sure ? "border-live text-live" : ""}`} disabled={!count}
      onClick={() => { if (sure) { setSure(false); onClear(); } else setSure(true); }}>
      {sure ? `Tap again: remove ${count}` : "Clear my dots"}
    </button>
  );
}

/** Whether the main pointer is a finger, for the hints. Phones need a hold before a line starts. */
const COARSE = "(pointer: coarse)";
const watchPointer = (change: () => void) => { const m = matchMedia(COARSE); m.addEventListener("change", change); return () => m.removeEventListener("change", change); };
const isTouch = () => matchMedia(COARSE).matches;
/** Phone layout (below Tailwind's md), where the console line gets its own strip so it never covers the canvas. */
const NARROW = "(max-width: 767.98px)";
const watchWidth = (change: () => void) => { const m = matchMedia(NARROW); m.addEventListener("change", change); return () => m.removeEventListener("change", change); };
const isNarrow = () => matchMedia(NARROW).matches;

/** A tiny tap felt in the hand when a dot lands. Android only: iPhones ignore it. */
const buzz = (ms = 8) => { try { navigator.vibrate?.(ms); } catch { /* not allowed here */ } };

/** The one screen, the same for everybody. Nobody is the host: the room decides by vote. */
export function Room() {
  const announcer = useRef<(change?: DotChange) => void>(() => {});
  const my = useMyDots(useCallback((change?: DotChange) => announcer.current(change), []));
  const { mine, setNote, forget } = my;
  const { room, me, state, others, error, online, now, songTick, announce, vote, point, readCursors, react, onReaction } = useRoom(my.sync);
  useEffect(() => { announcer.current = announce; }, [announce]);
  const limit = state?.limit ?? MAX_DOTS;
  const [soloVibe, setSoloVibe] = useState<string | null>(null);
  const activeSoloVibe = (state?.people ?? 1) <= 1 && soloVibe && state?.song.vibe !== soloVibe ? soloVibe : null;
  const song = useMemo(() => {
    const base = state?.song;
    if (!base || !activeSoloVibe) return base;
    return { ...base, from: activeSoloVibe, vibe: activeSoloVibe };
  }, [state?.song, activeSoloVibe]);

  const placed = others.length + mine.length;
  // Four soft starter notes keep an empty room from being silent.
  const shown = useMemo(() => (placed < STARTERS.length ? [...STARTERS, ...others] : others), [others, placed]);
  const everyone = useMemo(() => [...shown, ...mine], [shown, mine]);
  const leaving = useMemo(() => new Set(state?.fading ?? []), [state?.fading]);
  const listen = useListen(song, songTick, everyone, !!activeSoloVibe);
  const { position } = listen;
  // The music stops if the phone sleeps, so the screen stays on while it plays.
  useWakeLock(listen.on);
  const tick = useCallback(() => position() ?? songTick(), [position, songTick]);
  const beam = useCallback(() => { const t = tick(); return t === null ? null : phaseAt(t); }, [tick]);

  // What the room decided, also when someone else cast the last vote.
  const vibe = song?.vibe;
  const cleared = state?.cleared;
  const before = useRef<{ vibe?: string; cleared?: number | null }>({});
  useEffect(() => {
    if (!vibe) return;
    const was = before.current;
    before.current = { vibe, cleared };
    if (!was.vibe) return;
    if (was.vibe !== vibe) setNote(`The room chose ${vibeOf(vibe).name}. Here it comes.`);
    if (was.cleared !== cleared) { forget(); setNote("The room voted to clear the canvas."); }
  }, [vibe, cleared, setNote, forget]);

  const cast = async (choice: string) => {
    // Alone, switch on the next bar here at once, without waiting for the database to settle the vote.
    if (choice !== "clear" && (state?.people ?? 1) <= 1) {
      setSoloVibe(choice);
      listen.switchGenreNow(choice);
      setNote(`Switching to ${vibeOf(choice).name} on the next bar.`);
    }
    const after = await vote(choice);
    if (!after) return setNote("Your vote did not go through. Try again.");
    if (after.song.vibe !== vibe || after.cleared !== cleared) return;
    if (choice !== "clear" && after.people <= 1) return;
    const missing = after.need - (after.votes[choice] ?? 0);
    const what = choice === "clear" ? "the canvas clears" : "the music changes";
    setNote(!after.mine.includes(choice) ? "You took your vote back."
      : missing > 0 ? `You voted. ${missing} more ${missing === 1 ? "vote" : "votes"} and ${what}.`
        : `${vibeOf(choice).name} is next, once this change is done.`);
  };

  // A new sound lands just ahead of the beam, so it is heard almost at once. Sung notes go to the
  // melody, claps and beatbox to the sparkle. From there it can be dragged anywhere.
  const roomId = room?.id;
  const { add } = my;
  const { preview } = listen;
  const put = useCallback((x: number, y: number, clip?: string) => {
    if (roomId) {
      buzz();
      if (!clip) preview(x, y);
      void add(roomId, limit, x, y, clip);
    }
  }, [add, roomId, limit, preview]);
  const drawn = useCallback((x: number, y: number) => { if (roomId) { buzz(4); void add(roomId, limit, x, y, undefined, true); } }, [add, roomId, limit]);
  const ahead = useCallback(() => Math.min(0.95, Math.max(0.05, ((beam() ?? Math.random()) + 0.15) % 1)), [beam]);
  const voice = useVoiceNote(roomId, me?.id, (clip, melodic) => put(ahead(), melodic ? 0.34 + Math.random() * 0.16 : 0.14, clip));
  const samples = useSamples(roomId, me?.id, useCallback((clip, at) => put(at?.x ?? ahead(), at?.y ?? 0.34 + Math.random() * 0.16, clip), [put, ahead]));
  const picker = useRef<HTMLInputElement>(null);
  const [dropping, setDropping] = useState(false);

  const [inviting, setInviting] = useState(false);
  const closeInvite = useCallback(() => setInviting(false), []);
  const touch = useSyncExternalStore(watchPointer, isTouch, () => false);
  const narrow = useSyncExternalStore(watchWidth, isNarrow, () => false);
  const [more, setMore] = useState(false);
  const [showConsole, setShowConsole] = useState(false);
  const [liveChord, setLiveChord] = useState<string>("");
  // Poll active chord name gently (~4x/sec) for the live Now Playing pill
  useEffect(() => {
    if (!listen.on) return;
    const id = setInterval(() => {
      const c = listen.chord();
      if (c) setLiveChord((prev) => (prev === c ? prev : c));
    }, 250);
    return () => clearInterval(id);
  }, [listen]);

  // Trigger subtle musical filter lift when anyone sends a crowd reaction
  const hype = listen.hype;
  const reactWithHype = useCallback((emoji: string) => {
    hype();
    react(emoji);
  }, [hype, react]);

  // 1-tap Seed Groove: drops a 5-dot musical starter pattern across Bass + Chords + Melody
  const seedGroove = useCallback(() => {
    if (!roomId) return;
    const pattern: [number, number][] = [
      [0.03, 0.9],   // Bass root on 1
      [0.53, 0.85],  // Bass fifth on 3
      [0.28, 0.66],  // Chord stab on 2
      [0.78, 0.62],  // Chord stab on 4
      [0.4, 0.38],   // Melodic hook
    ];
    for (const [px, py] of pattern) put(px, py);
    setNote("Seeded a 5-dot starter groove across Bass, Chords, and Melody.");
  }, [roomId, put, setNote]);
  // The ` key opens and closes the console, except while typing.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.code !== "Backquote" || e.metaKey || e.ctrlKey || e.altKey) return;
      if ((e.target as HTMLElement | null)?.closest("input, textarea, [contenteditable]")) return;
      setShowConsole((on) => !on);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  // A finished recording is worth showing. On a computer it appears in the side panel.
  const takes = listen.saved.length;
  const [seenTakes, setSeenTakes] = useState(0);
  if (takes !== seenTakes) { setSeenTakes(takes); setMore(true); }
  const origin = useSyncExternalStore(() => () => {}, () => location.origin, () => "");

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
  if (!room || !me || !state) return <main className="grid min-h-dvh place-content-center text-muted">Joining the room</main>;

  const link = `${origin}/play`;
  const color = playerColor(me.number);
  const { take } = listen;
  const voiceBusy = voice.state !== "idle";

  const status = take ? <span className="font-semibold text-live">{PHASES[take.phase]}{take.phase !== "saving" && take.phase !== "waiting" && `, bar ${take.bar + 1} of ${take.bars}`}</span>
    : !online ? <span className="text-live">Reconnecting. The music keeps playing.</span>
      : voice.note || samples.note || (samples.busy && `Adding ${samples.busy}`) || listen.problem || my.note
        // A phone has one line for this, so its hints are short.
        || (narrow ? (mine.length === 0 ? `Tap to add a dot, or ${touch ? "hold, then drag" : "drag"} to draw.` : `${mine.length}/${limit} dots. Drag to move, tap to remove.`)
          : mine.length === 0 ? `Tap anywhere, or ${touch ? "hold a moment, then drag" : "drag"} to draw a melody. Left to right is time, low to high is pitch.`
            : `${mine.length} of ${limit} dots. Drag yours to move them, tap one to remove it.`);

  const voiceButton = (
    <button className={`btn ${voice.state === "recording" ? "btn-live" : ""} flex-1 whitespace-nowrap max-md:px-3 md:flex-none`} disabled={voice.state === "working" || voice.state === "asking" || !!take}
      onClick={voice.state === "recording" ? voice.stop : async () => {
        // The microphone must not record this device's own music.
        listen.hold();
        await voice.record();
        listen.release();
      }}>{VOICE[voice.state]}</button>
  );
  const takeButtons = (
      <button className="btn whitespace-nowrap" disabled={!listen.on || voiceBusy} onClick={() => { listen.record("loop"); setMore(false); }}>Record 1-min loop</button>
  );
  const fileButton = <button className="btn whitespace-nowrap" disabled={!!samples.busy || voiceBusy} onClick={() => picker.current?.click()}>Add a sound file</button>;
  const clearMine = (
    <ClearMine count={mine.length} onClear={() => { setMore(false); void my.removeAll(mine); }} />
  );
  const clearButton = <ClearVote poll={state} empty={!placed} onVote={() => void cast("clear")} />;

  return (
    <main className="relative grid h-dvh grid-cols-1 grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden md:grid-cols-[minmax(0,1fr)_clamp(12rem,22vw,22rem)] md:grid-rows-[minmax(0,1fr)_auto]">
      {listen.needsTap && (
        // The tap itself turns the sound on (useListen hears every tap). This stops it from also placing a dot.
        <button className="absolute inset-0 z-20 grid cursor-pointer place-items-center bg-ink/80">
          <span className="btn btn-main pointer-events-none min-h-16 px-10 text-xl">Tap to join the music</span>
        </button>
      )}
      {inviting && <InviteSheet link={link} tick={tick} dots={placed} onClose={closeInvite} />}
      <input ref={picker} type="file" accept="audio/*" multiple hidden onChange={(e) => { setMore(false); void samples.addFiles([...(e.target.files ?? [])]); e.target.value = ""; }} />

      <header className="flex items-center gap-2 px-3 py-1 md:hidden">
        <span className="size-3.5 shrink-0 rounded-full" style={{ background: color }} />
        <div className="min-w-0 leading-tight">
          <h1 className="text-sm font-bold whitespace-nowrap">Player {me.number}</h1>
          <p className="truncate text-xs text-muted">{state.people} here, {placed} {placed === 1 ? "dot" : "dots"}</p>
        </div>
        {/* Stands on the top edge of the field, feet a little over it, so it can be big without making the bar taller. */}
        <div className="relative ml-auto h-11 w-16 shrink-0 self-end">
          <Dancer tick={tick} dots={placed} className="pointer-events-none absolute inset-x-0 -bottom-4 z-10 drop-shadow-[0_2px_6px_rgb(0_0_0/0.5)]" />
        </div>
        <button className="btn shrink-0 px-4 text-sm" onClick={() => setInviting(true)}>Invite</button>
        <HomeLogo className="relative z-30 -ml-1" />
      </header>

      <div className="relative min-h-0 min-w-0"
        onDragOver={(e) => { e.preventDefault(); setDropping(true); }}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false); }}
        onDrop={(e) => {
          e.preventDefault();
          setDropping(false);
          const box = e.currentTarget.getBoundingClientRect();
          if (e.dataTransfer.files.length) void samples.addFiles([...e.dataTransfer.files], { x: (e.clientX - box.left) / box.width, y: (e.clientY - box.top) / box.height });
        }}>
        <Field className="absolute inset-0 size-full" dots={shown} mine={mine} vibe={vibe} leaving={leaving} beam={beam} hits={listen.on ? listen.hits : undefined} energy={listen.energy}
          cursors={readCursors} onCursor={point} onTap={put} onDraw={drawn} onTapDot={my.remove} onMove={my.move}
          label={`Open field with ${placed} dots. You have ${mine.length} of ${limit}. Tap anywhere to add one, or ${touch ? "hold, then drag" : "drag"} to draw a line of them.`} />
        {listen.on && vibe && (
          <div className="pointer-events-none absolute top-3 left-3 z-10 flex items-center gap-2 rounded-full border border-line/80 bg-ink/75 px-3 py-1 text-xs font-semibold backdrop-blur-sm">
            <span className="size-2 rounded-full bg-sparkle animate-pulse" />
            <span>{vibeOf(vibe).name}</span>
            {liveChord && <span className="text-sparkle tabular-nums">· {liveChord}</span>}
            <span className="hidden text-muted tabular-nums min-[360px]:inline">{vibeOf(vibe).bpm} BPM</span>
          </div>
        )}
        {!listen.needsTap && <Guide dots={mine.length} touch={touch} />}
        <ReactionLayer onReaction={onReaction} />
        {dropping && <p className="pointer-events-none absolute inset-3 grid place-items-center rounded-3xl border-2 border-dashed border-cream bg-ink/70 text-xl font-bold">Drop your sound here</p>}
        {/* Volume: the slider sets this device's level, the speaker mutes. Silent at zero shows as muted. */}
        <div className="absolute right-3 top-3 z-10 flex items-center rounded-full border border-line bg-ink/70 pl-2.5 backdrop-blur-sm sm:gap-1 sm:pl-3">
          <input type="range" min={0} max={1} step={0.01} value={listen.muted ? 0 : listen.volume}
            onChange={(e) => listen.setVolume(Number(e.target.value))} aria-label="Volume"
            aria-valuetext={`${Math.round((listen.muted ? 0 : listen.volume) * 100)}%`}
            className="h-12 w-14 cursor-pointer accent-cream min-[400px]:w-20 sm:w-28" />
          <button onClick={listen.toggleMute} aria-pressed={listen.muted || listen.volume === 0} aria-label={listen.muted ? "Turn sound on" : "Mute"}
            className="grid size-12 shrink-0 cursor-pointer place-items-center rounded-full text-cream">
            <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" fill="currentColor" />
              {listen.muted || listen.volume === 0 ? <path d="m16 9.5 5 5m0-5-5 5" />
                : listen.volume < 0.5 ? <path d="M15.5 9a4.2 4.2 0 0 1 0 6" />
                : <path d="M15.5 9a4.2 4.2 0 0 1 0 6M18.5 6.5a7.8 7.8 0 0 1 0 11" />}
            </svg>
          </button>
        </div>
        {!more && (showConsole ? <Console onClose={() => setShowConsole(false)} /> : !narrow && <ConsoleLine onOpen={() => setShowConsole(true)} />)}
        {more && (
          <section role="dialog" aria-label="More" className="absolute inset-x-3 bottom-3 z-10 max-h-[calc(100%-1.5rem)] overflow-y-auto rounded-3xl border border-line bg-ink/95 p-4 md:hidden">
            <div className="grid grid-cols-1 gap-2">
              <Takes saved={listen.saved} />
              {!take && takeButtons}
              {fileButton}
              {clearMine}
              {clearButton}
              <button className="btn btn-main" onClick={() => setMore(false)}>Close</button>
            </div>
          </section>
        )}
      </div>

      <aside className="hidden min-h-0 flex-col overflow-y-auto p-6 pt-3 md:flex">
        <HomeLogo full className="relative z-30 -mr-2 self-end px-2" />
        <div className="flex flex-1 flex-col justify-center-safe gap-4">
          <div className="shrink-0"><TigerQr link={link} tick={tick} dots={placed} /><CopyLink link={link} className="mt-3" /></div>
          <div>
            <p className="text-[clamp(1.5rem,2.6vw,2.5rem)] leading-tight font-extrabold text-balance">Scan to play</p>
            <p className="mt-1">{count(state.people, "person", "people")}, {count(placed, "dot", "dots")}</p>
          </div>
          <div className="flex flex-wrap gap-1" role="group" aria-label="Send a reaction">
            {REACTIONS.map((e) => <button key={e} className="btn size-11 px-0 text-xl" aria-label={`Send ${e}`} onClick={() => reactWithHype(e)}>{e}</button>)}
          </div>
          <Takes saved={listen.saved} />
        </div>
      </aside>

      <footer className="flex flex-col gap-2 px-3 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:gap-3 md:p-4 md:pb-[max(1rem,env(safe-area-inset-bottom))] md:col-span-2 md:px-6 md:max-xl:[&_.btn]:px-3 md:max-xl:[&_.btn]:text-sm">
        {narrow && <ConsoleLine docked onOpen={() => setShowConsole((on) => !on)} />}
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 max-md:contents">
          <div className="w-full min-w-0 md:w-auto"><GenreVote poll={state} playing={vibe ?? state.song.vibe} now={now} onVote={(id) => void cast(id)} /></div>
          <div className="hidden w-60 items-center gap-1.5 lg:flex" role="meter" aria-valuemin={0} aria-valuemax={limit} aria-valuenow={mine.length} aria-label="Your dots">
            <span className="mr-1.5 text-xs whitespace-nowrap text-muted">Your dots <strong className="text-cream tabular-nums">{mine.length}/{limit}</strong></span>
            {limit <= MARKS ? Array.from({ length: Math.max(limit, mine.length) }, (_, i) => (
              <span key={i} className={`h-2 flex-1 rounded-full ${i < mine.length ? "bg-cream" : "bg-line"}`} />
            )) : (
              <span className="h-2 flex-1 overflow-hidden rounded-full bg-line">
                <span className="block h-full rounded-full bg-cream" style={{ width: `${Math.min(100, (mine.length / limit) * 100)}%` }} />
              </span>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 max-md:contents">
          <p className="hidden items-center gap-2 font-bold whitespace-nowrap md:flex"><span className="size-4 rounded-full" style={{ background: color }} />Player {me.number}</p>
          <p className="h-5 w-full truncate text-[13px] leading-5 text-muted md:h-auto md:w-auto md:min-w-48 md:flex-1 md:whitespace-normal md:text-sm md:leading-normal" role="status">{status}</p>
          <div className="flex w-full flex-wrap gap-2 xl:w-auto">
            {take ? (
              <>
                {take.phase !== "saving" && <button className="btn flex-1 md:flex-none" onClick={listen.cancelTake}>Cancel</button>}
              </>
            ) : (
              <>
                {voiceButton}
                {mine.length === 0 && <button className="btn whitespace-nowrap" onClick={seedGroove}>Seed groove</button>}
                <ReactButton onReact={reactWithHype} className="md:hidden" />
                <div className="hidden md:contents">{fileButton}{takeButtons}{clearMine}{clearButton}</div>
                <button className="btn flex-col gap-0 leading-tight md:hidden" aria-expanded={more} onClick={() => setMore(!more)}>
                  More<Tally votes={state.votes.clear ?? 0} need={state.need}> clear</Tally>
                </button>
              </>
            )}
          </div>
        </div>
      </footer>
    </main>
  );
}
