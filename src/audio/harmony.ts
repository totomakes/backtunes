import { LANES, ROWS, laneOf } from "./types";
import type { Chord, Vibe } from "./vibes";

/**
 * Row -> pitch. This file is why there is no wrong note to tap.
 *
 * The consonance rule: across everything that can sound in a bar, no note may sit
 * 1 semitone (minor second) or 13 semitones (minor ninth) above another. Those two
 * intervals are what the ear reads as "wrong". Major sevenths (11) are allowed,
 * they give the chords their lush colour.
 */

const mod12 = (n: number) => ((n % 12) + 12) % 12;

/** True when `hi` sounding above `lo` would break the consonance rule. */
export const clashes = (lo: number, hi: number) => mod12(hi - lo) === 1;

/** Lowest MIDI note of each layer. Registers are stacked so they do not overlap. */
const FLOOR = { bass: 36, pad: 55, lead: 69, sparkle: 84 };

/** First note with pitch class `pc` at or above `floor`. */
const atOrAbove = (pc: number, floor: number) => floor + mod12(pc - floor);

/**
 * Pitch classes the melody layers may use over a chord:
 * chord tones plus the key's pentatonic, minus anything that clashes.
 */
export function melodyPool(chord: Chord, pentatonic: number[]): number[] {
  const under = [...chord.bass, ...chord.pad];
  const candidates = [...new Set([...pentatonic, ...under])]
    // Must not sit a semitone above any bass or pad tone.
    .filter((pc) => !under.some((u) => clashes(u, pc)));
  // Melody notes appear in any octave order, so no two may be a semitone apart at all.
  // Scale tones come first in the list, so they win over chord tones.
  const pool: number[] = [];
  for (const pc of candidates) {
    if (!pool.some((p) => clashes(p, pc) || clashes(pc, p))) pool.push(pc);
  }
  return pool;
}

/** The MIDI note for each of the 12 rows over one chord, lowest row first. */
export function rowPitches(chord: Chord, pentatonic: number[]): number[] {
  const bass = chord.bass.map((pc) => atOrAbove(pc, FLOOR.bass)).sort((a, b) => a - b);
  // The root always takes the bottom row even when the fifth is the lower note.
  if (mod12(bass[0]) !== chord.bass[0]) bass.reverse();

  const pad = chord.pad.map((pc) => atOrAbove(pc, FLOOR.pad)).sort((a, b) => a - b);

  const ladder = (floor: number) =>
    melodyPool(chord, pentatonic)
      .flatMap((pc) => [0, 12, 24].map((o) => atOrAbove(pc, floor) + o))
      .sort((a, b) => a - b);
  const lead = ladder(FLOOR.lead).slice(0, LANES[2].rows);
  // Every second rung, so sparkle spreads out like an arpeggio.
  const sparkle = ladder(FLOOR.sparkle).filter((_, i) => i % 2 === 0).slice(0, LANES[3].rows);

  return [...bass, ...pad, ...lead, ...sparkle];
}

/** All four bars of a vibe: table[bar][row] = MIDI note. */
export const pitchTable = (vibe: Vibe): number[][] =>
  vibe.chords.map((c) => rowPitches(c, vibe.pentatonic));

/** The chord the base groove holds. Pad tones only, so it obeys the same rule. */
export const groovePad = (vibe: Vibe, bar: number): number[] => {
  const t = rowPitches(vibe.chords[bar % 4], vibe.pentatonic);
  return Array.from({ length: ROWS }, (_, r) => r)
    .filter((r) => laneOf(r).id === "pad")
    .map((r) => t[r]);
};

export const midiToHz = (m: number) => 440 * 2 ** ((m - 69) / 12);
