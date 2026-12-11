/**
 * Genres, as data only: tempo, key, four chords, drums and which instruments play.
 * Switching genre re-interprets the same dots, it never removes them.
 *
 * MUSICAL REFACTOR: tempos, scales, progressions and grooves are ported from the SonicCanvas
 * replication spec (sections 3.3 and 5.4), written by another model. Chords are stored here as
 * note names so harmony.ts can apply its no-clash rule on top.
 */
export interface Chord {
  name: string;
  /** Root, then the supporting tone (the fifth). Pitch classes, C = 0. */
  bass: [number, number];
  /** The chord tones the pad layer plays. */
  pad: [number, number, number];
}

/** 16 characters per bar, strength 0-9, "." is a rest. */
export interface Drums {
  kick: string;
  clap?: string;
  hat?: string;
  guiro?: string;
  congaHigh?: string;
  congaLow?: string;
}

export type VibeId = "house" | "cumbia" | "synthwave" | "lofi" | "ambient";

export interface Vibe {
  id: VibeId;
  name: string;
  bpm: number;
  /** Five-note scale of the key. Sparkle and melody draw from it. */
  scale: number[];
  chords: [Chord, Chord, Chord, Chord];
  drums: Drums;
  /** Which set of instruments plays the dots. */
  kit: "synth" | "cumbia";
  /** No busy sections, no drum rolls. */
  calm: boolean;
  /** 0-1, delays every second 16th. */
  swing: number;
  /** How far the kick ducks the dots, 0-1. */
  pump: number;
}

const C = 0, D = 2, E = 4, F = 5, Fs = 6, G = 7, Gs = 8, A = 9, Bb = 10, B = 11;

const STRAIGHT: Drums = { kick: "9...9...9...9...", clap: "....9.......9...", hat: "..9...9...9...9." };

export const VIBES: Record<VibeId, Vibe> = {
  house: {
    id: "house", name: "Euphoric House", bpm: 120, scale: [D, F, G, A, C], kit: "synth", calm: false, swing: 0, pump: 0.35,
    chords: [
      { name: "Dm9", bass: [D, A], pad: [F, A, C] },
      { name: "B♭maj7", bass: [Bb, F], pad: [D, F, A] },
      { name: "Fmaj7", bass: [F, C], pad: [A, C, E] },
      { name: "C6", bass: [C, G], pad: [E, G, A] },
    ],
    drums: STRAIGHT,
  },
  cumbia: {
    id: "cumbia", name: "Cumbia", bpm: 96, scale: [A, C, D, E, Gs], kit: "cumbia", calm: false, swing: 0, pump: 0,
    chords: [
      { name: "Am", bass: [A, E], pad: [A, C, E] },
      { name: "Dm", bass: [D, A], pad: [D, F, A] },
      { name: "G", bass: [G, D], pad: [G, B, E] },
      { name: "E7", bass: [E, B], pad: [E, Gs, B] },
    ],
    drums: {
      kick: "9.....9.9.....9.",
      guiro: "9.759.759.759.75",
      congaHigh: "....9.......9...",
      congaLow: "..........9....9",
    },
  },
  synthwave: {
    id: "synthwave", name: "Synthwave", bpm: 112, scale: [A, B, C, E, G], kit: "synth", calm: false, swing: 0, pump: 0.25,
    chords: [
      { name: "Am9", bass: [A, E], pad: [C, E, G] },
      { name: "Fmaj7", bass: [F, C], pad: [A, C, E] },
      { name: "Cmaj7", bass: [C, G], pad: [E, G, B] },
      { name: "G6", bass: [G, D], pad: [B, D, E] },
    ],
    drums: STRAIGHT,
  },
  lofi: {
    id: "lofi", name: "Lo-Fi", bpm: 92, scale: [F, G, A, C, D], kit: "synth", calm: true, swing: 0.3, pump: 0.1,
    chords: [
      { name: "Fmaj9", bass: [F, C], pad: [A, C, E] },
      { name: "Dm9", bass: [D, A], pad: [F, A, C] },
      { name: "B♭maj7", bass: [Bb, F], pad: [D, F, A] },
      { name: "C6", bass: [C, G], pad: [E, G, A] },
    ],
    drums: STRAIGHT,
  },
  ambient: {
    id: "ambient", name: "Ambient", bpm: 84, scale: [C, D, E, G, B], kit: "synth", calm: true, swing: 0, pump: 0,
    chords: [
      { name: "Cmaj9", bass: [C, G], pad: [E, G, B] },
      { name: "D6", bass: [D, A], pad: [Fs, A, B] },
      { name: "Em7", bass: [E, B], pad: [G, B, D] },
      { name: "Bm7", bass: [B, Fs], pad: [D, Fs, A] },
    ],
    drums: { kick: "4...4...4...4...", clap: "....3.......3...", hat: "..9...9...9...9." },
  },
};

export const VIBE_LIST = Object.values(VIBES);
export const vibeOf = (id: string): Vibe => VIBES[id as VibeId] ?? VIBES.house;
