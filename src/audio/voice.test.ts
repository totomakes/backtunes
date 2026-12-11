import { describe, expect, it } from "vitest";
import { MAX_SAMPLE_SECONDS, SAMPLE_RATE, VOICE_RATE, analyseVoice, decodeWav, encodeWav, harmonyFor, processSample, processVoice, ringAt, RING_NOISE, singAt, trimAndNormalize, voiceNote, yin } from "./voice";
import { clashes, melodyPool } from "./harmony";
import { VIBE_LIST } from "./vibes";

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

it("finds the voice inside a noisy recording", () => {
  let seed = 9;
  const raw = Float32Array.from({ length: VOICE_RATE * 2 }, () => (((seed = (seed * 16807) % 2147483647) / 2147483647) - 0.5) * 0.08);
  sing(0.8, () => 180).forEach((v, i) => { raw[i + VOICE_RATE * 0.7] += v; });
  const voice = processVoice(raw)!;
  expect(voice.melodic).toBe(true);
  expect(cents(voice.hz, 180)).toBeLessThan(20);
  expect(voice.samples.length / VOICE_RATE).toBeLessThan(1.2);
});

it("harmonises a voice with notes that never clash", () => {
  for (const vibe of VIBE_LIST) for (const chord of vibe.chords) {
    const pool = melodyPool(chord, vibe.scale);
    for (const midi of [48, 55, 60, 67].flatMap((m) => [0, 1, 2, 3, 4].map((d) => m + d)).filter((m) => pool.includes(m % 12))) {
      const choir = [midi, ...harmonyFor(pool, midi)];
      expect(choir).toHaveLength(3);
      for (const lo of choir) for (const hi of choir) if (hi > lo) expect(clashes(lo, hi)).toBe(false);
    }
  }
});

describe("added sounds", () => {
  const tone = (seconds: number) => Float32Array.from({ length: Math.round(seconds * SAMPLE_RATE) }, (_, i) => 0.2 * Math.sin((2 * Math.PI * 300 * i) / SAMPLE_RATE));

  it("keeps the first four seconds and fits the upload limit", async () => {
    const out = processSample(tone(9))!;
    expect(out.length).toBe(MAX_SAMPLE_SECONDS * SAMPLE_RATE);
    expect(encodeWav([out], SAMPLE_RATE).size).toBeLessThan(200_000);
  });

  it("finds the pitch of a sound and tunes it at the higher rate", () => {
    const sound = analyseVoice(processSample(tone(1))!, SAMPLE_RATE);
    expect(cents(sound.hz, 300)).toBeLessThan(10);
    expect(cents(analyseVoice(singAt(sound, 392), SAMPLE_RATE).hz, 392)).toBeLessThan(15);
  });

  it.each([131, 220, 440])("turns plain noise into a %d Hz note", (hz) => {
    let s = 42;
    const hiss = Float32Array.from({ length: SAMPLE_RATE }, () => 0.3 * ((s = (s * 16807) % 2147483647) / 1073741823.5 - 1));
    const before = analyseVoice(hiss, SAMPLE_RATE);
    const out = ringAt(hiss, SAMPLE_RATE, hz, RING_NOISE);
    const after = analyseVoice(out, SAMPLE_RATE);
    expect(before.voiced).toBeLessThan(0.2);
    expect(after.voiced).toBeGreaterThan(0.8);
    expect(cents(after.hz, hz)).toBeLessThan(15);
    expect(out.every((v) => Math.abs(v) <= 0.86)).toBe(true);
  });

  it("skips the silence before a sound, and refuses pure silence", () => {
    const late = new Float32Array(SAMPLE_RATE * 2);
    late.set(tone(0.5), SAMPLE_RATE);
    expect(processSample(late)!.length / SAMPLE_RATE).toBeCloseTo(0.5, 1);
    expect(processSample(new Float32Array(SAMPLE_RATE))).toBeNull();
  });
});

describe("µ-law files", () => {
  it("come back close to the original at half the size", async () => {
    const tone = Float32Array.from({ length: 1600 }, (_, i) => 0.6 * Math.sin(i / 7));
    const plain = await encodeWav([tone], 16000).arrayBuffer();
    const small = await encodeWav([tone], 16000, true).arrayBuffer();
    expect(small.byteLength - 44).toBe((plain.byteLength - 44) / 2);
    const back = decodeWav(small);
    expect(back.length).toBe(tone.length);
    const worst = Math.max(...back.map((x, i) => Math.abs(x - tone[i])));
    expect(worst).toBeLessThan(0.02);
    expect(decodeWav(plain)[100]).toBeCloseTo(tone[100], 3);
  });
});
