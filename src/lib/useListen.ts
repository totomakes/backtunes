"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Engine, Score, TakeProgress, TakeResult } from "@/audio/engine";
import type { Song } from "@/audio/song";
import type { Dot } from "@/audio/types";
import { vibeOf } from "@/audio/vibes";
import { encodeWav } from "@/audio/voice";
import { loadSound } from "./sound";
import { loadClip } from "./clips";

export interface Saved { url: string; name: string; kind: "full" | "loop"; seconds: number }

/** A change of genre is handed to the engine this many 16ths early. It waits for the bar line itself. */
const EARLY = 12;
/** A sound just placed may not be readable yet. */
const CLIP_TRIES = 4;

/**
 * Plays the room's music on this device. Every device runs the same engine on the same dots, at the
 * position the room's clock gives, so nothing has to be streamed and nobody has to lead.
 *
 * It always plays, unless this person mutes it. `song` is undefined until the room is read.
 */
/** Where this device keeps its volume. */
const VOLUME_KEY = "backtunes-volume";

export function useListen(song: Song | undefined, songTick: () => number | null, dots: Dot[], soloOverride = false) {
  const engine = useRef<Engine | null>(null);
  const sound = useRef<Awaited<ReturnType<typeof loadSound>> | null>(null);
  const [ready, setReady] = useState(false);
  const [on, setOn] = useState(false);
  const [muted, setMuted] = useState(false);
  /** This device's volume, 0 to 1, remembered between visits. */
  const [volume, setVolumeState] = useState(1);
  const loud = useRef(1);
  /** The browser refused to start without a tap. */
  const [blocked, setBlocked] = useState(false);
  const [take, setTake] = useState<TakeProgress | null>(null);
  const [saved, setSaved] = useState<Saved[]>([]);
  const [problem, setProblem] = useState("");

  // Loaded ahead of time: an iPhone only allows sound when nothing is awaited inside the tap.
  useEffect(() => {
    loadSound().then((s) => { sound.current = s; setReady(true); });
    return () => engine.current?.stop();
  }, []);

  // The same order on every device, so they all choose the same notes.
  const ordered = useMemo(() => [...dots].sort((a, b) => (a.id < b.id ? -1 : 1)), [dots]);
  const latest = useRef({ song, songTick, dots: ordered });
  useEffect(() => { latest.current = { song, songTick, dots: ordered }; });

  const score = useCallback((): Score | undefined => {
    const { song, songTick } = latest.current;
    const tick = songTick();
    return song && tick !== null ? { seed: song.seed, tick } : undefined;
  }, []);

  const held = useRef(false);
  const silent = useRef(false);
  const turnOn = useCallback(() => {
    if (held.current || !sound.current) return;
    const { Tone, Engine } = sound.current;
    if (!engine.current) {
      const nav = navigator as Navigator & { audioSession?: { type: string } };
      if (nav.audioSession) nav.audioSession.type = "play-and-record";
      Tone.setContext(new Tone.Context({ latencyHint: "balanced", lookAhead: 0.15 }));
      const e = new Engine();
      engine.current = e;
      e.onTake = setTake;
      e.onTakeDone = ({ kind, channels, rate }: TakeResult) => setSaved((all) => [{
        kind, seconds: channels[0].length / rate, url: URL.createObjectURL(encodeWav(channels, rate)),
        name: `backtunes-${kind === "full" ? "take" : "loop"}-${new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-")}.wav`,
      }, ...all]);
      // A call, the lock screen or another app can cut the sound. Not on: the next tap restores it.
      Tone.getContext().on("statechange", (state) => {
        if (held.current) return;
        setOn(state === "running");
        setBlocked(state !== "running");
      });
    }
    const e = engine.current;
    const { song, dots } = latest.current;
    const now = score();
    if (song && now) e.setGenre(now.tick < song.tick ? song.from : song.vibe);
    e.setDots(dots);
    e.mute(silent.current);
    e.setVolume(loud.current);
    void e.start(now);
    setOn(true);
    setBlocked(false);
    // If the browser refused (it wants a tap first, and some phones do after recording), ask for one.
    setTimeout(() => {
      if (held.current || Tone.getContext().state === "running") return;
      setOn(false);
      setBlocked(true);
    }, 800);
  }, [score]);

  /** Silent while the microphone is open. */
  const hold = useCallback(() => {
    held.current = true;
    engine.current?.stop();
    setOn(false);
  }, []);
  const release = useCallback(() => {
    held.current = false;
    if (engine.current) turnOn();
  }, [turnOn]);

  // Start by itself on joining.
  const joined = !!song;
  const tried = useRef(false);
  useEffect(() => {
    if (!ready || !joined || tried.current) return;
    tried.current = true;
    turnOn();
  }, [ready, joined, turnOn]);

  // Arriving from a QR code the browser refuses that, so the first tap anywhere turns it on.
  useEffect(() => {
    if (!ready || on) return;
    // These two are the events an iPhone accepts as a tap.
    window.addEventListener("touchend", turnOn);
    window.addEventListener("click", turnOn);
    return () => {
      window.removeEventListener("touchend", turnOn);
      window.removeEventListener("click", turnOn);
    };
  }, [ready, on, turnOn]);

  // Back from the lock screen or another app: ask for the sound again without waiting for a tap.
  useEffect(() => {
    const back = () => {
      if (!document.hidden && engine.current && !held.current) void sound.current!.Tone.start().catch(() => {});
    };
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, []);

  useEffect(() => {
    const kept = Number(localStorage.getItem(VOLUME_KEY));
    if (localStorage.getItem(VOLUME_KEY) !== null && Number.isFinite(kept)) {
      loud.current = Math.min(1, Math.max(0, kept));
      setVolumeState(loud.current);
    }
  }, []);

  /** Moving the slider also unmutes: someone turning it up wants to hear it. */
  const setVolume = useCallback((level: number) => {
    loud.current = Math.min(1, Math.max(0, level));
    setVolumeState(loud.current);
    engine.current?.setVolume(loud.current);
    localStorage.setItem(VOLUME_KEY, String(loud.current));
    if (silent.current && loud.current > 0) {
      silent.current = false;
      setMuted(false);
      engine.current?.mute(false);
    }
  }, []);

  const toggleMute = useCallback(() => {
    // With the slider down to nothing, the speaker brings the sound back at half.
    if (loud.current === 0) return setVolume(0.5);
    silent.current = !silent.current;
    setMuted(silent.current);
    engine.current?.mute(silent.current);
  }, [setVolume]);

  useEffect(() => { if (on) engine.current?.setDots(ordered); }, [ordered, on]);

  // Stay in time with the room, and change genre on the same bar as everyone else.
  useEffect(() => {
    const e = engine.current;
    const now = score();
    if (!on || !e || !song || !now) return;
    // Skip server clock resync while solo-overriding a genre at a different BPM (avoids transport stop/start glitches!).
    if (e.playing && !soloOverride) e.keepUp(now);
    const wait = song.tick - EARLY - now.tick;
    if (soloOverride || wait <= 0) return e.setGenre(song.vibe);
    e.setGenre(song.from);
    const t = setTimeout(() => e.setGenre(song.vibe), wait * (15 / vibeOf(song.from).bpm) * 1000);
    return () => clearTimeout(t);
  }, [song, on, score, soloOverride]);

  // Fetch each sound once, so it is ready before the beam reaches it. Until then, or if its owner
  // recorded it before sounds were shared, its dot plays as a plain note.
  const tries = useRef(new Map<string, number>());
  useEffect(() => {
    if (!on) return;
    for (const { clipId } of ordered) {
      const e = engine.current;
      const n = clipId ? tries.current.get(clipId) ?? 0 : 0;
      if (!clipId || !e || n >= CLIP_TRIES || e.hasClip(clipId)) continue;
      tries.current.set(clipId, CLIP_TRIES);
      loadClip(clipId).catch(() => null).then((clip) => {
        if (clip) e.addClip(clipId, clip.data, clip.sample);
        else tries.current.set(clipId, n + 1);
      });
    }
  }, [ordered, song, on]);

  // Keep the screen awake while this device makes the music: it may be the one on the speakers.
  useEffect(() => {
    if (!on || muted) return;
    let lock: WakeLockSentinel | undefined;
    const ask = () => document.visibilityState === "visible" && navigator.wakeLock?.request("screen").then((l) => { lock = l; }, () => {});
    ask();
    document.addEventListener("visibilitychange", ask);
    return () => {
      document.removeEventListener("visibilitychange", ask);
      void lock?.release();
    };
  }, [on, muted]);

  const record = useCallback((kind: "full" | "loop") => {
    setProblem("");
    engine.current?.record(kind).catch(() => setProblem("This browser cannot record the music. Try Safari or Chrome."));
  }, []);
  const finishTake = useCallback(() => engine.current?.finishTake(), []);
  const cancelTake = useCallback(() => engine.current?.cancelTake(), []);

  const hits = useCallback(() => engine.current?.drainHits() ?? [], []);
  const energy = useCallback(() => {
    const bins = engine.current?.meter.getValue() as Float32Array | undefined;
    return bins ? Math.max(0, Math.min(1, (bins[1] + 70) / 50)) : 0.2;
  }, []);
  /** Where the song is on this device, as heard, or null while it is silent. */
  const position = useCallback(() => engine.current?.position()?.tick ?? null, []);
  const chord = useCallback(() => engine.current?.chordName ?? null, []);
  const hype = useCallback(() => engine.current?.triggerHype(), []);
  const preview = useCallback((x: number, y: number) => engine.current?.previewDot(x, y), []);
  const switchGenreNow = useCallback((id: string) => engine.current?.setGenre(id), []);

  return { on, muted, toggleMute, volume, setVolume, hold, release, position, chord, hype, preview, switchGenreNow, hits, energy, needsTap: blocked && !on, take, saved, problem, record, finishTake, cancelTake };
}
