/**
 * Voice notes: clean up and find the pitch on the phone, then sing it back on any note.
 * Everything here works on mono samples at VOICE_RATE.
 */

export const VOICE_RATE = 16000;
export const MAX_VOICE_SECONDS = 2.2;
/** Added sounds keep more of their treble. Four seconds at this rate fit the 200 KB upload limit. */
export const SAMPLE_RATE = 24000;
export const MAX_SAMPLE_SECONDS = 4;
const SILENCE_RMS = 0.015;
const PEAK = 0.85;
const FADE_SECONDS = 0.018;
const MIN_HZ = 75;
const MAX_HZ = 950;
/** At least this share of the clip must have a pitch to count as sung or spoken. Claps have none. */
export const VOICED_SHARE = 0.2;

const rms = (x: Float32Array, from: number, to: number) => {
  let sum = 0;
  for (let i = from; i < to; i++) sum += x[i] * x[i];
  return Math.sqrt(sum / Math.max(1, to - from));
};

/** Cut the silence at both ends, set the peak to 0.85 and fade the edges so nothing clicks. */
export function trimAndNormalize(x: Float32Array, rate = VOICE_RATE, seconds = MAX_VOICE_SECONDS): Float32Array {
  const win = Math.round(rate * 0.01);
  let start = 0;
  let end = x.length;
  while (start + win < end && rms(x, start, start + win) < SILENCE_RMS) start += win;
  while (end - win > start && rms(x, end - win, end) < SILENCE_RMS) end -= win;
  const out = x.slice(start, Math.min(end, start + Math.round(seconds * rate)));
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

/** A voice cut into single pitch periods, ready to be sung on another note. */
export interface Voice {
  samples: Float32Array;
  rate: number;
  /** The typical pitch, as the middle value over the whole clip. 0 when there is none. */
  hz: number;
  /** 0-1, how much of the clip has a pitch. */
  voiced: number;
  marks: { at: number; period: number; voiced: boolean }[];
}

/** Follow the pitch every 10 ms and mark where each vibration of the voice starts. */
export function analyseVoice(x: Float32Array, rate = VOICE_RATE): Voice {
  const size = 1024;
  const hop = Math.round(rate * 0.01);
  let peak = 0;
  for (const v of x) peak = Math.max(peak, Math.abs(v));
  const track: number[] = [];
  let loud = 0;
  for (let i = 0; i < x.length; i += hop) {
    const at = Math.max(0, Math.min(x.length - size, i - (size >> 1)));
    if (rms(x, i, Math.min(x.length, i + hop)) < peak * 0.04) { track.push(0); continue; }
    loud++;
    const p = yin(x, at, rate, size);
    track.push(p.confidence > 0.6 && p.hz >= MIN_HZ && p.hz <= MAX_HZ ? p.hz : 0);
  }
  const found = track.filter(Boolean).sort((a, b) => a - b);
  const hz = found.length ? found[found.length >> 1] : 0;
  // Drop octave mistakes.
  const steady = track.map((f) => (f > hz / 1.8 && f < hz * 1.8 ? f : 0));
  const voiced = loud ? steady.filter(Boolean).length / loud : 0;

  const marks: Voice["marks"] = [];
  const idle = rate / (hz || 150);
  let pos = 0;
  while (pos < x.length) {
    const f = steady[Math.min(steady.length - 1, Math.round(pos / hop))];
    const period = f ? rate / f : idle;
    let at = Math.round(pos);
    if (f) {
      // Snap to the local peak, so every grain starts at the same point of the wave.
      const reach = Math.floor(period * (marks.at(-1)?.voiced ? 0.2 : 0.5));
      for (let i = Math.max(0, at - reach), hi = at + reach; i <= hi && i < x.length; i++) if (x[i] > x[at]) at = i;
    }
    if (marks.length && at <= marks[marks.length - 1].at) at = Math.round(pos);
    marks.push({ at, period, voiced: !!f });
    pos = at + period;
  }
  return { samples: x, rate, hz, voiced, marks };
}

/**
 * The auto-tune. Re-sings a voice on exactly `hz`: the same length, the same vowels, one steady
 * note. It lays the single periods back down at the spacing of the new note (pitch-synchronous
 * overlap-add). Changing playback speed instead would make high notes squeaky and short.
 * Consonants have no pitch, so they pass through untouched.
 */
export function singAt({ samples: x, rate, marks }: Voice, hz: number): Float32Array {
  const out = new Float32Array(x.length);
  const weight = new Float32Array(x.length);
  let m = 0;
  for (let t = marks[0]?.at ?? x.length; t < x.length; ) {
    while (m + 1 < marks.length && Math.abs(marks[m + 1].at - t) <= Math.abs(marks[m].at - t)) m++;
    const { at, period, voiced } = marks[m];
    const half = Math.round(period);
    const to = Math.round(t);
    for (let k = -half; k <= half; k++) {
      const src = at + k;
      const dst = to + k;
      if (src < 0 || dst < 0 || src >= x.length || dst >= x.length) continue;
      const w = 0.5 + 0.5 * Math.cos((Math.PI * k) / half);
      out[dst] += x[src] * w;
      weight[dst] += w;
    }
    t += voiced ? rate / hz : period;
  }
  for (let i = 0; i < out.length; i++) out[i] /= Math.max(weight[i], 0.7);
  return out;
}

/** How strongly a sound is made to ring on its note: a sound that has a pitch, and one that is only noise. */
export const RING_PITCHED = 0.6;
export const RING_NOISE = 0.97;
/** A ringing noise may carry on a little after the sound itself is over. */
const RING_TAIL_SECONDS = 0.4;

/**
 * Makes a sound harmonic. It runs around a loop exactly one vibration of the note long, like a
 * plucked string: whatever fits the note builds up and everything between its harmonics fades. At
 * RING_NOISE even a hiss or a clap comes out as that note. Comes back as loud as it went in.
 */
export function ringAt(x: Float32Array, rate: number, hz: number, strength: number): Float32Array {
  const noise = strength >= RING_NOISE;
  const out = new Float32Array(x.length + (noise ? Math.round(RING_TAIL_SECONDS * rate) : 0));
  const period = rate / hz;
  const past = (at: number) => {
    const i = Math.floor(at);
    return i < 0 ? 0 : out[i] + (out[i + 1] - out[i]) * (at - i);
  };
  // Hiss above the sixth harmonic adds no note, only noise.
  const soft = noise ? 1 - Math.exp((-2 * Math.PI * 6 * hz) / rate) : 1;
  let dull = 0;
  for (let i = 0; i < out.length; i++) {
    dull += soft * ((x[i] ?? 0) - dull);
    // The average of two points around one period ago darkens each round without changing the pitch.
    out[i] = dull + strength * 0.5 * (past(i - period - 0.5) + past(i - period + 0.5));
  }
  let peak = 0;
  for (const v of out) peak = Math.max(peak, Math.abs(v));
  const level = Math.min(rms(x, 0, x.length) / (rms(out, 0, x.length) || 1), PEAK / (peak || 1));
  for (let i = 0; i < out.length; i++) out[i] *= level;
  return out;
}

/**
 * Which note a voice sings: its height on the field picks from the notes allowed over this chord,
 * spread around the singer's own pitch. Bottom is about 8 semitones below it, top is an octave above.
 */
export function voiceNote(pool: number[], hz: number, up: number): number {
  const own = 69 + 12 * Math.log2(hz / 440);
  const notes: number[] = [];
  for (let midi = Math.ceil(own - 8); midi <= own + 12; midi++) if (pool.includes(((midi % 12) + 12) % 12)) notes.push(midi);
  return notes[Math.min(notes.length - 1, Math.max(0, Math.floor(up * notes.length)))];
}

/**
 * Two more notes for the same voice to sing along with itself, like a small choir: the next ones
 * up that are at least a third apart. All from the allowed notes, so the stack is a real chord.
 */
export function harmonyFor(pool: number[], midi: number): number[] {
  const out: number[] = [];
  for (let next = midi + 3; out.length < 2 && next <= midi + 12; next++) {
    if (pool.includes(next % 12) && next - (out[0] ?? midi) >= 3) out.push(next);
  }
  return out;
}

export interface ProcessedVoice {
  samples: Float32Array;
  hz: number;
  melodic: boolean;
}

/** The phone-side pipeline. Returns null when the recording is silent or too short. */
export function processVoice(raw: Float32Array, rate = VOICE_RATE): ProcessedVoice | null {
  const samples = trimAndNormalize(raw, rate);
  if (samples.length < rate * 0.06) return null;
  const { hz, voiced, marks } = analyseVoice(samples, rate);
  if (!hz || voiced < VOICED_SHARE) return { samples, hz: 0, melodic: false };
  // Keep the part with the voice in it, with a little room for the consonants around it.
  const sung = marks.filter((m) => m.voiced);
  const from = Math.max(0, Math.round(sung[0].at - rate * 0.1));
  const to = Math.round(sung[sung.length - 1].at + rate * 0.15);
  const voice = trimAndNormalize(samples.slice(from, to), rate);
  return { samples: voice.length >= rate * 0.06 ? voice : samples, hz, melodic: true };
}

/** Cut, levelled and faded here. The engine tunes it, like a voice. Null when it is silent. */
export function processSample(raw: Float32Array): Float32Array | null {
  const samples = trimAndNormalize(raw, SAMPLE_RATE, MAX_SAMPLE_SECONDS);
  return samples.length ? samples : null;
}

/** µ-law, the telephone standard for voice: 8 bits a sample that sound like about 13, so half the size of 16-bit. */
const BIAS = 0x84;
function toMuLaw(x: number): number {
  let n = Math.round(Math.max(-1, Math.min(1, x)) * 0x7fff);
  const sign = n < 0 ? 0x80 : 0;
  if (sign) n = -n;
  n = Math.min(n + BIAS, 0x7fff);
  let exp = 7;
  for (let mask = 0x4000; !(n & mask) && exp > 0; mask >>= 1) exp--;
  return ~(sign | (exp << 4) | ((n >> (exp + 3)) & 0x0f)) & 0xff;
}
function fromMuLaw(byte: number): number {
  const u = ~byte & 0xff;
  const exp = (u >> 4) & 0x07;
  const n = ((((u & 0x0f) << 3) + BIAS) << exp) - BIAS;
  return (u & 0x80 ? -n : n) / 0x8000;
}

/**
 * Whether new recordings are saved as µ-law. Off until every phone in the room can read it: a phone
 * on an older version would hear a µ-law file as noise. Reading it works either way.
 */
export const SAVE_MU_LAW = false;

/** Reads the mono WAV made by encodeWav, 16-bit or µ-law, keeping its own sample rate. */
export function decodeWav(data: ArrayBuffer): Float32Array {
  const v = new DataView(data);
  if (v.getUint16(20, true) === 7) {
    const out = new Float32Array(data.byteLength - 44);
    for (let i = 0; i < out.length; i++) out[i] = fromMuLaw(v.getUint8(44 + i));
    return out;
  }
  const out = new Float32Array((data.byteLength - 44) >> 1);
  for (let i = 0; i < out.length; i++) out[i] = v.getInt16(44 + i * 2, true) / 0x8000;
  return out;
}

/**
 * A WAV every browser can decode, so iPhone/Android format differences never reach anyone else.
 * 16-bit PCM, or µ-law (`muLaw`) for voice notes, which halves the download.
 */
export function encodeWav(channels: Float32Array[], rate: number, muLaw = false): Blob {
  const frames = channels[0].length;
  const width = muLaw ? 1 : 2;
  const bytes = frames * channels.length * width;
  const v = new DataView(new ArrayBuffer(44 + bytes));
  const text = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  text(0, "RIFF"); v.setUint32(4, 36 + bytes, true); text(8, "WAVEfmt ");
  v.setUint32(16, 16, true); v.setUint16(20, muLaw ? 7 : 1, true); v.setUint16(22, channels.length, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * channels.length * width, true);
  v.setUint16(32, channels.length * width, true); v.setUint16(34, width * 8, true);
  text(36, "data"); v.setUint32(40, bytes, true);
  let o = 44;
  for (let i = 0; i < frames; i++) {
    for (const ch of channels) {
      if (muLaw) v.setUint8(o, toMuLaw(ch[i]));
      else v.setInt16(o, Math.max(-1, Math.min(1, ch[i])) * 0x7fff, true);
      o += width;
    }
  }
  return new Blob([v], { type: "audio/wav" });
}
