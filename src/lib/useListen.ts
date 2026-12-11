"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Engine, Score } from "@/audio/engine";
import type { Dot } from "@/audio/types";
import type { Snapshot } from "./room";
import { loadSound } from "./sound";
import { loadClip } from "./clips";

type News = { data: Snapshot; at: number } | null;

/** The Stage's position when a snapshot arrived, moved forward to now. */
const scoreNow = (news: News, tempo: number): Score | null =>
  news?.data.k ? { seed: news.data.k[0], tick: news.data.k[1] + (Date.now() - news.at) / 1000 / (15 / tempo), beat: !!news.data.k[2] } : null;

/** How long to wait for the Stage before this phone starts the music on its own. */
const ALONE_MS = 5000;

/**
 * Plays the room's music on this phone. It runs the same engine as the Stage on the same dots,
 * lined up with the Stage's position, so nothing has to be streamed.
 *
 * It always plays, unless this person mutes it: without a Stage the phone plays the room's dots on
 * its own, and falls in step as soon as the Stage is heard from. `vibe` is undefined until joined.
 */
export function useListen(snap: News, dots: Dot[], vibe: string | undefined) {
  const engine = useRef<Engine | null>(null);
  const sound = useRef<Awaited<ReturnType<typeof loadSound>> | null>(null);
  const [ready, setReady] = useState(false);
  const [on, setOn] = useState(false);
  const [muted, setMuted] = useState(false);
  /** The browser refused to start without a tap. */
  const [blocked, setBlocked] = useState(false);

  // Loaded ahead of time: an iPhone only allows sound when nothing is awaited inside the tap.
  useEffect(() => {
    loadSound().then((s) => { sound.current = s; setReady(true); });
    return () => engine.current?.stop();
  }, []);

  const latest = useRef({ snap, dots, vibe });
  useEffect(() => { latest.current = { snap, dots, vibe }; });

  const held = useRef(false);
  const silent = useRef(false);
  useEffect(() => { silent.current = muted; }, [muted]);
  const turnOn = useCallback(() => {
    if (held.current) return;
    const { Tone, Engine } = sound.current!;
    if (!engine.current) {
      const nav = navigator as Navigator & { audioSession?: { type: string } };
      if (nav.audioSession) nav.audioSession.type = "playback";
      Tone.setContext(new Tone.Context({ latencyHint: "balanced", lookAhead: 0.15 }));
      engine.current = new Engine();
      // A call, the lock screen or another app can cut the sound. Not on: the next tap restores it.
      Tone.getContext().on("statechange", (state) => {
        if (held.current || silent.current) return;
        setOn(state === "running");
        setBlocked(state !== "running");
      });
    }
    const e = engine.current;
    const { snap, dots, vibe } = latest.current;
    const genre = snap?.data.v ?? vibe;
    if (genre) e.setGenre(genre);
    e.setDots(dots);
    void e.start({ follow: scoreNow(snap, e.tempo) ?? undefined, record: false });
    setOn(true);
    setBlocked(false);
    // If the browser refused (it wants a tap first, and some phones do after recording), ask for one.
    setTimeout(() => {
      if (held.current || Tone.getContext().state === "running") return;
      setOn(false);
      setBlocked(true);
    }, 800);
  }, []);

  /** Silent while the microphone is open. */
  const hold = useCallback(() => {
    held.current = true;
    engine.current?.stop();
    setOn(false);
  }, []);
  const release = useCallback(() => {
    held.current = false;
    if (!muted && engine.current) turnOn();
  }, [muted, turnOn]);

  // Start by itself on joining, once the Stage is heard from or is clearly not there.
  const joined = !!vibe;
  const heard = !!snap;
  const tried = useRef(false);
  useEffect(() => {
    if (!ready || !joined || tried.current) return;
    const t = setTimeout(() => {
      if (tried.current || engine.current || silent.current) return;
      tried.current = true;
      turnOn();
    }, heard ? 0 : ALONE_MS);
    return () => clearTimeout(t);
  }, [ready, joined, heard, turnOn]);

  // Arriving from a QR code the browser refuses that, so the first tap anywhere turns it on.
  useEffect(() => {
    if (!ready || on || muted) return;
    const tap = (e: Event) => {
      // If the very first tap is on mute, stay silent.
      if (!(e.target as Element).closest?.("[data-mute]")) turnOn();
    };
    // These two are the events an iPhone accepts as a tap.
    window.addEventListener("touchend", tap);
    window.addEventListener("click", tap);
    return () => {
      window.removeEventListener("touchend", tap);
      window.removeEventListener("click", tap);
    };
  }, [ready, on, muted, turnOn]);

  // Back from the lock screen or another app: ask for the sound again without waiting for a tap.
  useEffect(() => {
    const back = () => {
      if (!document.hidden && engine.current && !held.current && !silent.current) void sound.current!.Tone.start().catch(() => {});
    };
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, []);

  const toggleMute = useCallback(() => {
    if (muted) {
      if (sound.current) turnOn();
      setMuted(false);
    } else {
      engine.current?.stop();
      setOn(false);
      setMuted(true);
    }
  }, [muted, turnOn]);

  useEffect(() => { if (on) engine.current?.setDots(dots); }, [dots, on]);

  // Follow the Stage: start, stop, change genre and stay in time.
  useEffect(() => {
    const e = engine.current;
    if (!on || !e || !snap) return;
    e.setGenre(snap.data.v);
    const score = scoreNow(snap, e.tempo);
    if (!score) return;
    if (e.playing) e.keepUp(score);
    else void e.start({ follow: score, record: false });
  }, [snap, on]);

  // This person's own recordings. Other people's stay private to the Stage.
  useEffect(() => {
    if (!on) return;
    for (const { clipId } of dots) {
      const e = engine.current;
      if (!clipId || !e || e.hasClip(clipId)) continue;
      (async () => {
        const clip = await loadClip(clipId);
        if (clip) e.addClip(clipId, clip.data, clip.sample);
      })().catch(() => {});
    }
  }, [dots, on]);

  /** Where the song is on this device, or null while it is silent. */
  const position = useCallback(() => engine.current?.position() ?? null, []);
  return { muted, toggleMute, hold, release, position, needsTap: blocked && !on && !muted };
}
