"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { MAX_VOICE_SECONDS, VOICE_RATE, encodeWav, processVoice } from "@/audio/voice";
import { db } from "./supabase";

type State = "idle" | "asking" | "recording" | "working";

/** What went wrong with the microphone, and how to fix it on this phone. */
function micHelp(e: unknown): string {
  const name = (e as DOMException)?.name;
  if (name === "NotFoundError") return "No microphone found on this device.";
  if (name === "NotReadableError" || name === "AbortError") return "Another app is using the microphone. Close it and try again.";
  if (/iPhone|iPad/.test(navigator.userAgent)) {
    return "The microphone is blocked. Tap the page menu next to the address, open Website Settings, set Microphone to Allow, then reload.";
  }
  if (/Android/.test(navigator.userAgent)) {
    return "The microphone is blocked. Tap the icon left of the address, open Permissions, allow Microphone, then try again.";
  }
  return "The microphone is blocked. Allow it from the icon next to the address, then try again.";
}

const WORKLET = `registerProcessor("mic", class extends AudioWorkletProcessor {
  process([input]) { if (input[0]) this.port.postMessage(input[0].slice()); return true; }
});`;

/** Resample to 16 kHz mono, whatever the phone's microphone runs at. */
async function resample(chunks: Float32Array[], rate: number): Promise<Float32Array> {
  const length = chunks.reduce((n, c) => n + c.length, 0);
  if (!length) return new Float32Array(0);
  const ctx = new OfflineAudioContext(1, Math.ceil((length / rate) * VOICE_RATE), VOICE_RATE);
  const buffer = ctx.createBuffer(1, length, rate);
  let at = 0;
  for (const c of chunks) {
    buffer.getChannelData(0).set(c, at);
    at += c.length;
  }
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.connect(ctx.destination);
  source.start();
  return (await ctx.startRendering()).getChannelData(0);
}

/** Record, clean up, tune and upload one voice note, then hand it over to be placed. */
export function useVoiceNote(roomId: string | undefined, userId: string | undefined, onReady: (clipId: string, melodic: boolean) => void) {
  const [state, setState] = useState<State>("idle");
  const [note, setNote] = useState("");
  const ready = useRef(onReady);
  const finish = useRef<() => void>(() => {});

  useEffect(() => { ready.current = onReady; });
  useEffect(() => () => finish.current(), []);

  const record = useCallback(async () => {
    if (!roomId || !userId) return;
    setNote("");
    if (!navigator.mediaDevices?.getUserMedia || !window.AudioWorkletNode) {
      setNote("This app's browser cannot record. Open backtunes.burulabs.com in Safari or Chrome.");
      return;
    }
    let mic: MediaStream;
    // Asking has to happen right inside the tap, or the phone never shows its question.
    setState("asking");
    // An iPhone refuses the microphone while the page is set to playback only.
    const nav = navigator as Navigator & { audioSession?: { type: string } };
    if (nav.audioSession) nav.audioSession.type = "play-and-record";
    // Created inside the tap: iPhones keep it silent otherwise.
    const ctx = new AudioContext();
    try {
      // The room is loud and music is playing, so let the phone pick the voice out of it.
      mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch (e) {
      void ctx.close();
      setState("idle");
      if (nav.audioSession) nav.audioSession.type = "playback";
      setNote(micHelp(e));
      return;
    }
    try {
      const url = URL.createObjectURL(new Blob([WORKLET], { type: "text/javascript" }));
      await ctx.audioWorklet.addModule(url);
      URL.revokeObjectURL(url);
      await ctx.resume();
      const chunks: Float32Array[] = [];
      const node = new AudioWorkletNode(ctx, "mic", { numberOfOutputs: 1 });
      node.port.onmessage = (e) => chunks.push(e.data);
      // Connected to the output only so the browser keeps it running. It writes silence.
      ctx.createMediaStreamSource(mic).connect(node).connect(ctx.destination);
      setState("recording");
      await new Promise<void>((done) => {
        const timer = setTimeout(done, (MAX_VOICE_SECONDS + 0.3) * 1000);
        finish.current = () => { clearTimeout(timer); done(); };
      });
      setState("working");
      const rate = ctx.sampleRate;
      mic.getTracks().forEach((t) => t.stop());
      const voice = processVoice(await resample(chunks, rate));
      if (!voice) {
        setState("idle");
        setNote("That was too quiet. Hold the phone closer and try again.");
        return;
      }
      const id = crypto.randomUUID();
      const path = `${roomId}/${userId}/${id}.wav`;
      const up = await db().storage.from("voice-clips").upload(path, encodeWav([voice.samples], VOICE_RATE), { contentType: "audio/wav" });
      if (up.error) throw up.error;
      const row = await db().from("clips").insert({ id, room_id: roomId, storage_path: path, hz: voice.melodic ? voice.hz : 0, melodic: voice.melodic });
      if (row.error) throw row.error;
      setState("idle");
      ready.current(id, voice.melodic);
    } catch {
      setState("idle");
      setNote("Your voice note did not save. Try again.");
    } finally {
      mic.getTracks().forEach((t) => t.stop());
      void ctx.close();
      if (nav.audioSession) nav.audioSession.type = "playback";
    }
  }, [roomId, userId]);

  const stop = useCallback(() => finish.current(), []);

  return { state, note, record, stop };
}
