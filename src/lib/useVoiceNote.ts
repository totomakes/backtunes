"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { MAX_VOICE_SECONDS, VOICE_RATE, encodeWav, processVoice } from "@/audio/voice";
import { db } from "./supabase";

type State = "idle" | "recording" | "working" | "ready";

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

/** Record, clean up, tune and upload one voice note. The next tap on the field places it. */
export function useVoiceNote(roomId: string | undefined, userId: string | undefined) {
  const [state, setState] = useState<State>("idle");
  const [note, setNote] = useState("");
  const clip = useRef<string | undefined>(undefined);
  const finish = useRef<() => void>(() => {});

  useEffect(() => () => finish.current(), []);

  const record = useCallback(async () => {
    if (!roomId || !userId) return;
    setNote("");
    clip.current = undefined;
    if (!navigator.mediaDevices?.getUserMedia || !window.AudioWorkletNode) {
      setNote("This browser cannot record. Open the link in Safari or Chrome.");
      return;
    }
    let mic: MediaStream;
    // Created inside the tap: iPhones keep it silent otherwise.
    const ctx = new AudioContext();
    try {
      // Echo cancelling and noise removal distort singing, so ask for the plain signal.
      mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true } });
    } catch {
      void ctx.close();
      setNote("The microphone is blocked. Allow it in your browser settings and try again.");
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
      clip.current = id;
      setState("ready");
    } catch {
      setState("idle");
      setNote("Your voice note did not save. Try again.");
    } finally {
      mic.getTracks().forEach((t) => t.stop());
      void ctx.close();
    }
  }, [roomId, userId]);

  const stop = useCallback(() => finish.current(), []);
  const discard = useCallback(() => { clip.current = undefined; setState("idle"); }, []);
  /** Hands over the waiting voice note, if there is one. */
  const take = useCallback(() => {
    const id = clip.current;
    if (id) discard();
    return id;
  }, [discard]);

  return { state, note, record, stop, discard, take };
}
