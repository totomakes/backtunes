import { describe, expect, it } from "vitest";
import { VOICE_RATE, analyseVoice, decodeWav, encodeWav, processVoice, singAt, trimAndNormalize, voiceNote, yin } from "./voice";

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
    const p = analyseVoice(sing(0.5, () => hz));
    expect(cents(p.hz, hz)).toBeLessThan(10);
    expect(p.voiced).toBeGreaterThan(0.9);
  });

  it("hears noise as percussion", () => {
    let s = 42;
    const noise = Float32Array.from({ length: 8000 }, () => ((s = (s * 16807) % 2147483647) / 2147483647 - 0.5));
    expect(processVoice(noise)!.melodic).toBe(false);
  });
});

it("sings a sliding voice on one steady note, higher or lower, at the same length", () => {
  const raw = sing(1, (t) => 200 * 2 ** ((t * 4) / 12));
  const voice = analyseVoice(raw);
  for (const target of [146.8, 220, 293.7, 440]) {
    const out = singAt(voice, target);
    expect(out.length).toBe(raw.length);
    for (const t of [0.2, 0.35, 0.5, 0.65, 0.8]) {
      expect(cents(yin(out, Math.round(t * out.length) - 512).hz, target), `${target} at ${t}`).toBeLessThan(30);
    }
  }
});

it("moves a voice through many notes, always rising with height", () => {
  const pool = [0, 2, 4, 7, 9];
  const notes = Array.from({ length: 20 }, (_, i) => voiceNote(pool, 180, i / 19));
  expect(notes).toEqual([...notes].sort((a, b) => a - b));
  expect(new Set(notes).size).toBeGreaterThanOrEqual(7);
  expect(notes.every((n) => pool.includes(n % 12))).toBe(true);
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

it("writes a valid WAV header", async () => {
  const b = new DataView(await encodeWav([new Float32Array(10), new Float32Array(10)], 44100).arrayBuffer());
  expect(b.byteLength).toBe(44 + 40);
  expect(b.getUint32(24, true)).toBe(44100);
});

it("reads back its own recordings", async () => {
  const x = sing(0.1, () => 200);
  const back = decodeWav(await encodeWav([x], VOICE_RATE).arrayBuffer());
  expect(back).toHaveLength(x.length);
  expect(Math.abs(back[500] - x[500])).toBeLessThan(0.001);
});
