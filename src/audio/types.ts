/** The four layers of the music, low to high. Each keeps its own register so layers never mask each other. */
export type Lane = "bass" | "pad" | "lead" | "sparkle";

/** One tap. Just a place in the open field: field.ts turns it into timing and pitch. */
export interface Dot {
  id: string;
  userId: string;
  /** 0-1 from the left and from the top. Never snapped to anything. */
  x: number;
  y: number;
  clipId?: string | null;
}

/** A dot once the math has given it a place in the music. */
export interface Seat extends Dot {
  step: number;
  /** 0 (lowest, bass root) to 11 (highest sparkle). */
  row: number;
  /** 0-1, how late in its step the person tapped. A trace of it stays in the timing. */
  lean: number;
}

export const ROWS = 12;
export const STEPS_PER_BAR = 16;
export const MAX_DOTS = 10;

export interface LaneSpec {
  id: Lane;
  label: string;
  /** First row (inclusive) and number of rows. */
  from: number;
  rows: number;
  /** Most voices on a single step. The sum is the 8-voice polyphony cap. */
  maxVoices: number;
  /** Most steps per 16 that may sound. Leaves gaps, so a full board grooves instead of droning. */
  hitsPerBar: number;
  /** Base gain before the equal-power scaling. */
  gain: number;
}

export const LANES: LaneSpec[] = [
  { id: "bass", label: "Bass", from: 0, rows: 2, maxVoices: 1, hitsPerBar: 6, gain: 0.9 },
  { id: "pad", label: "Pad", from: 2, rows: 3, maxVoices: 2, hitsPerBar: 4, gain: 0.6 },
  { id: "lead", label: "Lead", from: 5, rows: 4, maxVoices: 3, hitsPerBar: 9, gain: 0.7 },
  { id: "sparkle", label: "Sparkle", from: 9, rows: 3, maxVoices: 2, hitsPerBar: 6, gain: 0.45 },
];

export const laneOf = (row: number): LaneSpec =>
  LANES.find((l) => row >= l.from && row < l.from + l.rows) ?? LANES[0];
