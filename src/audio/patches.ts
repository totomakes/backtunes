import * as Tone from "tone";
import type { Lane } from "./types";
import type { VibeId } from "./vibes";

/**
 * MUSICAL REFACTOR: instruments and drum sounds ported from another model's document
 * (AUDIO_SYSTEM.md, section 3). Each note is a few plain Web Audio nodes
 * that free themselves when it ends, which is also much lighter than a bank of synths.
 */
export interface Patch {
  oscs: { type: OscillatorType; ratio: number; level?: number }[];
  /** Sweeps from one frequency to another over `time` seconds. */
  filter?: { type: BiquadFilterType; from: number; to?: number; time?: number; q?: number };
  /** Loudness, seconds to reach it, and seconds until silent. */
  peak: number;
  attack: number;
  length: number;
  /** Stays near its peak until here, then fades (accordion). */
  hold?: number;
  /** Pitch wobble: speed in Hz and depth as a share of the pitch. */
  vibrato?: { rate: number; depth: number };
  /** FM bell: modulator at twice the pitch, its depth falling over `time`. */
  bell?: { depth: number; time: number };
}

/** Each genre plays the dots on its own instruments, so a vote changes the sound, not just the tempo. */
export const KITS: Record<VibeId, Record<Lane, Patch>> = {
  // Acid bass (with strong 2nd/3rd harmonics so laptops & phones hear every bassline), piano stab, warm saw lead, glassy bells.
  house: {
    bass: { oscs: [{ type: "sawtooth", ratio: 1 }, { type: "triangle", ratio: 2, level: 0.65 }], filter: { type: "lowpass", from: 980, to: 320, time: 0.26, q: 2.2 }, peak: 0.48, attack: 0.008, length: 0.38 },
    pad: { oscs: [{ type: "triangle", ratio: 1 }, { type: "sine", ratio: 2, level: 0.55 }, { type: "sine", ratio: 3, level: 0.25 }], filter: { type: "lowpass", from: 4200, to: 1600, time: 0.3 }, peak: 0.34, attack: 0.004, length: 0.55 },
    lead: { oscs: [{ type: "sawtooth", ratio: 1 }, { type: "triangle", ratio: 1.005, level: 0.9 }], filter: { type: "lowpass", from: 3800, to: 1400, time: 0.24, q: 1.4 }, peak: 0.34, attack: 0.005, length: 0.38 },
    sparkle: { oscs: [{ type: "sine", ratio: 1 }], bell: { depth: 0.55, time: 0.16 }, peak: 0.28, attack: 0.004, length: 0.36 },
  },
  // Driving filtered bass, wide detuned pads, a square lead with vibrato, a quick arpeggio pluck.
  synthwave: {
    bass: { oscs: [{ type: "sawtooth", ratio: 1 }, { type: "sawtooth", ratio: 2, level: 0.55 }], filter: { type: "lowpass", from: 1100, to: 340, time: 0.2, q: 3.2 }, peak: 0.44, attack: 0.006, length: 0.32 },
    pad: { oscs: [{ type: "sawtooth", ratio: 1 }, { type: "sawtooth", ratio: 1.008 }, { type: "sawtooth", ratio: 0.996 }], filter: { type: "lowpass", from: 1600, q: 0.8 }, peak: 0.2, attack: 0.1, length: 1.1 },
    lead: { oscs: [{ type: "square", ratio: 1 }, { type: "sawtooth", ratio: 1.005 }], filter: { type: "lowpass", from: 2500, to: 1200, time: 0.3, q: 2 }, vibrato: { rate: 5, depth: 0.008 }, peak: 0.26, attack: 0.015, hold: 0.18, length: 0.42 },
    sparkle: { oscs: [{ type: "sawtooth", ratio: 1 }], filter: { type: "lowpass", from: 4200, to: 1400, time: 0.09 }, peak: 0.2, attack: 0.003, length: 0.18 },
  },
  // Round upright bass (audible octave body), electric piano chords, warm breathy lead, music box on top.
  lofi: {
    bass: { oscs: [{ type: "sine", ratio: 1 }, { type: "triangle", ratio: 2, level: 0.7 }], filter: { type: "lowpass", from: 760, to: 280, time: 0.28 }, peak: 0.52, attack: 0.012, length: 0.45 },
    pad: { oscs: [{ type: "sine", ratio: 1 }, { type: "sine", ratio: 2, level: 0.3 }], bell: { depth: 0.35, time: 0.35 }, filter: { type: "lowpass", from: 1800 }, peak: 0.32, attack: 0.01, length: 0.95 },
    lead: { oscs: [{ type: "triangle", ratio: 1 }, { type: "sine", ratio: 2, level: 0.22 }], filter: { type: "lowpass", from: 2000, to: 1100, time: 0.3 }, vibrato: { rate: 4.2, depth: 0.006 }, peak: 0.34, attack: 0.02, length: 0.5 },
    sparkle: { oscs: [{ type: "sine", ratio: 1 }], bell: { depth: 0.85, time: 0.08 }, peak: 0.22, attack: 0.003, length: 0.45 },
  },
  // Everything slow to rise and long to fade: warm sub+octave bass, wide pads, flute-like lead, glass bells.
  ambient: {
    bass: { oscs: [{ type: "sine", ratio: 1 }, { type: "triangle", ratio: 2, level: 0.45 }], filter: { type: "lowpass", from: 600, to: 240, time: 0.5 }, peak: 0.48, attack: 0.05, length: 0.9 },
    pad: { oscs: [{ type: "triangle", ratio: 1 }, { type: "sine", ratio: 1.004 }], filter: { type: "lowpass", from: 1400 }, peak: 0.28, attack: 0.25, length: 1.8 },
    lead: { oscs: [{ type: "sine", ratio: 1 }, { type: "triangle", ratio: 1, level: 0.5 }], vibrato: { rate: 3.5, depth: 0.005 }, peak: 0.3, attack: 0.05, length: 0.75 },
    sparkle: { oscs: [{ type: "sine", ratio: 1 }], bell: { depth: 0.4, time: 0.5 }, peak: 0.2, attack: 0.01, length: 1.0 },
  },
  cumbia: {
    // Authentic Cumbia band: punchy audible electric tumbado bass (strong 2nd/3rd harmonics), dry crisp offbeat piano/guitarra, woody 3-reed Hohner accordion, bright marimba.
    bass: { oscs: [{ type: "sine", ratio: 1 }, { type: "triangle", ratio: 2, level: 0.85 }, { type: "sawtooth", ratio: 2, level: 0.25 }], filter: { type: "lowpass", from: 920, to: 320, time: 0.22, q: 1.4 }, peak: 0.56, attack: 0.005, length: 0.28 },
    pad: { oscs: [{ type: "triangle", ratio: 1 }, { type: "sawtooth", ratio: 2, level: 0.4 }, { type: "square", ratio: 1, level: 0.22 }], filter: { type: "lowpass", from: 2600, to: 1100, time: 0.09, q: 1.2 }, peak: 0.34, attack: 0.003, length: 0.12 },
    lead: { oscs: [{ type: "sawtooth", ratio: 1 }, { type: "sawtooth", ratio: 1.004, level: 0.8 }, { type: "triangle", ratio: 0.996, level: 0.8 }], filter: { type: "lowpass", from: 3400, to: 1900, time: 0.26, q: 1.5 }, vibrato: { rate: 5.4, depth: 0.008 }, peak: 0.38, attack: 0.012, hold: 0.18, length: 0.4 },
    sparkle: { oscs: [{ type: "triangle", ratio: 1 }, { type: "sine", ratio: 2, level: 0.35 }], filter: { type: "lowpass", from: 4800 }, peak: 0.32, attack: 0.003, length: 0.2 },
  },
};

/**
 * Each kit's level, balanced so every genre sits full and punchy across phones, laptops, and speakers.
 */
export const KIT_LEVEL: Record<VibeId, number> = { house: 1.15, cumbia: 1.05, synthwave: 0.95, lofi: 1.05, ambient: 0.85 };

const QUIET = 0.001;

/** Plays one note. `gain` already holds the 1/sqrt(N) scaling. `stretch` lets a last chord ring. */
export function playNote(ctx: Tone.BaseContext, out: Tone.ToneAudioNode, patch: Patch, hz: number, gain: number, time: number, brightness = 0.25, stretch = 1) {
  const length = patch.length * stretch;
  const end = time + length;
  const amp = ctx.createGain();
  const peak = Math.max(QUIET, patch.peak * gain);
  amp.gain.setValueAtTime(QUIET, time);
  // Straight up, curved down. A curved rise stays silent for most of the pad's slow attack.
  amp.gain.linearRampToValueAtTime(peak, time + patch.attack);
  if (patch.hold) amp.gain.linearRampToValueAtTime(peak * 0.85, time + patch.hold * stretch);
  amp.gain.exponentialRampToValueAtTime(QUIET, end);
  Tone.connect(amp, out);

  let into: AudioNode = amp;
  if (patch.filter) {
    const { type, from, to, time: sweep = 0.2, q = 0.7 } = patch.filter;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.Q.value = q;
    // One person gets the patch exactly as written. Agreement opens it up to half as far again.
    const open = from * (1 + 0.5 * (brightness - 0.25) / 0.75);
    filter.frequency.setValueAtTime(open, time);
    if (to) filter.frequency.exponentialRampToValueAtTime(to, time + sweep * stretch);
    filter.connect(amp);
    into = filter;
  }

  const stop = end + 0.02;
  const tone = (type: OscillatorType, freq: number) => {
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, time);
    osc.start(time);
    osc.stop(stop);
    return osc;
  };
  const voices = patch.oscs.map(({ type, ratio, level = 1 }) => {
    const osc = tone(type, hz * ratio);
    if (level === 1) osc.connect(into);
    else {
      const g = ctx.createGain();
      g.gain.value = level;
      osc.connect(g).connect(into);
    }
    return osc;
  });
  const bend = (freq: number, from: number, to?: number, over = 0) => {
    const depth = ctx.createGain();
    depth.gain.setValueAtTime(from, time);
    if (to) depth.gain.exponentialRampToValueAtTime(to, time + over);
    tone("sine", freq).connect(depth);
    for (const v of voices) depth.connect(v.frequency);
  };
  if (patch.vibrato) bend(patch.vibrato.rate, hz * patch.vibrato.depth);
  if (patch.bell) bend(hz * 2, hz * patch.bell.depth, 1, patch.bell.time);
  voices[0].onended = () => amp.disconnect();
}

/** A noise hit dies away to about a hundredth of its level. */
const fade = (t: number) => 0.012 ** t;
/** A scraped gourd: each ridge rises quickly, then falls to a fifth. */
const ridges = (count: number) => (t: number) => {
  const at = (t * count) % 1;
  return at < 0.35 ? 0.18 + 0.82 * (at / 0.35) : 1 - 0.82 * ((at - 0.35) / 0.65);
};

type NoiseName = "hat" | "clap" | "guiroLong" | "guiroShort";
const NOISE: Record<NoiseName, { seconds: number; shape: (t: number) => number; filter: BiquadFilterType; hz: number; q: number }> = {
  hat: { seconds: 0.04, shape: fade, filter: "highpass", hz: 7500, q: 0.7 },
  clap: { seconds: 0.09, shape: fade, filter: "bandpass", hz: 1800, q: 1.2 },
  guiroLong: { seconds: 0.12, shape: ridges(10), filter: "bandpass", hz: 4200, q: 1.9 },
  guiroShort: { seconds: 0.048, shape: ridges(4), filter: "bandpass", hz: 5400, q: 2.1 },
};

/** The drum kit. `room` is the reverb send, used for claps and congas. */
export class Drumkit {
  private buffers = new Map<NoiseName, AudioBuffer>();

  constructor(private ctx: Tone.BaseContext, private out: Tone.ToneAudioNode, private room: Tone.ToneAudioNode) {}

  /** A pitched hit that drops from one frequency to another: kick and congas. */
  private drop(from: number, to: number, fall: number, length: number, gain: number, time: number, wet = false) {
    const osc = this.ctx.createOscillator();
    const amp = this.ctx.createGain();
    osc.frequency.setValueAtTime(from, time);
    osc.frequency.exponentialRampToValueAtTime(to, time + fall);
    amp.gain.setValueAtTime(gain, time);
    amp.gain.exponentialRampToValueAtTime(QUIET, time + length);
    osc.connect(amp);
    Tone.connect(amp, this.out);
    if (wet) Tone.connect(amp, this.room);
    osc.start(time);
    osc.stop(time + length + 0.01);
    osc.onended = () => amp.disconnect();
  }

  private noise(name: NoiseName, gain: number, time: number, wet = false) {
    const { seconds, shape, filter: type, hz, q } = NOISE[name];
    let buffer = this.buffers.get(name);
    if (!buffer) {
      const n = Math.round(seconds * this.ctx.sampleRate);
      buffer = this.ctx.createBuffer(1, n, this.ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < n; i++) data[i] = (Math.random() * 2 - 1) * shape(i / n);
      this.buffers.set(name, buffer);
    }
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.value = hz;
    filter.Q.value = q;
    const amp = this.ctx.createGain();
    amp.gain.value = gain;
    source.connect(filter).connect(amp);
    Tone.connect(amp, this.out);
    if (wet) Tone.connect(amp, this.room);
    source.start(time);
    source.onended = () => amp.disconnect();
  }

  /** `peak` is the genre's own kick level. */
  kick(v: number, time: number, peak: number) { this.drop(135, 42, 0.09, 0.18, peak * v, time); }
  hat(v: number, time: number) { this.noise("hat", 0.07 * v, time); }
  clap(v: number, time: number) { this.noise("clap", 0.09 * v, time, true); }
  guiro(v: number, time: number, long: boolean) { this.noise(long ? "guiroLong" : "guiroShort", (long ? 0.24 : 0.18) * v, time); }
  congaHigh(v: number, time: number) { this.drop(320 * 1.5, 305, 0.035, 0.12, 0.15 * v, time, true); }
  congaLow(v: number, time: number) { this.drop(210 * 1.4, 195, 0.045, 0.17, 0.14 * v, time, true); }
  /** Metallic Latin campana (cowbell) using dual detuned square harmonics. */
  cowbell(v: number, time: number) {
    const bp = this.ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(760, time);
    bp.Q.value = 3.2;
    const amp = this.ctx.createGain();
    amp.gain.setValueAtTime(0.085 * v, time);
    amp.gain.exponentialRampToValueAtTime(QUIET, time + 0.11);
    bp.connect(amp);
    Tone.connect(amp, this.out);
    const o1 = this.ctx.createOscillator();
    const o2 = this.ctx.createOscillator();
    o1.type = "square";
    o2.type = "square";
    o1.frequency.setValueAtTime(560, time);
    o2.frequency.setValueAtTime(845, time);
    o1.connect(bp);
    o2.connect(bp);
    o1.start(time);
    o2.start(time);
    o1.stop(time + 0.12);
    o2.stop(time + 0.12);
    o1.onended = () => amp.disconnect();
  }
}
