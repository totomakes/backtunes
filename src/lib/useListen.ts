"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Engine, Score } from "@/audio/engine";
import type { Dot } from "@/audio/types";
import type { Snapshot } from "./room";
import { loadSound } from "./sound";
import { db } from "./supabase";

/** The Stage's position when a snapshot arrived, moved forward to now. */
const scoreNow = (snap: Snapshot, at: number, tempo: number): Score | null =>
  snap.k && { seed: snap.k[0], tick: snap.k[1] + (Date.now() - at) / 1000 / (15 / tempo), beat: !!snap.k[2] };

/**
 * Plays the room's music on this phone. It runs the same engine as the Stage on the same dots,
 * lined up with the Stage's position, so nothing has to be streamed.
 */
export function useListen(snap: { data: Snapshot; at: number } | null, dots: Dot[]) {
  const engine = useRef<Engine | null>(null);
  const sound = useRef<Awaited<ReturnType<typeof loadSound>> | null>(null);
  const [ready, setReady] = useState(false);
  const [on, setOn] = useState(false);
  const [muted, setMuted] = useState(false);

  // Loaded ahead of time: an iPhone only allows sound when nothing is awaited inside the tap.
  useEffect(() => {
    loadSound().then((s) => { sound.current = s; setReady(true); });
    return () => engine.current?.stop();
  }, []);

  const latest = useRef({ snap, dots });
  useEffect(() => { latest.current = { snap, dots }; });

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
        if (!held.current && !silent.current) setOn(state === "running");
      });
    }
    const e = engine.current;
    const { snap, dots } = latest.current;
    if (snap) e.setGenre(snap.data.v);
    e.setDots(dots);
    const score = snap && scoreNow(snap.data, snap.at, e.tempo);
    // Nothing playing on the Stage yet: unlock the sound now and wait for it.
    if (score) void e.start({ follow: score, record: false });
    else void Tone.start();
    setOn(true);
    // If the browser refused (some phones do after recording), wait for the next tap.
    setTimeout(() => { if (Tone.getContext().state !== "running") setOn(false); }, 800);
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

  // Browsers only allow sound after a tap, so the first tap anywhere turns it on.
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
    const score = scoreNow(snap.data, snap.at, e.tempo);
    if (!score) e.stop();
    else if (e.playing) e.keepUp(score);
    else void e.start({ follow: score, record: false });
  }, [snap, on]);

  // This person's own recordings. Other people's stay private to the Stage.
  useEffect(() => {
    if (!on) return;
    for (const { clipId } of dots) {
      const e = engine.current;
      if (!clipId || !e || e.hasClip(clipId)) continue;
      (async () => {
        const { data: clip } = await db().from("clips").select("storage_path").eq("id", clipId).single();
        const { data: file } = clip ? await db().storage.from("voice-clips").download(clip.storage_path) : { data: null };
        if (clip && file) e.addClip(clipId, await file.arrayBuffer());
      })().catch(() => {});
    }
  }, [dots, on]);

  return { muted, toggleMute, hold, release };
}
