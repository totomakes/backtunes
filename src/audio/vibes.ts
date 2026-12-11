/**
 * A vibe is data only: tempo, key, four chords and a drum pattern.
 * Switching vibe re-interprets the same dots, it never removes them.
 */
export interface Chord {
  name: string;
  /** Two bass rows: root, then a supporting tone (usually the fifth). Pitch classes, C = 0. */
  bass: [number, number];
  /** Three pad rows: the third, fifth and seventh (or sixth). */
  pad: [number, number, number];
}

export interface Vibe {
  id: VibeId;
  name: string;
  blurb: string;
  bpm: number;
  /** Pentatonic scale of the key. Melody rows are drawn from this plus the chord. */
  pentatonic: number[];
  chords: [Chord, Chord, Chord, Chord];
  /** 16-step patterns, velocity 0-9 per step. */
  drums: { kick: string; clap: string; hat: string; openHat: string };
  /** Groove bass line. "." rest, "r" root, "f" second bass tone. */
  bassLine: string;
  /** Steps where the groove re-strikes its chord. */
  chordHits: number[];
  /** 0-1, delays every second 16th. */
  swing: number;
  /** How far the kick ducks the other layers, 0-1. */
  pump: number;
  padAttack: number;
  padCutoff: number;
  reverb: number;
  delay: number;
}

export type VibeId = "house" | "synthwave" | "lofi" | "ambient";

const C = 0, D = 2, E = 4, F = 5, Fs = 6, G = 7, A = 9, Bb = 10, B = 11;

export const VIBES: Record<VibeId, Vibe> = {
  house: {
    id: "house",
    name: "Euphoric House",
    blurb: "Big chords, steady kick",
    bpm: 124,
    pentatonic: [D, F, G, A, C],
    chords: [
      { name: "Dm9", bass: [D, A], pad: [F, A, C] },
      { name: "B♭maj7", bass: [Bb, F], pad: [D, F, A] },
      { name: "Fmaj7", bass: [F, C], pad: [A, C, E] },
      { name: "C6", bass: [C, G], pad: [E, G, A] },
    ],
    drums: {
      kick: "9...9...9...9...",
      clap: "....7.......7...",
      hat: "3.4.3.4.3.4.3.42",
      openHat: "..6...6...6...6.",
    },
    bassLine: "..r..r....r..rf.",
    chordHits: [0, 3, 6, 10, 13],
    swing: 0.08,
    pump: 0.6,
    padAttack: 0.02,
    padCutoff: 2400,
    reverb: 0.3,
    delay: 0.22,
  },
  synthwave: {
    id: "synthwave",
    name: "Cyber Synthwave",
    blurb: "Neon night drive",
    bpm: 112,
    pentatonic: [A, C, D, E, G],
    chords: [
      { name: "Am9", bass: [A, E], pad: [C, E, G] },
      { name: "Fmaj7", bass: [F, C], pad: [A, C, E] },
      { name: "Cmaj7", bass: [C, G], pad: [E, G, B] },
      { name: "G6", bass: [G, D], pad: [B, D, E] },
    ],
    drums: {
      kick: "9.....5.9.......",
      clap: "....9.......9...",
      hat: "4.4.4.4.4.4.4.4.",
      openHat: "..............5.",
    },
    bassLine: "r.r.r.r.r.r.r.f.",
    chordHits: [0, 8],
    swing: 0,
    pump: 0.35,
    padAttack: 0.04,
    padCutoff: 1900,
    reverb: 0.34,
    delay: 0.28,
  },
  lofi: {
    id: "lofi",
    name: "Lo-Fi Chill",
    blurb: "Soft, dusty, swung",
    bpm: 92,
    pentatonic: [F, G, A, C, D],
    chords: [
      { name: "Fmaj9", bass: [F, C], pad: [A, C, E] },
      { name: "Dm9", bass: [D, A], pad: [F, A, C] },
      { name: "B♭maj7", bass: [Bb, F], pad: [D, F, A] },
      { name: "C9", bass: [C, G], pad: [E, G, Bb] },
    ],
    drums: {
      kick: "8......4..7.....",
      clap: "....6.......6..1",
      hat: "3.2.3.2.3.2.3.22",
      openHat: "................",
    },
    bassLine: "r......r..f.....",
    chordHits: [0, 7],
    swing: 0.34,
    pump: 0.15,
    padAttack: 0.015,
    padCutoff: 1300,
    reverb: 0.24,
    delay: 0.16,
  },
  ambient: {
    id: "ambient",
    name: "Ambient Zen",
    blurb: "No drums, long echoes",
    bpm: 84,
    pentatonic: [C, D, E, G, A],
    chords: [
      { name: "Cmaj9", bass: [C, G], pad: [E, G, B] },
      { name: "D6/C", bass: [C, D], pad: [Fs, A, B] },
      { name: "Em7", bass: [E, B], pad: [G, B, D] },
      { name: "Bm7", bass: [B, Fs], pad: [D, Fs, A] },
    ],
    drums: {
      kick: "................",
      clap: "................",
      hat: "......1.......1.",
      openHat: "................",
    },
    bassLine: "r...............",
    chordHits: [0],
    swing: 0,
    pump: 0,
    padAttack: 0.6,
    padCutoff: 1500,
    reverb: 0.55,
    delay: 0.34,
  },
};

export const VIBE_LIST = Object.values(VIBES);
export const vibeOf = (id: string): Vibe => VIBES[id as VibeId] ?? VIBES.house;
