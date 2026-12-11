import * as Tone from "tone";

/** Runs on the audio thread and posts raw samples with their exact frame number. */
const WORKLET = `
registerProcessor("backtunes-tape", class extends AudioWorkletProcessor {
  constructor() {
    super();
    this.on = false;
    this.size = 4096;
    this.reset();
    this.port.onmessage = (e) => { if (e.data === "flush") this.flush(); else { this.on = e.data; this.reset(); } };
  }
  reset() { this.l = new Float32Array(this.size); this.r = new Float32Array(this.size); this.n = 0; this.frame = -1; }
  flush() {
    if (this.n) this.port.postMessage({ frame: this.frame, l: this.l.slice(0, this.n), r: this.r.slice(0, this.n) });
    this.reset();
  }
  process(inputs) {
    if (!this.on) return true;
    const [l, r] = inputs[0];
    if (this.frame < 0) this.frame = currentFrame;
    if (l) { this.l.set(l, this.n); this.r.set(r || l, this.n); }
    this.n += 128;
    if (this.n >= this.size) this.flush();
    return true;
  }
});`;

/**
 * Records this device's output sample by sample. MediaRecorder cannot cut on an exact sample,
 * and a loop that is a few milliseconds off clicks every time it repeats.
 */
export class Tape {
  private chunks: { frame: number; l: Float32Array; r: Float32Array }[] = [];

  private constructor(private node: AudioWorkletNode) {
    node.port.onmessage = (e) => this.chunks.push(e.data);
  }

  static async create(source: Tone.ToneAudioNode): Promise<Tape> {
    const url = URL.createObjectURL(new Blob([WORKLET], { type: "text/javascript" }));
    const ctx = Tone.getContext();
    await ctx.addAudioWorkletModule(url);
    URL.revokeObjectURL(url);
    const node = ctx.createAudioWorkletNode("backtunes-tape", {
      numberOfInputs: 1, numberOfOutputs: 0, channelCount: 2, channelCountMode: "explicit",
    });
    Tone.connect(source, node);
    return new Tape(node);
  }

  start() {
    this.chunks = [];
    this.node.port.postMessage(true);
  }

  stop() {
    this.node.port.postMessage(false);
    this.chunks = [];
  }

  /** Waits until `to` has been heard, then returns exactly the audio between the two times. */
  async finish(from: number, to: number): Promise<Float32Array[]> {
    const ctx = Tone.getContext();
    while (ctx.immediate() < to + 0.15) await new Promise((r) => setTimeout(r, 50));
    this.node.port.postMessage("flush");
    await new Promise((r) => setTimeout(r, 100));
    const first = Math.round(from * ctx.sampleRate);
    const length = Math.round((to - from) * ctx.sampleRate);
    const out = [new Float32Array(length), new Float32Array(length)];
    for (const c of this.chunks) {
      [c.l, c.r].forEach((data, ch) => {
        const at = c.frame - first;
        const skip = Math.max(0, -at);
        const take = Math.min(data.length, length - at);
        if (take > skip) out[ch].set(data.subarray(skip, take), at + skip);
      });
    }
    this.stop();
    return out;
  }
}
