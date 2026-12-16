import * as Tone from "tone";
import { baseVoicings, keepApart, melodyPool, midiToHz, pitchTable, rub, thirdBelow } from "./harmony";
import { planLoop, type Voice } from "./scheduler";
import { STEPS_PER_BAR, type Dot, type Lane, type Seat } from "./types";
import { seat } from "./field";
import { GLIDE_SECONDS } from "./song";
import { vibeOf, type Vibe } from "./vibes";
import { MAX_SAMPLE_SECONDS, RING_NOISE, RING_PITCHED, SAMPLE_RATE, VOICED_SHARE, VOICE_RATE, analyseVoice, decodeWav, harmonyFor, ringAt, singAt, voiceNote, type Voice as Singer } from "./voice";
import { SECTION_BARS, drumsAt, sectionAt, type Section } from "./conductor";
import { Tape } from "./tape";
import { Drumkit, KITS, KIT_LEVEL, playNote, type Patch } from "./patches";

/** A note that just sounded, for the visuals. `time` is on the audio clock. */
export interface Hit {
  time: number;
  lane: Lane;
  dots: Seat[];
}

/** The state of the music at one moment. `tick` counts 16ths from the start, with a fraction. */
export interface Score {
  seed: number;
  tick: number;
}

interface Clip {
  singer: Singer;
  melodic: boolean;
  /** An added sound. It may ring longer than a voice note. */
  sample: boolean;
  /** The clip sung on each note it has needed so far. Key 0 is the untouched recording. */
  takes: Map<number, Tone.ToneAudioBuffer>;
}

export interface TakeProgress {
  kind: "full" | "loop";
  phase: "waiting" | "intro" | "crowd" | "closing" | "recording" | "saving";
  /** Bars done and total, for the progress bar. */
  bar: number;
  bars: number;
}

export interface TakeResult {
  kind: "full" | "loop";
  channels: Float32Array[];
  rate: number;
}

const INTRO_BARS = 4;
const CLOSING_BARS = 4;
/** Most voice notes sounding together. A new one fades out the oldest. */
const MAX_CLIPS = 3;
/** The sweep filter: fully open, where an intro starts, and where a closing ends. */
const OPEN = 18000;
const INTRO_HZ = 380;
const CLOSING_HZ = 600;
/** Master level after the compressor. The document says 0.88; 3 dB more keeps phones loud enough. */
const LEVEL = 1.25;

/** A faint triangle tone under sung notes, gluing the voice to the chord. */
const SHIMMER: Patch = { oscs: [{ type: "triangle", ratio: 1 }], peak: 0.11, attack: 0.02, length: 0.6 };
/** Claps and noise have no pitch of their own. They ring on the chord, around this one. */
const NO_PITCH_HZ = 220;
/** Longest a voice note rings, so a crowd of them stays clear. */
const CLIP_SECONDS = 1.8;
/** Chord order in a breakdown: the second, third, second and fourth chord, then home. */
const BREAKDOWN_CHORDS = [1, 2, 1, 3];

/** Reverb impulse: two seconds of decaying stereo noise. Built in code, so nothing to download. */
function impulse(seconds: number, decay: number): Tone.ToneAudioBuffer {
  const rate = Tone.getContext().sampleRate;
  const n = Math.round(seconds * rate);
  const make = () => Float32Array.from({ length: n }, (_, i) => (Math.random() * 2 - 1) * (1 - i / n) ** decay);
  return Tone.ToneAudioBuffer.fromArray([make(), make()]);
}

/**
 * The instrument on every device. Plays the drums, asks the scheduler which dots sound on each
 * step, turns rows into pitches for the current chord, and mixes it all.
 *
 * MUSICAL REFACTOR: master bus, effects, instruments and the shape of a full take follow another
 * model's document (AUDIO_SYSTEM.md, sections 3, 5 and 6). The base is drums only, so
 * every note you hear comes from a dot.
 */
export class Engine {
  /** Kept so nodes made later land in the same context, live or offline. */
  private ctx = Tone.getContext();
  private vibe: Vibe = vibeOf("house");
  private nextVibe: Vibe | null = null;
  private pitches = pitchTable(this.vibe);
  /** The piano's offbeat chord shapes, one per chord of the genre. */
  private base = baseVoicings(this.vibe.chords);
  private dots: Dot[] = [];
  private placedAt = new Map<string, number>();
  private plan: Voice[][] = [];
  private planKey = "";
  private dirty = true;
  private tick = 0;
  /** Every session takes its own route through the sections. */
  private seed = Math.floor(Math.random() * 1e9);
  private section: Section = sectionAt(0, 0, this.vibe);
  /** Step within the current lap, and laps done. */
  private lapStep = 0;
  private lap = 0;
  private hits: Hit[] = [];
  private marks: { time: number; step: number; bar: number; tick: number }[] = [];
  private clips = new Map<string, Clip>();
  private ringing: { parts: { source: Tone.ToneBufferSource; midi: number }[]; clip: Clip; up: number; until: number }[] = [];

  private master = new Tone.Gain(1);
  private sweep = new Tone.Filter({ frequency: OPEN, type: "lowpass", Q: 0.8 });
  private glue = new Tone.Compressor({ threshold: -14, ratio: 6, attack: 0.004, release: 0.16, knee: 18 });
  /** The document has no limiter. It only catches the odd peak, so the speakers never clip. */
  private limit = new Tone.Limiter(-1);
  readonly meter = new Tone.Analyser("fft", 128);

  /** Clean rhythmic groove bed that supports without fighting players' dots. */
  private drums = new Tone.Gain(0.88);
  /** Crowd dots carry 100% of the harmonic melody and sit naturally with the groove. */
  private crowd = new Tone.Gain(1.0);
  private duck = new Tone.Gain(1);
  private toReverb = new Tone.Gain(0.34);
  private toDelay = new Tone.Gain(0.25);
  private delay = new Tone.Delay({ delayTime: 0.375, maxDelay: 1.5 });
  private kit = new Drumkit(this.ctx, this.drums, this.toReverb);
  private lanes: Record<Lane, Tone.Gain> = {
    bass: new Tone.Gain(1), pad: new Tone.Gain(1), lead: new Tone.Gain(1), sparkle: new Tone.Gain(1),
  };
  /** Clips lose their rumble. */
  private sung = new Tone.Filter({ frequency: 180, type: "highpass" });

  private tape: Tape | null = null;
  private take: { kind: "full" | "loop"; start: number; crowdBars: number; startTime: number; finish: boolean } | null = null;
  onTake: (p: TakeProgress | null) => void = () => {};
  onTakeDone: (r: TakeResult) => void = () => {};

  constructor() {
    // Master: rumble cut -> sweep (intro and closing) -> compressor -> level -> limiter.
    const rumble = new Tone.Filter({ frequency: 32, type: "highpass" });
    this.master.chain(rumble, this.sweep, this.glue, new Tone.Gain(LEVEL), this.limit);
    this.limit.toDestination();
    this.limit.connect(this.meter);

    const reverb = new Tone.Convolver({ normalize: true });
    reverb.buffer = impulse(2, 2.7);
    this.toReverb.chain(reverb, new Tone.Filter({ frequency: 4200, type: "lowpass" }), this.master);
    // The band-pass sits inside the loop, so every repeat is thinner and further away.
    const thin = new Tone.Filter({ frequency: 1600, type: "bandpass" });
    this.toDelay.chain(this.delay, thin, this.master);
    thin.chain(new Tone.Gain(0.32), this.delay);

    // Drums stay dry. Everything from the dots ducks a little under the kick.
    this.drums.connect(this.master);
    this.crowd.chain(this.duck, this.master);
    for (const lane of Object.values(this.lanes)) lane.connect(this.crowd);
    this.sung.connect(this.lanes.lead);
    // The bass never touches an effect, so the low end stays tight.
    this.lanes.pad.connect(this.toReverb);
    for (const lane of [this.lanes.lead, this.lanes.sparkle]) lane.fan(this.toReverb, this.toDelay);

    this.applyVibe();
    Tone.getTransport().scheduleRepeat((time) => this.onStep(time), "16n", 0);
  }

  // Control ---------------------------------------------------------------

  /**
   * Must be called from a tap, with nothing awaited before it: browsers refuse sound otherwise.
   * `follow` joins the room's song where it is now.
   */
  async start(follow?: Score) {
    const nav = navigator as Navigator & { audioSession?: { type: string } };
    // 'play-and-record' allows BOTH simultaneous mic recording and playback even if Silent Mode is ON.
    if (nav.audioSession) nav.audioSession.type = "play-and-record";
    const asked = performance.now();
    await Tone.start();
    this.openUp(Tone.now());
    if (follow) {
      const late = (performance.now() - asked) / 1000;
      this.join({ ...follow, tick: follow.tick + late / (15 / this.tempo) });
    } else {
      this.play(0, 0.1);
    }
  }

  private play(tick: number, delay: number) {
    const transport = Tone.getTransport();
    if (transport.state === "started") transport.stop();
    this.tick = tick;
    this.marks = [];
    this.hits = [];
    this.placedAt.clear();
    this.setSection(tick);
    this.dirty = true;
    transport.start(`+${delay}`);
  }

  /** Line up with the room's song. Starts on the next whole step. */
  join({ seed, tick }: Score) {
    this.seed = seed;
    // A little ahead, so the first step can still be scheduled on time.
    const step = 15 / this.tempo;
    const next = Math.ceil(tick + 0.15 / step);
    this.play(next, (next - tick) * step);
  }

  /** Re-align if this engine has wandered off. Small gaps are left alone, and so is a recording. */
  keepUp(other: Score) {
    const here = this.position();
    if (!here || this.take || Tone.getTransport().state !== "started") return;
    const off = Math.abs(here.tick - other.tick) * (15 / this.tempo);
    this.offBy = off > 0.18 ? this.offBy + 1 : 0;
    if (this.seed !== other.seed || this.offBy >= 2) {
      this.offBy = 0;
      this.join(other);
    }
  }
  private offBy = 0;

  stop() {
    Tone.getTransport().stop();
    this.ringing.forEach((r) => r.parts.forEach((p) => p.source.stop()));
    this.ringing = [];
    this.marks = [];
    this.take = null;
    this.tape?.stop();
    this.onTake(null);
  }

  get playing() {
    return Tone.getTransport().state === "started";
  }

  /** Takes effect on the next bar, or at once when nothing is playing. */
  setGenre(id: string) {
    const vibe = vibeOf(id);
    this.nextVibe = vibe.id === this.vibe.id ? null : vibe;
    if (this.nextVibe && Tone.getTransport().state !== "started") this.swapVibe();
  }

  private swapVibe() {
    this.vibe = this.nextVibe!;
    this.nextVibe = null;
    this.applyVibe();
  }

  /**
   * Everything here follows from the seed and the tick alone, so a phone that joins late lands in
   * the same section, on the same lap, as everyone else.
   */
  private setSection(tick: number) {
    const length = SECTION_BARS * STEPS_PER_BAR;
    const n = Math.floor(tick / length);
    this.section = sectionAt(n, this.seed, this.vibe);
    const into = tick - n * length;
    this.lap = n * 1000 + Math.floor(into / this.steps);
    this.lapStep = into % this.steps;
    this.dirty = true;
    this.toReverb.gain.rampTo(0.34 * this.section.space, 0.4);
    this.toDelay.gain.rampTo(0.25 * this.section.space, 0.4);
  }

  setDots(dots: Dot[]) {
    const now = this.lap;
    const known = this.placedAt;
    this.placedAt = new Map(dots.map((d) => [d.id, known.get(d.id) ?? now]));
    this.dots = dots;
    this.dirty = true;
  }

  addClip(id: string, data: ArrayBuffer, sample = false) {
    const samples = decodeWav(data);
    const singer = analyseVoice(samples, sample ? SAMPLE_RATE : VOICE_RATE);
    this.clips.set(id, { singer, sample, melodic: singer.hz > 0 && singer.voiced >= VOICED_SHARE, takes: new Map() });
  }

  /** Silences this device only. The song goes on underneath, and a take being recorded is not affected. */
  mute(on: boolean) {
    this.ctx.destination.mute = on;
  }

  /** This device's loudness, 0 to 1, squared so the slider feels even to the ear. Like mute, it leaves a take as recorded. */
  setVolume(level: number) {
    const v = Math.min(1, Math.max(0, level));
    this.ctx.destination.volume.rampTo(v === 0 ? -Infinity : Tone.gainToDb(v * v), 0.05);
  }

  /** The clip sung on a note, made once and kept. */
  private sungOn(clip: Clip, midi: number): Tone.ToneAudioBuffer {
    let take = clip.takes.get(midi);
    if (!take) {
      const { singer, sample, melodic } = clip;
      const hz = midiToHz(midi);
      let data = melodic ? singAt(singer, hz) : ringAt(singer.samples, singer.rate, hz, RING_NOISE);
      if (melodic && sample) data = ringAt(data, singer.rate, hz, RING_PITCHED);
      const buffer = this.ctx.createBuffer(1, data.length, singer.rate);
      buffer.getChannelData(0).set(data);
      take = new Tone.ToneAudioBuffer(buffer);
      clip.takes.set(midi, take);
    }
    return take;
  }

  private noteFor(clip: Clip, up: number, bar: number) {
    return voiceNote(melodyPool(this.vibe.chords[this.chordOf(bar)], this.vibe.scale), clip.singer.hz || NO_PITCH_HZ, up);
  }

  hasClip(id: string) {
    return this.clips.has(id);
  }

  // Read by the visuals ---------------------------------------------------

  /** Where the beam is right now, as heard (not as scheduled). `phase` is 0-1 from left to right. */
  position(): { phase: number; tick: number } | null {
    if (Tone.getTransport().state !== "started") return null;
    const now = this.ctx.immediate();
    while (this.marks.length > 1 && this.marks[1].time <= now) this.marks.shift();
    const m = this.marks[0];
    if (!m || m.time > now) return null;
    const into = Math.min(1, (now - m.time) / this.stepSeconds);
    return { phase: ((m.step + into) / this.steps) % 1, tick: m.tick + into };
  }

  private get stepSeconds() {
    return 15 / this.tempo;
  }

  /** Seconds for the beam to cross the field once. */
  get lapSeconds() {
    return this.stepSeconds * this.steps;
  }

  /** Hits that became audible since the last call. */
  drainHits(): Hit[] {
    const now = this.ctx.immediate();
    let n = 0;
    while (n < this.hits.length && this.hits[n].time <= now) n++;
    return this.hits.splice(0, n);
  }

  get tempo() {
    return Tone.getTransport().bpm.value;
  }

  /** Currently sounding chord name (e.g. "Am", "E7", "Dm9") for the live HUD pill. */
  get chordName(): string {
    const bar = Math.floor(Math.max(0, this.tick - 1) / STEPS_PER_BAR);
    return this.vibe.chords[this.chordOf(bar)].name;
  }

  /** Subtle musical filter lift when someone drops a crowd reaction. */
  triggerHype() {
    if (!this.playing || this.take) return;
    const now = Tone.now();
    this.sweep.frequency.cancelScheduledValues(now);
    this.sweep.frequency.setValueAtTime(1400, now);
    this.sweep.frequency.exponentialRampToValueAtTime(OPEN, now + 0.55);
  }

  /** Instant tactile audio preview when a player taps to place a dot, so every dot is immediately heard and recognizable. */
  previewDot(x: number, y: number) {
    if (!this.playing || this.take) return;
    const s = seat({ id: "preview", userId: "preview", x, y }, this.steps);
    const bar = Math.floor(Math.max(0, this.tick - 1) / STEPS_PER_BAR);
    const chord = this.pitches[this.chordOf(bar)];
    const hz = midiToHz(chord[s.row]);
    const kit = KITS[this.vibe.kit];
    const lane = s.row < 3 ? "bass" : s.row < 6 ? "pad" : s.row < 13 ? "lead" : "sparkle";
    playNote(this.ctx, this.lanes[lane], kit[lane], hz, 0.72 * KIT_LEVEL[this.vibe.kit], Tone.now() + 0.01, 0.6);
  }

  // Recording -------------------------------------------------------------

  /**
   * "loop": about one minute, cut exactly on the bar, so it repeats without a seam.
   * "full": groove-only intro, the crowd, then a closing that empties out.
   */
  async record(kind: "full" | "loop", crowdBars = 24) {
    if (this.take) return;
    this.tape ??= await Tape.create(this.limit);
    if (this.take || !this.playing) return;
    const bar = Math.floor(this.tick / STEPS_PER_BAR);
    const barSeconds = (60 / this.tempo) * 4;
    // Whole chord cycles only, so the loop's last chord leads back into its first.
    const loopBars = Math.max(1, Math.round(60 / barSeconds / 4)) * 4;
    this.take = {
      kind,
      start: (Math.floor(bar / 4) + 1) * 4,
      crowdBars: kind === "loop" ? loopBars : crowdBars,
      startTime: 0,
      finish: false,
    };
    this.report(bar);
  }

  /** Full take only: go to the closing at the end of the current four bars. */
  finishTake() {
    if (this.take?.kind === "full") this.take.finish = true;
  }

  cancelTake() {
    this.take = null;
    this.tape?.stop();
    this.openUp(Tone.now());
    this.onTake(null);
  }

  private openUp(time: number) {
    this.crowd.gain.cancelScheduledValues(time).rampTo(1.0, 0.1, time);
    this.drums.gain.cancelScheduledValues(time).rampTo(0.88, 0.05, time);
    this.sweep.frequency.cancelScheduledValues(time).rampTo(OPEN, 0.2, time);
  }

  private report(bar: number) {
    const t = this.take;
    if (!t) return;
    const into = bar - t.start;
    const full = t.kind === "full";
    const bars = t.crowdBars + (full ? INTRO_BARS + CLOSING_BARS : 0);
    const phase = into < 0 ? "waiting" : !full ? "recording"
      : into < INTRO_BARS ? "intro" : into < INTRO_BARS + t.crowdBars ? "crowd" : "closing";
    this.onTake({ kind: t.kind, phase, bar: Math.max(0, into), bars });
  }

  /** Runs on the first step of each bar and shapes the take. */
  private arrange(bar: number, time: number) {
    const t = this.take;
    if (!t) return;
    const into = bar - t.start;
    const four = (60 / this.tempo) * 16;
    if (into === 0) {
      t.startTime = time;
      this.tape?.start();
    }
    if (t.kind === "loop") {
      if (into === t.crowdBars) this.saveTake(t.startTime, time);
    } else {
      if (t.finish && into >= INTRO_BARS) {
        t.crowdBars = Math.min(t.crowdBars, Math.ceil((into - INTRO_BARS) / 4) * 4);
      }
      const closing = INTRO_BARS + t.crowdBars;
      if (into === 0) {
        // Intro: groove only, the filter opens over four bars.
        this.crowd.gain.rampTo(0, 0.02, time);
        this.sweep.frequency.setValueAtTime(INTRO_HZ, time);
        this.sweep.frequency.exponentialRampToValueAtTime(OPEN, time + four);
      } else if (into === INTRO_BARS) {
        this.crowd.gain.rampTo(1.0, 0.02, time);
      } else if (into === closing) {
        // Closing: the crowd has stopped, and the filter closes over the drums for two bars.
        this.sweep.frequency.setValueAtTime(OPEN, time);
        this.sweep.frequency.exponentialRampToValueAtTime(CLOSING_HZ, time + four / 2);
      } else if (into === closing + 2) {
        // Then the drums leave too, and one home chord rings into the reverb until the end.
        // Long notes add up, so each is soft enough to sit at the level the crowd had.
        this.drums.gain.rampTo(0, 0.05, time);
        const home = this.pitches[0];
        const kit = KITS[this.vibe.kit];
        for (const row of [3, 4, 5]) playNote(this.ctx, this.lanes.pad, KITS.ambient.pad, midiToHz(home[row]), 0.35, time, 0.25, 3.5);
        playNote(this.ctx, this.lanes.bass, kit.bass, midiToHz(home[0]), 0.35, time, 0.25, 4);
      } else if (into === closing + CLOSING_BARS) {
        this.openUp(time);
        this.saveTake(t.startTime, time);
        return;
      }
    }
    this.report(bar);
  }

  private saveTake(from: number, to: number) {
    const t = this.take!;
    this.take = null;
    this.onTake({ kind: t.kind, phase: "saving", bar: 1, bars: 1 });
    this.tape!.finish(from, to).then((channels) => {
      const rate = Tone.getContext().sampleRate;
      if (t.kind === "full") {
        const fade = Math.round(rate * 1.5);
        for (const ch of channels) {
          for (let i = 1; i <= fade && i <= ch.length; i++) ch[ch.length - i] *= i / fade;
        }
      }
      this.onTake(null);
      this.onTakeDone({ kind: t.kind, channels, rate });
    });
  }

  // Sound -----------------------------------------------------------------

  /** While playing, the tempo glides over about two bars. A jump makes everyone's dots stumble. */
  private applyTempo() {
    const t = Tone.getTransport();
    const { bpm, swing } = this.vibe;
    const echo = (60 / bpm) * 0.75; // dotted eighth
    if (t.state === "started") {
      t.bpm.rampTo(bpm, GLIDE_SECONDS);
      this.delay.delayTime.rampTo(echo, GLIDE_SECONDS);
    } else {
      t.bpm.cancelScheduledValues(0);
      t.bpm.value = bpm;
      this.delay.delayTime.value = echo;
    }
    t.swing = swing;
    t.swingSubdivision = "16n";
  }

  private applyVibe() {
    this.pitches = pitchTable(this.vibe);
    this.base = baseVoicings(this.vibe.chords);
    this.applyTempo();
    this.setSection(Math.floor(this.tick / STEPS_PER_BAR) * STEPS_PER_BAR);
  }

  private get steps() {
    return STEPS_PER_BAR;
  }

  private planFor(loop: number): Voice[][] {
    const key = `${loop}/${this.steps}`;
    if (this.dirty || key !== this.planKey) {
      const seats = this.dots.map((d) => seat(d, this.steps));
      const fresh = new Set<string>();
      for (const [id, at] of this.placedAt) if (loop - at <= 1) fresh.add(id);
      this.plan = planLoop(seats, { steps: this.steps, loop, density: this.section.density, fresh });
      this.planKey = key;
      this.dirty = false;
    }
    return this.plan;
  }

  private onStep(time: number) {
    const tick = this.tick++;
    const step = tick % STEPS_PER_BAR;
    const bar = Math.floor(tick / STEPS_PER_BAR);
    const sixteenth = 15 / this.tempo;

    if (step === 0) {
      if (this.nextVibe) this.swapVibe();
      if (bar % SECTION_BARS === 0) this.setSection(tick);
      this.retuneRinging(bar, time);
      this.arrange(bar, time);
    }

    this.marks.push({ time, step: this.lapStep, bar, tick });
    const plan = this.planFor(this.lap);
    const voices = plan[this.lapStep];
    this.playCrowd(voices, this.lapStep, bar, time, sixteenth);
    const bassDot = voices.some((v) => v.lane === "bass");
    if (++this.lapStep >= this.steps) {
      this.lapStep = 0;
      this.lap++;
    }
    this.playGroove(step, bar, time, sixteenth, bassDot);
    if (this.marks.length > 256) this.marks.splice(0, 128);
    if (this.hits.length > 512) this.hits.splice(0, 256);
  }

  /** A full take opens and closes without the crowd. */
  private drumsAlone(bar: number) {
    const t = this.take;
    const into = t?.kind === "full" ? bar - t.start : -1;
    return into >= 0 && (into < INTRO_BARS || into >= INTRO_BARS + t!.crowdBars);
  }

  /** The base: drums only. */
  private playGroove(step: number, bar: number, time: number, sixteenth: number, bassDot = false) {
    // A breakdown drops the kick, but not where a take has nothing else playing.
    const section = this.drumsAlone(bar) ? { ...this.section, kick: true } : this.section;
    const d = drumsAt(this.vibe, section, bar, step, this.seed);
    if (d.kick) {
      this.kit.kick(d.kick, time, this.vibe.drums.kickPeak);
      if (this.vibe.pump) {
        const g = this.duck.gain;
        g.cancelScheduledValues(time);
        g.setValueAtTime(1, time);
        g.linearRampToValueAtTime(1 - this.vibe.pump, time + 0.012);
        g.linearRampToValueAtTime(1, time + sixteenth * 3.2);
      }
    }
    if (d.clap) this.kit.clap(d.clap, time);
    if (d.hat) this.kit.hat(d.hat, time);
    if (d.guiro) this.kit.guiro(d.guiro, time, step % 4 === 0);
    if (d.congaHigh) this.kit.congaHigh(d.congaHigh, time);
    if (d.congaLow) this.kit.congaLow(d.congaLow, time);
    if (d.clave) this.kit.clave(d.clave, time);
    if (d.cowbell) this.kit.cowbell(d.cowbell, time);
    const kit = KITS[this.vibe.kit];
    const level = KIT_LEVEL[this.vibe.kit];
    // Piano and bass are backing: they sit on the drum bus, and the montuno softens when players fill the chords.
    const playerPadDots = this.dots.some((dot) => dot.userId !== "starter" && dot.y > 0.55 && dot.y <= 0.78);
    if (d.montuno) {
      // The montuno breaks the chord up: octaves on the top note, then the two notes under it, back and forth.
      const shape = this.base[this.chordOf(bar)];
      const top = shape[shape.length - 1];
      const hit = [...this.vibe.drums.montuno!.slice(0, step)].filter((c) => c !== ".").length;
      const notes = hit % 2 === 0 ? [top - 12, top] : shape.slice(-3, -1);
      const each = (playerPadDots ? 0.16 : 0.36) * d.montuno * level * Math.sqrt(2 / notes.length);
      for (const m of notes) playNote(this.ctx, this.drums, kit.pad, midiToHz(m), each, time);
    }
    if (d.tumbao && !bassDot) {
      // Fifth on "and of two", root on four, held over the bar line. The last one is already the next
      // chord's root, as a salsa bassist anticipates the change.
      const pitches = step >= 12 ? this.pitches[this.chordOf(bar + 1)] : this.pitches[this.chordOf(bar)];
      const note = step === 3 || step === 11 ? pitches[1] : pitches[0];
      playNote(this.ctx, this.drums, kit.bass, midiToHz(note), 0.72 * d.tumbao * level, time, 0.55, 1.6);
    }
  }

  private playCrowd(voices: Voice[], step: number, bar: number, beat: number, sixteenth: number) {
    if (this.drumsAlone(bar)) return;
    const kit = KITS[this.vibe.kit];
    const chord = this.pitches[this.chordOf(bar)];
    const keep = keepApart(voices.map((v) => [v.lane, chord[v.row]]));
    // Every melody and sparkle note sounding this step, so an added third never rubs against one.
    const high = voices.filter((v, i) => keep[i] && (v.lane === "lead" || v.lane === "sparkle")).map((v) => chord[v.row]);
    // One second voice per step, like a single second trumpet: enough for the sound, light on phones.
    let thirds = 0;
    for (const [i, v] of voices.entries()) {
      if (!keep[i] && !v.clipId) continue;
      // Lock tightly to the 16th-note grid so even 70 random taps groove cleanly instead of flamming.
      const time = beat;
      const hz = midiToHz(this.pitches[this.chordOf(bar)][v.row]);
      // Lean on the beat a little: a flat strength is what makes sequencers sound like machines.
      const gain = v.gain * (step % 4 === 0 ? 1 : step % 2 === 0 ? 0.9 : 0.8);
      const clip = v.clipId ? this.clips.get(v.clipId) : undefined;
      if (clip) {
        const up = 1 - (v.dots.find((d) => d.clipId === v.clipId)?.y ?? 0.5);
        const choir = this.choirFor(clip, up, bar);
        this.playClip(clip, choir, up, gain, time);
        playNote(this.ctx, this.toReverb, SHIMMER, midiToHz(choir[0]), gain, time);
      } else {
        playNote(this.ctx, this.lanes[v.lane], kit[v.lane], hz, gain * KIT_LEVEL[this.vibe.kit], time, v.brightness);
        if (this.vibe.key && v.lane === "lead" && thirds === 0 && this.playThird(chord[v.row], chord, bar, high, gain, time, v.brightness)) thirds++;
      }
      this.hits.push({ time, lane: v.lane, dots: v.dots });
    }
  }

  /**
   * The accordion's second voice: the melody note again a third lower, softer, as cumbia accordions
   * and brass sections play their tunes. Skipped when the third would rub against anything sounding.
   */
  private playThird(midi: number, chord: number[], bar: number, high: number[], gain: number, time: number, brightness?: number): boolean {
    const third = thirdBelow(midi, this.vibe.chords[this.chordOf(bar)], this.vibe.key!, chord.slice(0, 6));
    if (third === undefined || high.some((m) => m !== midi && (Math.abs(m - third) <= 2 || rub(m, third)))) return false;
    high.push(third);
    playNote(this.ctx, this.lanes.lead, KITS[this.vibe.kit].lead, midiToHz(third), gain * 0.62 * KIT_LEVEL[this.vibe.kit], time, brightness);
    return true;
  }

  /** Steady 4-bar chord progression so random dots always groove predictably into harmony. */
  private chordOf(bar: number) {
    return bar % 4;
  }

  /** The note a clip plays in this bar, followed by one clean harmony note (avoids 3-voice PSOLA mud). */
  private choirFor(clip: Clip, up: number, bar: number): number[] {
    const midi = this.noteFor(clip, up, bar);
    const harmonies = harmonyFor(melodyPool(this.vibe.chords[this.chordOf(bar)], this.vibe.scale), midi);
    return harmonies.length ? [midi, harmonies[0]] : [midi];
  }

  private playClip(clip: Clip, choir: number[], up: number, gain: number, time: number) {
    this.ringing = this.ringing.filter((r) => r.until > time);
    // A sound longer than one lap finishes before it starts again.
    if (clip.sample && this.ringing.some((r) => r.clip === clip)) return;
    while (this.ringing.length >= MAX_CLIPS) this.ringing.shift()!.parts.forEach((p) => p.source.stop(time + 0.06));
    let seconds = 0;
    const parts = choir.map((midi, i) => {
      const buffer = this.sungOn(clip, midi);
      const length = Math.min(buffer.duration, clip.sample ? MAX_SAMPLE_SECONDS : CLIP_SECONDS);
      seconds = Math.max(seconds, length);
      // Crisp lead auto-tuned voice + subtle harmony layer (cleaner than a heavy 3-voice stack).
      const amp = new Tone.Gain({ context: this.ctx, gain: gain * [0.72, 0.24][i] }).connect(this.sung);
      const source = new Tone.ToneBufferSource({ context: this.ctx, url: buffer, fadeIn: 0.005, fadeOut: 0.08 }).connect(amp);
      source.onended = () => { source.dispose(); amp.dispose(); };
      source.start(time + i * 0.014, 0, length);
      return { source, midi };
    });
    this.ringing.push({ parts, clip, up, until: time + seconds });
  }

  /** Voices still sounding when the chord changes slide to their new notes. */
  private retuneRinging(bar: number, time: number) {
    for (const r of this.ringing) {
      if (r.until <= time) continue;
      const choir = this.choirFor(r.clip, r.up, bar);
      r.parts.forEach(({ source, midi }, i) => {
        if (choir[i]) source.playbackRate.setTargetAtTime(2 ** ((choir[i] - midi) / 12), time, 0.02);
      });
    }
  }
}
