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
 * MUSICAL REFACTOR: registers and note choices follow another model's document (AUDIO_SYSTEM.md,
 * section 2.4). Bass: root and fifth. Pads: third, fifth, seventh. Melody: chord plus scale.
 * Sparkle: root, fifth, ninth. The consonance rule goes on top, because the document allows a
 * few clashes: the root of a major seventh chord, high up, grinds against the seventh below it.
 */

const mod12 = (n: number) => ((n % 12) + 12) % 12;

/** True when `hi` sounding above `lo` would break the consonance rule. */
export const clashes = (lo: number, hi: number) => mod12(hi - lo) === 1;

/**
 * Psychoacoustic sweet-spot register floors (Plomp-Levelt consonance):
 *   bass:    MIDI 33 (A1, 55 Hz)   -> warm sub/low end (55–220 Hz)
 *   pad:     MIDI 48 (C3, 131 Hz)  -> warm lush midrange chords (130–420 Hz)
 *   lead:    MIDI 60 (C4, 262 Hz)  -> human singing/melody sweet spot (260–1,050 Hz)
 *   sparkle: MIDI 74 (D5, 587 Hz)  -> warm glassy bells/chimes (580–1,950 Hz, zero piercing 2–4 kHz screech!)
 */
const FLOOR = { bass: 33, pad: 48, lead: 60, sparkle: 74 };

/** First note with pitch class `pc` at or above `floor`. */
const atOrAbove = (pc: number, floor: number) => floor + mod12(pc - floor);

/** Puts notes in order from `floor` up, each above the one before. */
const stack = (pcs: number[], floor: number) => {
  let last = floor - 1;
  return pcs.map((pc) => (last = atOrAbove(pc, last + 1)));
};

/**
 * Pitch classes the melody may use over a chord:
 * chord tones plus the key's five-note scale, minus anything that clashes.
 */
export function melodyPool(chord: Chord, scale: number[]): number[] {
  const under = [...chord.bass, ...chord.pad];
  const candidates = [...new Set([chord.top[0], ...chord.pad, chord.top[2], ...scale])]
    // Must not sit a semitone above any bass or pad tone.
    .filter((pc) => !under.some((u) => clashes(u, pc)));
  // Melody notes appear in any octave order, so no two may be a semitone apart at all.
  // Chord tones come first in the list, so they win over scale tones.
  const pool: number[] = [];
  for (const pc of candidates) {
    if (!pool.some((p) => clashes(p, pc) || clashes(pc, p))) pool.push(pc);
  }
  return pool;
}

/** The MIDI note for each row over one chord, lowest row first. */
export function rowPitches(chord: Chord, scale: number[]): number[] {
  // Root, fifth, octave: enough to play a bass line, with no note that can go wrong.
  const [root, fifth] = stack(chord.bass, FLOOR.bass);
  const pad = stack(chord.pad, FLOOR.pad);

  // The melody starts on its lowest allowed note above the pads, so seven notes still fit under the sparkle.
  const from = Math.max(FLOOR.lead, pad[2] + 1);
  // Seven notes: the pool from there up, and on into the next octave, so a drawn line can carry a tune.
  const pool = melodyPool(chord, scale).map((pc) => atOrAbove(pc, from)).sort((a, b) => a - b);
  const lead = Array.from({ length: LANES[2].rows }, (_, i) => pool[i % pool.length] + 12 * Math.floor(i / pool.length));

  // Sparkle is one close consonant chord inside an octave above the melody (warm celesta/bell range).
  const below = [root, fifth, ...pad, ...lead];
  const sparkleFrom = Math.max(FLOOR.sparkle, lead[lead.length - 1] + 1);
  const sparkle = [...new Set(chord.top.map((pc) => atOrAbove(pc, sparkleFrom)))].sort((a, b) => a - b)
    .map((m) => (below.some((u) => clashes(u, m)) ? m - 1 : m));
  while (sparkle.length < 3) sparkle.push(sparkle[sparkle.length - 1] + 12);
  return [root, fifth, root + 12, ...pad, ...lead, ...sparkle];
}

/** All four bars of a vibe: table[bar][row] = MIDI note. */
export const pitchTable = (vibe: Vibe): number[][] =>
  vibe.chords.map((c) => rowPitches(c, vibe.scale));

/**
 * Notes of one step that may sound together. Two melody or sparkle notes a tone or less apart blur
 * into a cluster, so the later one sits out this step (the rotation gives it its turn later).
 * `notes` are [lane, midi] in play order; returns which to keep.
 */
export function keepApart(notes: [lane: string, midi: number][]): boolean[] {
  const high: number[] = [];
  return notes.map(([lane, midi]) => {
    if (lane !== "lead" && lane !== "sparkle") return true;
    if (high.some((m) => Math.abs(m - midi) <= 2)) return false;
    high.push(midi);
    return true;
  });
}

export const midiToHz = (m: number) => 440 * 2 ** ((m - 69) / 12);
