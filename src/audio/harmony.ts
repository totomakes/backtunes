import { LANES } from "./types";
import type { Chord, Vibe } from "./vibes";

/**
 * Row -> pitch. This file is why there is no wrong note to tap.
 *
 * The consonance rule: across everything that can sound in a bar, no note may sit
 * 1 semitone (minor second) or 13 semitones (minor ninth) above another. Those two
 * intervals are what the ear reads as "wrong". Major sevenths (11) are allowed,
 * they give the chords their lush colour.
 *
 * MUSICAL REFACTOR: registers and note pools follow the SonicCanvas replication spec (section
 * 3.2), written by another model: sparkle from the scale, melody from chord plus scale, pads
 * from the chord, bass on root and fifth. The consonance rule is applied on top, because the
 * raw pools allow a few semitone clashes (E against F over Fmaj7, G sharp against G in cumbia).
 */

const mod12 = (n: number) => ((n % 12) + 12) % 12;

/** True when `hi` sounding above `lo` would break the consonance rule. */
export const clashes = (lo: number, hi: number) => mod12(hi - lo) === 1;

/** Lowest MIDI note of each layer. Registers are stacked so they do not overlap. */
const FLOOR = { bass: 31, pad: 54, lead: 66, sparkle: 79 };

/** First note with pitch class `pc` at or above `floor`. */
const atOrAbove = (pc: number, floor: number) => floor + mod12(pc - floor);

/**
 * Pitch classes the melody layers may use over a chord:
 * chord tones plus the key's five-note scale, minus anything that clashes.
 */
export function melodyPool(chord: Chord, scale: number[]): number[] {
  const under = [...chord.bass, ...chord.pad];
  const candidates = [...new Set([...scale, ...under])]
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

/** The MIDI note for each row over one chord, lowest row first. */
export function rowPitches(chord: Chord, scale: number[]): number[] {
  // Root, fifth, octave: enough to play a bass line, with no note that can go wrong.
  const root = atOrAbove(chord.bass[0], FLOOR.bass);
  const bass = [root, atOrAbove(chord.bass[1], root), root + 12];

  const ladder = (pcs: number[], floor: number, rows: number) =>
    pcs.flatMap((pc) => [0, 12, 24].map((o) => atOrAbove(pc, floor) + o)).sort((a, b) => a - b).slice(0, rows);
  const pool = melodyPool(chord, scale);
  // Sparkle keeps to the scale when it can, so its notes stay put while the chords move.
  const bright = pool.filter((pc) => scale.includes(pc));
  return [
    ...bass,
    ...ladder(chord.pad, FLOOR.pad, LANES[1].rows),
    ...ladder(pool, FLOOR.lead, LANES[2].rows),
    ...ladder(bright.length >= 3 ? bright : pool, FLOOR.sparkle, LANES[3].rows),
  ];
}

/** All four bars of a vibe: table[bar][row] = MIDI note. */
export const pitchTable = (vibe: Vibe): number[][] =>
  vibe.chords.map((c) => rowPitches(c, vibe.scale));

export const midiToHz = (m: number) => 440 * 2 ** ((m - 69) / 12);
