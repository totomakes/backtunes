import { describe, expect, it } from "vitest";
import { VOICE_RATE, detectPitch, encodeWav, processVoice, trimAndNormalize, tuneRate, yin } from "./voice";

/** A voice-like tone: a fundamental plus falling harmonics, following `hz(t)`. */
const sing = (seconds: number, hz: (t: number) => number) => {
  let phase = 0;
  return Float32Array.from({ length: Math.round(seconds * VOICE_RATE) }, (_, i) => {
    phase += (2 * Math.PI * hz(i / VOICE_RATE)) / VOICE_RATE;
    return 0.3 * (Math.sin(phase) + 0.5 * Math.sin(2 * phase) + 0.3 * Math.sin(3 * phase));
  });
};
const cents = (a: number, b: number) => Math.abs(1200 * Math.log2(a / b));

describe("pitch detection", () => {
  it.each([90, 147, 220, 330, 523, 880])("finds %d Hz within 10 cents", (hz) => {
    const p = detectPitch(sing(0.5, () => hz));
    expect(cents(p.hz, hz)).toBeLessThan(10);
    expect(p.confidence).toBeGreaterThan(0.9);
  });

  it("hears noise as percussion", () => {
    let s = 42;
    const noise = Float32Array.from({ length: 8000 }, () => ((s = (s * 16807) % 2147483647) / 2147483647 - 0.5));
    expect(processVoice(noise)!.melodic).toBe(false);
  });
});

it("holds a voice that slides four semitones on one steady note", () => {
  const raw = sing(1, (t) => 200 * 2 ** ((t * 4) / 12));
  const out = processVoice(raw)!;
  expect(out.melodic).toBe(true);
  const spread = (x: Float32Array) => {
    const hz = [0.2, 0.35, 0.5, 0.65, 0.8].map((t) => yin(x, Math.round(t * x.length) - 512).hz);
    return cents(Math.max(...hz), Math.min(...hz));
  };
  expect(spread(raw)).toBeGreaterThan(200);
  expect(spread(out.samples)).toBeLessThan(25);
  expect(cents(yin(out.samples, out.samples.length >> 1).hz, out.hz)).toBeLessThan(25);
  expect(Math.abs(out.samples.length - raw.length) / raw.length).toBeLessThan(0.1);
});

it("trims silence and sets the level", () => {
  const padded = new Float32Array(VOICE_RATE * 2);
  padded.set(sing(0.5, () => 200), VOICE_RATE / 2);
  const out = trimAndNormalize(padded);
  expect(out.length / VOICE_RATE).toBeCloseTo(0.5, 1);
  expect(Math.max(...out)).toBeCloseTo(0.85, 1);
  expect(Math.abs(out[0])).toBeLessThan(0.01);
});

it("rejects silence", () => expect(processVoice(new Float32Array(VOICE_RATE))).toBeNull());

it("tunes to the note without leaving a natural range", () => {
  for (let hz = 80; hz < 900; hz += 7) for (const target of [220, 440, 987]) {
    const rate = tuneRate(hz, target);
    expect(rate).toBeGreaterThanOrEqual(0.7);
    expect(rate).toBeLessThanOrEqual(1.42);
    const off = Math.log2((hz * rate) / target);
    expect(Math.abs(off - Math.round(off))).toBeLessThan(1e-9);
  }
});

it("writes a valid WAV header", async () => {
  const b = new DataView(await encodeWav([new Float32Array(10), new Float32Array(10)], 44100).arrayBuffer());
  expect(b.byteLength).toBe(44 + 40);
  expect(b.getUint32(24, true)).toBe(44100);
});
