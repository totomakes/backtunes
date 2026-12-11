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
  /** The player number of whoever placed it, when known. */
  owner?: number;
}

/** A dot once the math has given it a place in the music. */
export interface Seat extends Dot {
  step: number;
  /** 0 (lowest, bass root) upwards. */
  row: number;
  /** 0-1, how late in its step the person tapped. A trace of it stays in the timing. */
  lean: number;
}

export const STEPS_PER_BAR = 16;
/** Dots in a full room. The people here share them, so 5 people get 30 each. At this many the room thins to 50. */
export const ROOM_DOTS = 150;
/** Each person's share when the room is full of people. Used by the pretend crowd. */
export const MAX_DOTS = 10;
/** Most notes starting together, across all layers. */
export const MAX_VOICES = 8;

export interface LaneSpec {
  id: Lane;
  label: string;
  /** First row (inclusive) and number of rows. */
  from: number;
  rows: number;
  /** Share of the field's height, bottom to top. */
  height: number;
  /** Most voices on a single step. */
  maxVoices: number;
  /** Most steps per 16 that may sound. Leaves gaps, so a full field grooves instead of droning. */
  hitsPerBar: number;
}

export const LANES: LaneSpec[] = [
  { id: "bass", label: "Bass", from: 0, rows: 3, height: 0.21, maxVoices: 1, hitsPerBar: 8 },
  { id: "pad", label: "Chords", from: 3, rows: 3, height: 0.23, maxVoices: 3, hitsPerBar: 4 },
  { id: "lead", label: "Melody", from: 6, rows: 7, height: 0.32, maxVoices: 3, hitsPerBar: 10 },
  { id: "sparkle", label: "Sparkle", from: 13, rows: 3, height: 0.24, maxVoices: 2, hitsPerBar: 6 },
];

/** Distinct heights on the field. */
export const ROWS = LANES.reduce((n, l) => n + l.rows, 0);

export const laneOf = (row: number): LaneSpec =>
  LANES.find((l) => row >= l.from && row < l.from + l.rows) ?? LANES[0];
