"use client";

import { useCallback, useState } from "react";
import { SAMPLE_RATE, processSample } from "@/audio/voice";
import { saveClip } from "./clips";

const MAX_BYTES = 20_000_000;
/** One person holds at most 10 dots, so more files than this would only replace each other. */
const MAX_FILES = 10;

/** Any audio the browser can read, as mono at SAMPLE_RATE. */
async function decode(data: ArrayBuffer): Promise<Float32Array> {
  const buffer = await new OfflineAudioContext(1, 1, SAMPLE_RATE).decodeAudioData(data);
  const out = new Float32Array(buffer.length);
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const channel = buffer.getChannelData(c);
    for (let i = 0; i < out.length; i++) out[i] += channel[i] / buffer.numberOfChannels;
  }
  return out;
}

class Told extends Error {}

/** Turns audio files into sounds on the field. `busy` names the one being added. */
export function useSamples(roomId: string | undefined, userId: string | undefined, onReady: (clipId: string, at?: { x: number; y: number }) => void) {
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState("");

  const addFile = useCallback(async (file: File, at?: { x: number; y: number }) => {
    if (!roomId || !userId) return;
    const { name } = file;
    setBusy(name);
    setNote("");
    try {
      const raw = await decode(await file.arrayBuffer()).catch(() => { throw new Told(`${name} is not audio this browser can read. Try an MP3 or WAV.`); });
      const samples = processSample(raw);
      if (!samples) throw new Told(`${name} is silent.`);
      onReady(await saveClip(roomId, userId, { samples, rate: SAMPLE_RATE, sample: true }), at);
    } catch (e) {
      setNote(e instanceof Told ? e.message : `${name} did not save. Check your internet and try again.`);
    } finally {
      setBusy(null);
    }
  }, [roomId, userId, onReady]);

  const addFiles = useCallback(async (files: Iterable<File>, at?: { x: number; y: number }) => {
    for (const [i, file] of [...files].slice(0, MAX_FILES).entries()) {
      if (file.size > MAX_BYTES) { setNote(`${file.name} is too large. Use a file under 20 MB.`); continue; }
      // Several files dropped together land side by side.
      await addFile(file, at && { x: (at.x + i * 0.08) % 1, y: at.y });
    }
  }, [addFile]);

  return { busy, note, addFiles };
}
