import * as Tone from "tone";
import type { Lane } from "./types";

/**
 * MUSICAL REFACTOR: instruments and drum sounds ported from the SonicCanvas replication spec
 * (sections 5.2 to 5.4), written by another model. Each note is a few plain Web Audio nodes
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

export const KITS: Record<"synth" | "cumbia", Record<Lane, Patch>> = {
  synth: {
    bass: { oscs: [{ type: "sawtooth", ratio: 1 }], filter: { type: "lowpass", from: 520, to: 115, time: 0.28, q: 2.5 }, peak: 0.34, attack: 0.01, length: 0.38 },
    pad: { oscs: [{ type: "triangle", ratio: 1 }, { type: "sine", ratio: 1.004 }], filter: { type: "lowpass", from: 1400 }, peak: 0.22, attack: 0.07, length: 0.85 },
    lead: { oscs: [{ type: "sawtooth", ratio: 1 }], filter: { type: "lowpass", from: 2600, to: 580, time: 0.24, q: 3.2 }, peak: 0.23, attack: 0.008, length: 0.34 },
    sparkle: { oscs: [{ type: "sine", ratio: 1 }], bell: { depth: 0.6, time: 0.16 }, peak: 0.16, attack: 0.005, length: 0.28 },
  },
  cumbia: {
    // Tumbado bass, organ montuno, sonidera accordion, marimba.
    bass: { oscs: [{ type: "triangle", ratio: 2 }, { type: "sine", ratio: 1 }], filter: { type: "lowpass", from: 620, to: 190, time: 0.22 }, peak: 0.36, attack: 0.008, length: 0.32 },
    pad: { oscs: [{ type: "square", ratio: 1 }, { type: "triangle", ratio: 2 }], filter: { type: "bandpass", from: 1350, q: 1.4 }, peak: 0.22, attack: 0.006, length: 0.21 },
    lead: { oscs: [{ type: "sawtooth", ratio: 1 }, { type: "square", ratio: 1.006 }], filter: { type: "lowpass", from: 2800, to: 1450, time: 0.28, q: 2 }, vibrato: { rate: 5.6, depth: 0.011 }, peak: 0.13, attack: 0.012, hold: 0.16, length: 0.36 },
    sparkle: { oscs: [{ type: "triangle", ratio: 1 }], peak: 0.22, attack: 0.004, length: 0.16 },
  },
};

const QUIET = 0.001;

/** Plays one note. `gain` already holds the 1/sqrt(N) scaling. `stretch` lets a last chord ring. */
export function playNote(ctx: Tone.BaseContext, out: Tone.ToneAudioNode, patch: Patch, hz: number, gain: number, time: number, brightness = 0, stretch = 1) {
  const length = patch.length * stretch;
  const end = time + length;
  const amp = ctx.createGain();
  const peak = Math.max(QUIET, patch.peak * gain);
  amp.gain.setValueAtTime(QUIET, time);
  amp.gain.exponentialRampToValueAtTime(peak, time + patch.attack);
  if (patch.hold) amp.gain.linearRampToValueAtTime(peak * 0.85, time + patch.hold * stretch);
  amp.gain.exponentialRampToValueAtTime(QUIET, end);
  Tone.connect(amp, out);

  let into: AudioNode = amp;
  if (patch.filter) {
    const { type, from, to, time: sweep = 0.2, q = 0.7 } = patch.filter;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.Q.value = q;
    // Cells many people agree on open up a little brighter.
    const open = from * (1 + 0.5 * brightness);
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

type NoiseName = "hat" | "clap" | "guiroLong" | "guiroShort";
const NOISE: Record<NoiseName, { seconds: number; shape: (t: number) => number; filter: BiquadFilterType; hz: number; q: number }> = {
  hat: { seconds: 0.04, shape: (t) => (1 - t) ** 2, filter: "highpass", hz: 7500, q: 0.7 },
  clap: { seconds: 0.09, shape: (t) => (1 - t) ** 2.5, filter: "bandpass", hz: 1800, q: 0.9 },
  // A scraped gourd: noise chopped into ridges.
  guiroLong: { seconds: 0.11, shape: (t) => (0.5 - 0.5 * Math.cos(t * 8 * 2 * Math.PI)) * (1 - 0.4 * t), filter: "bandpass", hz: 3800, q: 1.2 },
  guiroShort: { seconds: 0.048, shape: (t) => (0.5 - 0.5 * Math.cos(t * 4 * 2 * Math.PI)) * (1 - 0.4 * t), filter: "bandpass", hz: 4600, q: 1.2 },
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

  kick(v: number, time: number) { this.drop(135, 42, 0.09, 0.18, 0.28 * v, time); }
  hat(v: number, time: number) { this.noise("hat", 0.07 * v, time); }
  clap(v: number, time: number) { this.noise("clap", 0.09 * v, time, true); }
  guiro(v: number, time: number, long: boolean) { this.noise(long ? "guiroLong" : "guiroShort", 0.11 * v, time); }
  congaHigh(v: number, time: number) { this.drop(290 * 1.45, 290, 0.045, 0.15, 0.12 * v, time, true); }
  congaLow(v: number, time: number) { this.drop(215 * 1.45, 215, 0.045, 0.15, 0.09 * v, time, true); }
}
