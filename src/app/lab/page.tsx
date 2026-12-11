"use client";

import { useState } from "react";
import type { Dot } from "@/audio/types";
import { VIBE_LIST, VIBES } from "@/audio/vibes";
import { simulateCrowd } from "@/audio/scheduler";
import { VOICE_RATE, encodeWav } from "@/audio/voice";
import { chance } from "@/audio/conductor";

interface Result { vibe: string; people: string; rms: number; peak: number; crest: number; bands: number[]; load: number; url: string }

const db = (x: number) => 20 * Math.log10(Math.max(x, 1e-6));

/** Level in dB of the low / low-mid / high-mid / high, from simple one-pole band splits. */
function bandSplit(x: Float32Array, rate: number) {
  const cuts = [180, 800, 3500];
  const state = [0, 0, 0];
  const sums = [0, 0, 0, 0];
  const k = cuts.map((c) => 1 - Math.exp((-2 * Math.PI * c) / rate));
  for (const s of x) {
    cuts.forEach((_, i) => { state[i] += (s - state[i]) * k[i]; });
    const parts = [state[0], state[1] - state[0], state[2] - state[1], s - state[2]];
    parts.forEach((p, i) => { sums[i] += p * p; });
  }
  return sums.map((v) => Math.round(10 * Math.log10(Math.max(v / x.length, 1e-9))));
}

/** The same crowd on every run, so two versions of the sound can be compared. */
const crowdOf = (people: number) => {
  let n = 0;
  return simulateCrowd(people, () => chance(2026, n++));
};

const CASES = [{ people: 0, voices: 0 }, { people: 10, voices: 0 }, { people: 70, voices: 0 }, { people: 70, voices: 12 }];

/** A stand-in voice note: half a second of "aah" at `hz`, or a burst of noise when `hz` is 0. */
const fakeVoice = (hz: number) => encodeWav([Float32Array.from({ length: VOICE_RATE / 2 }, (_, i) => {
  const t = i / VOICE_RATE;
  const body = hz ? [1, 0.5, 0.3, 0.15].reduce((sum, a, h) => sum + a * Math.sin(2 * Math.PI * hz * (h + 1) * t), 0) * 0.55 : chance(1, i) * 2 - 1;
  return 0.85 * body * Math.min(1, t / 0.018, (0.5 - t) / 0.018);
})], VOICE_RATE).arrayBuffer();

/** The chaos test, offline: render a random crowd through the real engine and measure the mix. */
export default function Lab() {
  const [results, setResults] = useState<Result[]>([]);
  const [busy, setBusy] = useState(false);

  const run = async () => {
    setBusy(true);
    setResults([]);
    const Tone = await import("tone");
    const { Engine } = await import("@/audio/engine");
    for (const { id } of VIBE_LIST) for (const { people, voices } of CASES) {
      // Every fourth voice note is a clap or a "tss". They sit where the phone would put them.
      const dots: Dot[] = crowdOf(people).map((d, i) => (i < voices ? { ...d, y: i % 4 ? 0.4 : 0.14, clipId: `voice-${i}` } : d));
      const seconds = (60 / VIBES[id].bpm) * 16 * 2;
      const began = performance.now();
      const buffer = await Tone.Offline(async ({ transport }) => {
        const engine = new Engine();
        engine.setGenre(id);
        for (let i = 0; i < voices; i++) await engine.addClip(`voice-${i}`, await fakeVoice(i % 4 ? 130 + i * 20 : 0), i % 4 ? 130 + i * 20 : 0, i % 4 > 0);
        engine.setDots(dots);
        transport.start(0);
      }, seconds, 2, 44100);
      const load = (performance.now() - began) / 10 / seconds;
      const [l, r] = [buffer.getChannelData(0), buffer.getChannelData(1)];
      let sum = 0;
      let peak = 0;
      for (let i = 0; i < l.length; i++) {
        sum += (l[i] ** 2 + r[i] ** 2) / 2;
        peak = Math.max(peak, Math.abs(l[i]), Math.abs(r[i]));
      }
      const rms = Math.sqrt(sum / l.length);
      setResults((all) => [...all, {
        vibe: VIBES[id].name, people: voices ? `${people}, ${voices} voices` : `${people}`, rms: db(rms), peak: db(peak), crest: db(peak) - db(rms),
        bands: bandSplit(l, 44100), load, url: URL.createObjectURL(encodeWav([l, r], 44100)),
      }]);
    }
    setBusy(false);
  };

  return (
    <main className="mx-auto max-w-4xl p-6">
      <h1 className="text-3xl font-bold">Chaos lab</h1>
      <p className="mt-2 max-w-prose text-muted">
        Renders each vibe with nobody, 10 people and 70 people tapping at random, then measures the mix.
        The last run of each adds 12 voice notes. Nobody means drums only.
      </p>
      <button className="btn btn-main mt-5" onClick={run} disabled={busy}>{busy ? "Rendering" : "Run the test"}</button>
      <div className="mt-6 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="text-muted">
            <tr>{["Vibe", "People", "Level", "Peak", "Punch", "Low / warm / clear / air (dB)", "CPU", "Listen"].map((h) => <th key={h} className="p-2 font-medium">{h}</th>)}</tr>
          </thead>
          <tbody data-testid="results">
            {results.map((r) => (
              <tr key={r.vibe + r.people} className="border-t border-line">
                <td className="p-2">{r.vibe}</td>
                <td className="p-2">{r.people}</td>
                <td className="p-2">{r.rms.toFixed(1)} dB</td>
                <td className="p-2">{r.peak.toFixed(1)} dB</td>
                <td className="p-2">{r.crest.toFixed(1)} dB</td>
                <td className="p-2">{r.bands.join(" / ")}</td>
                <td className="p-2">{Math.round(r.load)}%</td>
                <td className="p-2"><audio controls src={r.url} className="h-8 w-48" /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </main>
  );
}
