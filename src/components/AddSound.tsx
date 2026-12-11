"use client";

import { useEffect, useRef } from "react";
import type { useSamples } from "@/lib/useSamples";
import type { useVoiceNote } from "@/lib/useVoiceNote";

const RECORD = { idle: "Record your voice", asking: "Allow the microphone", recording: "Recording. Click to stop", working: "Tuning your voice" };

/** The host's ways to add a sound: record it, pick a file, or drop one on the canvas. */
export function AddSound({ voice, samples, said, onClose }: { voice: ReturnType<typeof useVoiceNote>; samples: ReturnType<typeof useSamples>; said: string; onClose: () => void }) {
  const picker = useRef<HTMLInputElement>(null);
  const recording = voice.state === "recording";
  const problem = voice.note || samples.note;
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);

  return (
    <section aria-label="Add a sound"
      className="absolute inset-x-3 bottom-3 z-10 flex max-h-[calc(100%-1.5rem)] flex-col gap-4 overflow-y-auto rounded-3xl border border-line bg-ink/95 p-4 sm:left-auto sm:w-96">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-bold">Add a sound</h2>
        <button className="btn px-4" onClick={onClose}>Close</button>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <button className={`btn px-3 text-sm ${recording ? "btn-live" : ""}`} disabled={voice.state === "asking" || voice.state === "working" || !!samples.busy}
          onClick={recording ? voice.stop : () => void voice.record()}>{RECORD[voice.state]}</button>
        <button className="btn px-3 text-sm" disabled={!!samples.busy || voice.state !== "idle"} onClick={() => picker.current?.click()}>Choose a file</button>
        <input ref={picker} type="file" accept="audio/*" multiple hidden onChange={(e) => { void samples.addFiles([...(e.target.files ?? [])]); e.target.value = ""; }} />
      </div>
      {problem ? <p className="text-sm text-live" role="alert">{problem}</p>
        : (samples.busy || said) && <p className="text-sm" role="status">{samples.busy ? `Adding ${samples.busy}` : said}</p>}
      <p className="text-sm text-muted">You can also drop audio files on the canvas. The first 4 seconds of each are tuned to the music.</p>
    </section>
  );
}
