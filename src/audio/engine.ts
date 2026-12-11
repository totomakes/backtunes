import * as Tone from "tone";
import { midiToHz, groovePad, pitchTable } from "./harmony";
import { fillDots, planLoop, type Voice } from "./scheduler";
import { LANES, STEPS_PER_BAR, laneOf, type Dot, type Lane } from "./types";
import { vibeOf, type Vibe } from "./vibes";
import { tuneRate } from "./voice";
import { Tape } from "./tape";

export interface EngineSettings {
  vibe: string;
  bpm: number | null;
  bars: number;
  doubleTime: boolean;
  fill: boolean;
  muted: Lane[];
}

/** A dot that just sounded, for the visuals. `time` is on the audio clock. */
export interface Hit {
  time: number;
  step: number;
  row: number;
  lane: Lane;
  dotIds: string[];
}

export interface Clip {
  buffer: Tone.ToneAudioBuffer;
  hz: number;
  melodic: boolean;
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
const TAIL_SECONDS = 3.5;
/** Most voice notes sounding together. A new one fades out the oldest. */
const MAX_CLIPS = 3;
const OPEN = 18000;

/** Reverb impulse: decaying stereo noise, darker towards the tail. Built in code, so nothing to download. */
function impulse(seconds: number): Tone.ToneAudioBuffer {
  const rate = Tone.getContext().sampleRate;
  const make = () => {
    let low = 0;
    return Float32Array.from({ length: Math.round(seconds * rate) }, (_, i) => {
      const t = i / rate / seconds;
      low += (Math.random() * 2 - 1 - low) * (0.5 - 0.42 * t);
      return low * (1 - t) ** 3.2 * Math.min(1, i / (rate * 0.012));
    });
  };
  return Tone.ToneAudioBuffer.fromArray([make(), make()]);
}

/**
 * The Stage's instrument. Plays the base groove, asks the scheduler which dots sound on each
 * step, turns rows into pitches for the current chord, and mixes it all.
 */
export class Engine {
  /** Kept so nodes made later land in the same context, live or offline. */
  private ctx = Tone.getContext();
  private settings: EngineSettings = { vibe: "house", bpm: null, bars: 1, doubleTime: false, fill: true, muted: [] };
  private vibe: Vibe = vibeOf("house");
  private nextVibe: Vibe | null = null;
  private pitches = pitchTable(this.vibe);
  private dots: Dot[] = [];
  private placedAt = new Map<string, number>();
  private plan: Voice[][] = [];
  private planKey = "";
  private dirty = true;
  private tick = 0;
  private hits: Hit[] = [];
  private marks: { time: number; step: number; bar: number }[] = [];
  private clips = new Map<string, Clip>();
  private ringing: { source: Tone.ToneBufferSource; hz: number; row: number; until: number }[] = [];

  private master = new Tone.Gain(0.9);
  private sweep = new Tone.Filter({ frequency: OPEN, type: "lowpass", rolloff: -24 });
  private glue = new Tone.Compressor({ threshold: -14, ratio: 6, attack: 0.006, release: 0.16, knee: 8 });
  private limit = new Tone.Limiter(-1);
  private volume = new Tone.Gain(1);
  readonly meter = new Tone.Analyser("fft", 128);

  private drums = new Tone.Gain(1);
  private duck = new Tone.Gain(1);
  private groove = new Tone.Gain(1);
  private crowd = new Tone.Gain(1);
  private toReverb = new Tone.Gain(0.3);
  private toDelay = new Tone.Gain(0.2);
  private delay = new Tone.FeedbackDelay({ delayTime: 0.36, feedback: 0.36, wet: 1 });

  private kick = new Tone.MembraneSynth({
    pitchDecay: 0.03, octaves: 5.5, volume: -10,
    envelope: { attack: 0.001, decay: 0.32, sustain: 0, release: 0.05 },
  });
  private clapTone = new Tone.Filter({ frequency: 1500, type: "bandpass", Q: 0.8 });
  private clap = new Tone.NoiseSynth({ noise: { type: "white" }, volume: -8, envelope: { attack: 0.001, decay: 0.16, sustain: 0 } });
  private hatTone = new Tone.Filter({ frequency: 8000, type: "highpass" });
  private hat = new Tone.NoiseSynth({ noise: { type: "white" }, volume: -15, envelope: { attack: 0.001, decay: 0.035, sustain: 0 } });
  private openHat = new Tone.NoiseSynth({ noise: { type: "white" }, volume: -17, envelope: { attack: 0.002, decay: 0.16, sustain: 0 } });

  private bass = new Tone.MonoSynth({
    oscillator: { type: "sawtooth" }, volume: -14,
    envelope: { attack: 0.005, decay: 0.2, sustain: 0.5, release: 0.08 },
    filter: { type: "lowpass", rolloff: -24, Q: 1.5 },
    filterEnvelope: { attack: 0.004, decay: 0.18, sustain: 0.25, release: 0.1, baseFrequency: 110, octaves: 2.6 },
  });
  private chordTone = new Tone.Filter({ frequency: 2400, type: "lowpass" });
  private chords = new Tone.PolySynth(Tone.Synth, {
    oscillator: { type: "fatsawtooth", count: 2, spread: 24 }, volume: -21,
    envelope: { attack: 0.02, decay: 0.25, sustain: 0.55, release: 0.45 },
  });

  private lanes = Object.fromEntries(
    LANES.map((l) => [l.id, {
      filter: new Tone.Filter({ frequency: 4000, type: "lowpass" }),
      pan: new Tone.Panner({ pan: { bass: 0, pad: -0.22, lead: 0.12, sparkle: 0.32 }[l.id], channelCount: 2 }),
    }]),
  ) as Record<Lane, { filter: Tone.Filter; pan: Tone.Panner }>;
  private pad = new Tone.PolySynth(Tone.Synth, {
    oscillator: { type: "fatsawtooth", count: 2, spread: 18 }, volume: -11,
    envelope: { attack: 0.03, decay: 0.3, sustain: 0.5, release: 0.5 },
  });
  private lead = new Tone.PolySynth(Tone.Synth, {
    oscillator: { type: "fattriangle", count: 2, spread: 10 }, volume: -2,
    envelope: { attack: 0.004, decay: 0.22, sustain: 0.06, release: 0.3 },
  });
  private sparkle = new Tone.PolySynth(Tone.FMSynth, {
    harmonicity: 3.01, modulationIndex: 2.2, volume: -8,
    envelope: { attack: 0.002, decay: 0.35, sustain: 0, release: 0.5 },
    modulationEnvelope: { attack: 0.002, decay: 0.12, sustain: 0, release: 0.2 },
  });
  private voiceBus = new Tone.Gain(0.85);
  private chopBus = new Tone.Filter({ frequency: 500, type: "highpass" });

  private tape: Tape | null = null;
  private take: { kind: "full" | "loop"; start: number; crowdBars: number; startTime: number; finish: boolean } | null = null;
  private restUntilBar = -1;
  onTake: (p: TakeProgress | null) => void = () => {};
  onTakeDone: (r: TakeResult) => void = () => {};

  constructor() {
    const { pan } = this.lanes.lead;
    // Master: rumble cut -> sweep (intro and closing) -> compressor -> limiter.
    const rumble = new Tone.Filter({ frequency: 32, type: "highpass" });
    this.master.chain(rumble, this.sweep, this.glue, this.limit);
    this.limit.connect(this.volume);
    this.limit.connect(this.meter);
    this.volume.toDestination();

    const reverb = new Tone.Convolver({ normalize: true });
    reverb.buffer = impulse(3.2);
    this.toReverb.chain(reverb, this.master);
    this.toDelay.chain(this.delay, this.master);

    // Drums stay dry and never duck.
    this.drums.connect(this.master);
    this.kick.connect(this.drums);
    this.clap.chain(this.clapTone, this.drums);
    this.clapTone.connect(this.toReverb);
    this.hat.connect(this.hatTone);
    this.openHat.connect(this.hatTone);
    this.hatTone.connect(this.drums);

    // Everything tonal goes through the duck, so the kick always has room.
    this.duck.connect(this.master);
    this.groove.connect(this.duck);
    this.crowd.connect(this.duck);
    this.chords.chain(this.chordTone, this.groove);
    this.chordTone.connect(this.toReverb);
    this.bass.chain(this.lanes.bass.filter, this.duck);

    this.pad.connect(this.lanes.pad.filter);
    this.lead.connect(this.lanes.lead.filter);
    this.sparkle.connect(this.lanes.sparkle.filter);
    for (const id of ["pad", "lead", "sparkle"] as const) {
      this.lanes[id].filter.chain(this.lanes[id].pan, this.crowd);
    }
    this.voiceBus.connect(pan);
    this.chopBus.connect(this.lanes.sparkle.pan);
    const send = new Tone.Gain(0.8);
    this.crowd.connect(send);
    send.connect(this.toReverb);
    this.lanes.lead.pan.connect(this.toDelay);
    this.lanes.sparkle.pan.connect(this.toDelay);

    this.applyVibe();
    Tone.getTransport().scheduleRepeat((time) => this.onStep(time), "16n", 0);
  }

  // Control ---------------------------------------------------------------

  /** Must be called from a tap: browsers refuse to make sound otherwise. */
  async start() {
    const nav = navigator as Navigator & { audioSession?: { type: string } };
    if (nav.audioSession) nav.audioSession.type = "playback";
    await Tone.start();
    this.tape ??= await Tape.create(this.limit).catch(() => null);
    this.tick = 0;
    Tone.getTransport().start("+0.1");
  }

  stop() {
    Tone.getTransport().stop();
    this.ringing.forEach((r) => r.source.stop());
    this.ringing = [];
    this.marks = [];
    this.take = null;
    this.tape?.stop();
    this.onTake(null);
  }

  get canRecord() {
    return !!this.tape;
  }

  set(next: EngineSettings) {
    const vibe = vibeOf(next.vibe);
    if (vibe.id !== this.vibe.id) {
      // Changes land on the next bar. If nothing is playing they land now.
      this.nextVibe = vibe;
    } else {
      this.nextVibe = null;
    }
    this.settings = next;
    this.dirty = true;
    if (Tone.getTransport().state !== "started") {
      if (this.nextVibe) this.vibe = this.nextVibe;
      this.nextVibe = null;
      this.applyVibe();
    } else if (!this.nextVibe) {
      this.applyTempo();
    }
  }

  setVolume(v: number) {
    this.volume.gain.rampTo(v, 0.05);
  }

  setDots(dots: Dot[]) {
    const now = this.loopNumber();
    const known = this.placedAt;
    this.placedAt = new Map(dots.map((d) => [d.id, known.get(d.id) ?? now]));
    this.dots = dots;
    this.dirty = true;
  }

  async addClip(id: string, data: ArrayBuffer, hz: number, melodic: boolean) {
    const audio = await Tone.getContext().decodeAudioData(data);
    this.clips.set(id, { buffer: new Tone.ToneAudioBuffer(audio), hz, melodic });
  }

  hasClip(id: string) {
    return this.clips.has(id);
  }

  // Read by the visuals ---------------------------------------------------

  /** Where the playhead is right now, as heard (not as scheduled). */
  position(): { step: number; bar: number; chord: string } | null {
    const now = Tone.getContext().immediate();
    while (this.marks.length > 1 && this.marks[1].time <= now) this.marks.shift();
    const m = this.marks[0];
    if (!m || m.time > now) return null;
    return { step: m.step, bar: m.bar, chord: this.vibe.chords[m.bar % 4].name };
  }

  /** Hits that became audible since the last call. */
  drainHits(): Hit[] {
    const now = Tone.getContext().immediate();
    let n = 0;
    while (n < this.hits.length && this.hits[n].time <= now) n++;
    return this.hits.splice(0, n);
  }

  get tempo() {
    return this.settings.bpm ?? this.vibe.bpm;
  }

  // Recording -------------------------------------------------------------

  /**
   * "loop": about one minute, cut exactly on the bar, so it repeats without a seam.
   * "full": groove-only intro, the crowd, then a closing that empties out.
   */
  record(kind: "full" | "loop", crowdBars = 24) {
    if (!this.tape || this.take) return;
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
    this.crowd.gain.cancelScheduledValues(time).rampTo(1, 0.1, time);
    this.drums.gain.cancelScheduledValues(time).rampTo(1, 0.05, time);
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
        this.sweep.frequency.setValueAtTime(260, time);
        this.sweep.frequency.exponentialRampToValueAtTime(OPEN, time + four);
      } else if (into === INTRO_BARS) {
        this.crowd.gain.rampTo(1, 0.02, time);
      } else if (into === closing) {
        // Closing: the filter closes, then the drums leave.
        this.sweep.frequency.setValueAtTime(OPEN, time);
        this.sweep.frequency.exponentialRampToValueAtTime(700, time + four);
      } else if (into === closing + 2) {
        this.drums.gain.rampTo(0, 0.05, time);
      } else if (into === closing + CLOSING_BARS) {
        // One last home chord, left to ring. The groove rests until it is saved.
        this.strike(this.vibe.chords.length * 100, time, four / 4);
        this.bass.triggerAttackRelease(midiToHz(this.pitches[0][0]), four / 5, time, 0.7);
        this.restUntilBar = bar + Math.ceil((TAIL_SECONDS + 0.5) / (four / 4));
        this.saveTake(t.startTime, time + TAIL_SECONDS);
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

  private applyTempo() {
    const t = Tone.getTransport();
    t.bpm.value = this.tempo;
    t.swing = this.vibe.swing;
    t.swingSubdivision = "16n";
    this.delay.delayTime.value = (60 / this.tempo) * 0.75; // dotted eighth
  }

  private applyVibe() {
    const v = this.vibe;
    this.pitches = pitchTable(v);
    this.applyTempo();
    this.toReverb.gain.value = v.reverb;
    this.toDelay.gain.value = v.delay;
    this.chordTone.frequency.value = v.padCutoff;
    this.chords.set({ envelope: { attack: v.padAttack } });
    this.pad.set({ envelope: { attack: Math.max(0.02, v.padAttack * 0.6) } });
  }

  private get steps() {
    return this.settings.bars * STEPS_PER_BAR;
  }

  private loopNumber() {
    return Math.floor((this.tick * (this.settings.doubleTime ? 2 : 1)) / this.steps);
  }

  private planFor(loop: number): Voice[][] {
    const key = `${loop}/${this.steps}`;
    if (this.dirty || key !== this.planKey) {
      const dots = this.settings.fill ? [...this.dots, ...fillDots(this.dots, this.steps)] : this.dots;
      const fresh = new Set<string>();
      for (const [id, at] of this.placedAt) if (loop - at <= 1) fresh.add(id);
      this.plan = planLoop(dots, { steps: this.steps, loop, muted: this.settings.muted, fresh });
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
      if (this.nextVibe) {
        this.vibe = this.nextVibe;
        this.nextVibe = null;
        this.applyVibe();
      }
      this.retuneRinging(bar, time);
      this.arrange(bar, time);
      if (bar === this.restUntilBar) this.openUp(time);
    }
    const resting = bar < this.restUntilBar;

    // Double time: the crowd's board runs twice as fast over the same groove.
    const speed = this.settings.doubleTime ? 2 : 1;
    for (let k = 0; k < speed; k++) {
      const at = tick * speed + k;
      const boardStep = at % this.steps;
      const when = time + (k * sixteenth) / speed;
      this.marks.push({ time: when, step: boardStep, bar });
      const plan = this.planFor(Math.floor(at / this.steps));
      if (!resting) this.playCrowd(plan[boardStep], boardStep, bar, when, sixteenth / speed);
    }
    if (!resting) this.playGroove(step, bar, time, sixteenth);
    if (this.marks.length > 256) this.marks.splice(0, 128);
    if (this.hits.length > 512) this.hits.splice(0, 256);
  }

  private strike(bar: number, time: number, seconds: number) {
    const notes = groovePad(this.vibe, bar).map(midiToHz);
    this.chords.triggerAttackRelease(notes, seconds, time, 0.8);
  }

  private playGroove(step: number, bar: number, time: number, sixteenth: number) {
    const { drums, bassLine, chordHits, pump } = this.vibe;
    const vel = (pattern: string) => (pattern[step] === "." ? 0 : Number(pattern[step]) / 9);

    const kick = vel(drums.kick);
    if (kick) {
      this.kick.triggerAttackRelease("F1", 0.2, time, kick);
      if (pump) {
        const g = this.duck.gain;
        g.cancelScheduledValues(time);
        g.setValueAtTime(1, time);
        g.linearRampToValueAtTime(1 - pump, time + 0.012);
        g.linearRampToValueAtTime(1, time + sixteenth * 3.2);
      }
    }
    const clap = vel(drums.clap);
    if (clap) this.clap.triggerAttackRelease(0.12, time, clap);
    const hat = vel(drums.hat);
    if (hat) this.hat.triggerAttackRelease(0.03, time, hat);
    // Double time also doubles the hats, so the whole beat lifts.
    if (hat && this.settings.doubleTime) this.hat.triggerAttackRelease(0.02, time + sixteenth / 2, hat * 0.6);
    const open = vel(drums.openHat);
    if (open) this.openHat.triggerAttackRelease(0.12, time, open);

    if (chordHits.includes(step)) {
      const next = chordHits.find((s) => s > step) ?? STEPS_PER_BAR;
      this.strike(bar, time, (next - step) * sixteenth * 0.8);
    }

    // The bass is one voice. Once the crowd holds enough of it, the groove's line steps back.
    const crowdBass = this.settings.muted.includes("bass") ? 0
      : this.plan.filter((s) => s.some((v) => v.lane === "bass")).length / this.settings.bars;
    if (bassLine[step] !== "." && crowdBass < 3 && !this.bassBusy(time)) {
      const note = this.pitches[bar % 4][bassLine[step] === "f" ? 1 : 0];
      const length = bassLine.replace(/\./g, "").length === 1 ? sixteenth * 14 : sixteenth * 1.6;
      this.playBass(note, length, time, 0.75, 0);
    }
  }

  private bassAt = -1;
  private bassBusy(time: number) {
    return Math.abs(this.bassAt - time) < 0.01;
  }
  private playBass(midi: number, seconds: number, time: number, velocity: number, brightness: number) {
    if (time <= this.bassAt + 0.005) return;
    this.bassAt = time;
    this.lanes.bass.filter.frequency.setValueAtTime(700 + 900 * brightness, time);
    this.bass.triggerAttackRelease(midiToHz(midi), seconds, time, velocity);
  }

  private playCrowd(voices: Voice[], step: number, bar: number, time: number, sixteenth: number) {
    const silent = this.take?.kind === "full" && bar - this.take.start >= 0 && bar - this.take.start < INTRO_BARS;
    for (const v of voices) {
      if (silent) break;
      const midi = this.pitches[bar % 4][v.row];
      const hz = midiToHz(midi);
      // Lean on the beat a little: a flat velocity is what makes sequencers sound like machines.
      const accent = step % 4 === 0 ? 1 : step % 2 === 0 ? 0.86 : 0.74;
      const velocity = Math.min(1, v.gain * accent);
      const clip = v.clipId ? this.clips.get(v.clipId) : undefined;
      if (clip) this.playClip(clip, v.row, hz, velocity, time, sixteenth);

      const open = this.lanes[v.lane].filter.frequency;
      if (v.lane === "bass") {
        this.playBass(midi, sixteenth * 1.8, time, velocity, v.brightness);
      } else if (v.lane === "pad") {
        open.setTargetAtTime(1300 + 2200 * v.brightness, time, 0.02);
        this.pad.triggerAttackRelease(hz, sixteenth * 3.5, time, velocity);
      } else if (v.lane === "lead") {
        open.setTargetAtTime(2600 + 4000 * v.brightness, time, 0.01);
        // Under a voice note the synth is only a faint shimmer that glues it to the chord.
        this.lead.triggerAttackRelease(hz, clip ? sixteenth * 4 : sixteenth * 1.5, time, clip ? velocity * 0.35 : velocity);
      } else if (!clip) {
        open.setTargetAtTime(6000 + 6000 * v.brightness, time, 0.01);
        this.sparkle.triggerAttackRelease(hz, sixteenth, time, velocity);
      }
      this.hits.push({ time, step, row: v.row, lane: v.lane, dotIds: v.dotIds });
    }
  }

  private playClip(clip: Clip, row: number, hz: number, velocity: number, time: number, sixteenth: number) {
    const melodic = clip.melodic && laneOf(row).id !== "sparkle";
    this.ringing = this.ringing.filter((r) => r.until > time);
    while (this.ringing.length >= MAX_CLIPS) this.ringing.shift()!.source.stop(time + 0.06);
    const rate = melodic ? tuneRate(clip.hz, hz) : 1;
    const seconds = Math.min(clip.buffer.duration / rate, sixteenth * STEPS_PER_BAR);
    const gain = new Tone.Gain({ context: this.ctx, gain: Math.min(1, velocity * 1.15) }).connect(melodic ? this.voiceBus : this.chopBus);
    const source = new Tone.ToneBufferSource({ context: this.ctx, url: clip.buffer, playbackRate: rate, fadeIn: 0.005, fadeOut: 0.06 }).connect(gain);
    source.onended = () => { source.dispose(); gain.dispose(); };
    source.start(time, 0, seconds * rate);
    this.ringing.push({ source, hz: melodic ? clip.hz : 0, row, until: time + seconds });
  }

  /** A voice note still sounding when the chord changes glides to its new note. */
  private retuneRinging(bar: number, time: number) {
    for (const r of this.ringing) {
      if (r.hz && r.until > time) {
        r.source.playbackRate.setTargetAtTime(tuneRate(r.hz, midiToHz(this.pitches[bar % 4][r.row])), time, 0.02);
      }
    }
  }
}
