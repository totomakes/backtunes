/**
 * Voice notes: clean up, find the pitch, flatten it, and re-tune it to the chord.
 * Runs on the phone before upload. Everything here works on mono samples at VOICE_RATE.
 */

export const VOICE_RATE = 22050;
export const MAX_VOICE_SECONDS = 2.2;
const SILENCE_RMS = 0.015;
const PEAK = 0.85;
const FADE_SECONDS = 0.018;
const MIN_HZ = 75;
const MAX_HZ = 950;
/** At or above this we treat the sound as sung; below it as percussion (claps, "tss"). */
export const MELODIC_CONFIDENCE = 0.45;

const rms = (x: Float32Array, from: number, to: number) => {
  let sum = 0;
  for (let i = from; i < to; i++) sum += x[i] * x[i];
  return Math.sqrt(sum / Math.max(1, to - from));
};

/** Cut the silence at both ends, set the peak to 0.85 and fade the edges so nothing clicks. */
export function trimAndNormalize(x: Float32Array, rate = VOICE_RATE): Float32Array {
  const win = Math.round(rate * 0.01);
  let start = 0;
  let end = x.length;
  while (start + win < end && rms(x, start, start + win) < SILENCE_RMS) start += win;
  while (end - win > start && rms(x, end - win, end) < SILENCE_RMS) end -= win;
  const out = x.slice(start, Math.min(end, start + Math.round(MAX_VOICE_SECONDS * rate)));
  let peak = 0;
  for (const s of out) peak = Math.max(peak, Math.abs(s));
  if (peak < SILENCE_RMS) return new Float32Array(0);
  const fade = Math.min(Math.round(rate * FADE_SECONDS), out.length >> 1);
  for (let i = 0; i < out.length; i++) {
    const edge = Math.min(i, out.length - 1 - i);
    const hann = edge < fade ? 0.5 - 0.5 * Math.cos((Math.PI * edge) / fade) : 1;
    out[i] *= (PEAK / peak) * hann;
  }
  return out;
}

export interface Pitch {
  hz: number;
  /** 1 = perfectly periodic, 0 = noise. */
  confidence: number;
}

/** YIN pitch detection on the window starting at `at`. */
export function yin(x: Float32Array, at: number, rate = VOICE_RATE, size = 1024): Pitch {
  const maxLag = Math.min(Math.floor(rate / MIN_HZ), size >> 1);
  const minLag = Math.max(2, Math.floor(rate / MAX_HZ));
  const n = size - maxLag;
  if (at < 0 || at + size > x.length) return { hz: 0, confidence: 0 };

  // Cumulative mean normalised difference.
  const d = new Float32Array(maxLag + 1);
  d[0] = 1;
  let running = 0;
  for (let lag = 1; lag <= maxLag; lag++) {
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const diff = x[at + i] - x[at + i + lag];
      sum += diff * diff;
    }
    running += sum;
    d[lag] = running > 0 ? (sum * lag) / running : 1;
  }

  // First dip under the threshold, otherwise the deepest one.
  let best = -1;
  for (let lag = minLag; lag < maxLag; lag++) {
    if (d[lag] < 0.15) {
      while (lag + 1 < maxLag && d[lag + 1] < d[lag]) lag++;
      best = lag;
      break;
    }
  }
  if (best < 0) {
    best = minLag;
    for (let lag = minLag; lag < maxLag; lag++) if (d[lag] < d[best]) best = lag;
  }
  // Parabolic interpolation for a fraction-of-a-sample lag.
  const a = d[best - 1], b = d[best], c = d[best + 1];
  const curve = a - 2 * b + c;
  const lag = best + (curve > 0 ? (a - c) / (2 * curve) : 0);
  return { hz: rate / lag, confidence: Math.max(0, Math.min(1, 1 - b)) };
}

/** Pitch of a whole clip: YIN on its loudest window. */
export function detectPitch(x: Float32Array, rate = VOICE_RATE): Pitch {
  const size = 1024;
  if (x.length < size) return { hz: 0, confidence: 0 };
  let at = 0;
  let loudest = -1;
  for (let i = 0; i + size <= x.length; i += size >> 2) {
    const level = rms(x, i, i + size);
    if (level > loudest) [loudest, at] = [level, i];
  }
  return yin(x, at, rate, size);
}

/**
 * The auto-tune: hold a wandering voice on one steady pitch without changing its length.
 * Pitch-synchronous overlap-add: cut the voice into two-period grains, then lay the same
 * grains back down at perfectly even spacing. Unvoiced parts (s, t, breath) pass through.
 */
export function flattenPitch(x: Float32Array, hz: number, rate = VOICE_RATE): Float32Array {
  const hop = Math.round(rate * 0.01);
  const track: number[] = [];
  for (let i = 0; i < x.length; i += hop) {
    const p = yin(x, Math.max(0, Math.min(x.length - 1024, i - 512)), rate);
    // Ignore octave errors and anything too noisy to have a pitch.
    const ok = p.confidence > 0.6 && p.hz > hz / 1.8 && p.hz < hz * 1.8;
    track.push(ok ? p.hz : 0);
  }
  const hzAt = (i: number) => track[Math.min(track.length - 1, Math.max(0, Math.round(i / hop)))];

  // Analysis marks: one per period, snapped to the local waveform peak.
  const marks: { at: number; period: number; voiced: boolean }[] = [];
  const idle = rate / hz;
  let pos = 0;
  while (pos < x.length) {
    const f = hzAt(pos);
    const period = f ? rate / f : idle;
    let at = Math.round(pos);
    if (f) {
      const reach = Math.floor(period * (marks.at(-1)?.voiced ? 0.2 : 0.5));
      for (let i = Math.max(0, at - reach), hi = at + reach; i <= hi && i < x.length; i++) {
        if (x[i] > x[at]) at = i;
      }
    }
    if (marks.length && at <= marks[marks.length - 1].at) at = Math.round(pos);
    marks.push({ at, period, voiced: !!f });
    pos = at + period;
  }

  // Synthesis: even spacing at the target period.
  const out = new Float32Array(x.length);
  const weight = new Float32Array(x.length);
  let m = 0;
  for (let t = marks[0]?.at ?? 0; t < x.length; ) {
    while (m + 1 < marks.length && Math.abs(marks[m + 1].at - t) <= Math.abs(marks[m].at - t)) m++;
    const { at, period } = marks[m];
    const half = Math.round(period);
    for (let k = -half; k <= half; k++) {
      const src = at + k;
      const dst = Math.round(t) + k;
      if (src < 0 || dst < 0 || src >= x.length || dst >= x.length) continue;
      const w = 0.5 + 0.5 * Math.cos((Math.PI * k) / half);
      out[dst] += x[src] * w;
      weight[dst] += w;
    }
    t += rate / hz;
  }
  for (let i = 0; i < out.length; i++) if (weight[i] > 0.1) out[i] /= Math.max(weight[i], 0.5);
  return out;
}

export interface ProcessedVoice {
  samples: Float32Array;
  hz: number;
  confidence: number;
  melodic: boolean;
}

/** The full phone-side pipeline. Returns null when the recording is silent or too short. */
export function processVoice(raw: Float32Array, rate = VOICE_RATE): ProcessedVoice | null {
  const clean = trimAndNormalize(raw, rate);
  if (clean.length < rate * 0.06) return null;
  const { hz, confidence } = detectPitch(clean, rate);
  const melodic = confidence >= MELODIC_CONFIDENCE && hz > 0;
  const samples = melodic ? trimAndNormalize(flattenPitch(clean, hz, rate), rate) : clean;
  return { samples: samples.length ? samples : clean, hz, confidence, melodic };
}

/**
 * Playback rate that puts a clip sung at `hz` on the target note. The target is moved by
 * octaves until it is as close as possible, so the rate stays within 0.71-1.41 and
 * nobody turns into a chipmunk.
 */
export function tuneRate(hz: number, targetHz: number): number {
  if (!(hz > 0)) return 1;
  const octaves = Math.log2(targetHz / hz);
  return 2 ** (octaves - Math.round(octaves));
}

/** 16-bit PCM WAV. Every browser can decode it, so iPhone/Android format differences never reach the Stage. */
export function encodeWav(channels: Float32Array[], rate: number): Blob {
  const frames = channels[0].length;
  const bytes = frames * channels.length * 2;
  const v = new DataView(new ArrayBuffer(44 + bytes));
  const text = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  text(0, "RIFF"); v.setUint32(4, 36 + bytes, true); text(8, "WAVEfmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, channels.length, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * channels.length * 2, true);
  v.setUint16(32, channels.length * 2, true); v.setUint16(34, 16, true);
  text(36, "data"); v.setUint32(40, bytes, true);
  let o = 44;
  for (let i = 0; i < frames; i++) {
    for (const ch of channels) {
      v.setInt16(o, Math.max(-1, Math.min(1, ch[i])) * 0x7fff, true);
      o += 2;
    }
  }
  return new Blob([v], { type: "audio/wav" });
}
