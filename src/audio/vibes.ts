/**
 * Genres, as data only: tempo, key, four chords, drums and which instruments play.
 * Switching genre re-interprets the same dots, it never removes them.
 *
 * MUSICAL REFACTOR: tempos, scales, progressions and grooves are ported from another
 * model's document (AUDIO_SYSTEM.md, sections 2.2 and 3.3). Chords are stored here as note names
 * so harmony.ts can apply its no-clash rule on top.
 */
export interface Chord {
  name: string;
  /** Root and fifth, as pitch classes, C = 0. The root may differ from the chord's own ("D6/C"). */
  bass: [number, number];
  /** Third, fifth and seventh, for the pad layer. */
  pad: [number, number, number];
  /** Root, fifth and ninth, for the sparkle. */
  top: [number, number, number];
}

/** 16 characters per bar, strength 0-9, "." is a rest. */
export interface Drums {
  /** Loudness of a full-strength kick. */
  kickPeak: number;
  kick: string;
  clap?: string;
  hat?: string;
  guiro?: string;
  congaHigh?: string;
  congaLow?: string;
  /** Short organ chords on the offbeats, the "chuck" of cumbia. Played on the chord, not by the dots. */
  chuck?: string;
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
  kit: VibeId;
  /** No busy sections, no drum rolls. */
  calm: boolean;
  /** 0-1, delays every second 16th. */
  swing: number;
  /** How far the kick ducks the dots, 0-1. */
  pump: number;
}

const C = 0, Cs = 1, D = 2, E = 4, F = 5, Fs = 6, G = 7, Gs = 8, A = 9, Bb = 10, B = 11;

const STRAIGHT: Drums = { kickPeak: 0.28, kick: "9...9...9...9...", clap: "....9.......9...", hat: "..9...9...9...9." };

export const VIBES: Record<VibeId, Vibe> = {
  house: {
    id: "house", name: "Euphoric House", bpm: 120, scale: [D, F, G, A, C], kit: "house", calm: false, swing: 0, pump: 0.35,
    chords: [
      { name: "Dm9", bass: [D, A], pad: [F, A, C], top: [D, A, E] },
      { name: "B♭maj7", bass: [Bb, F], pad: [D, F, A], top: [Bb, F, C] },
      { name: "Fmaj7", bass: [F, C], pad: [A, C, E], top: [F, C, G] },
      { name: "C6", bass: [C, G], pad: [E, G, A], top: [C, G, D] },
    ],
    drums: STRAIGHT,
  },
  cumbia: {
    // Classic cumbia: tonic, subdominant, the dominant seventh that pulls home, and home again.
    // A minor pentatonic for the tunes; the E7 bar brings its own G sharp as a chord tone.
    id: "cumbia", name: "Cumbia", bpm: 96, scale: [A, C, D, E, G], kit: "cumbia", calm: false, swing: 0.06, pump: 0,
    chords: [
      { name: "Am", bass: [A, E], pad: [C, E, A], top: [A, E, C] },
      { name: "Dm", bass: [D, A], pad: [F, A, D], top: [D, A, F] },
      { name: "E7", bass: [E, B], pad: [Gs, B, D], top: [E, B, D] },
      { name: "Am(add9)", bass: [A, E], pad: [C, E, A], top: [A, E, B] },
    ],
    drums: {
      kickPeak: 0.3,
      // The bombo: one and three, with a soft push into three.
      kick: "9.....4.9.......",
      // The guacharaca: a long scrape on each beat, then two light short ones leading into the next.
      guiro: "8.558.558.558.55",
      // The llamador marks every offbeat, the pulse dancers step to.
      congaHigh: "..7...5...7...5.",
      // The tambor alegre answers once, leading back into the one.
      congaLow: "..............6.",
      chuck: "..8...6...8...6.",
    },
  },
  synthwave: {
    id: "synthwave", name: "Synthwave", bpm: 112, scale: [A, C, D, E, G], kit: "synthwave", calm: false, swing: 0, pump: 0.25,
    chords: [
      { name: "Am9", bass: [A, E], pad: [C, E, G], top: [A, E, B] },
      { name: "Fmaj7", bass: [F, C], pad: [A, C, E], top: [F, C, G] },
      { name: "Cmaj7", bass: [C, G], pad: [E, G, B], top: [C, G, D] },
      { name: "G6", bass: [G, D], pad: [B, D, E], top: [G, D, A] },
    ],
    // Half-time feel: kick on one and the "and" of two, a big snare on two and four, steady eighths.
    drums: { kickPeak: 0.28, kick: "9.....7.9.......", clap: "....9.......9...", hat: "9.5.9.5.9.5.9.5." },
  },
  lofi: {
    id: "lofi", name: "Lo-Fi", bpm: 92, scale: [F, G, A, C, D], kit: "lofi", calm: true, swing: 0.24, pump: 0.1,
    chords: [
      { name: "Fmaj9", bass: [F, C], pad: [A, C, E], top: [F, C, G] },
      { name: "Dm9", bass: [D, A], pad: [F, A, C], top: [D, A, E] },
      { name: "B♭maj7", bass: [Bb, F], pad: [D, F, A], top: [Bb, F, C] },
      { name: "C9", bass: [C, G], pad: [E, G, Bb], top: [C, G, D] },
    ],
    // Boom bap: a lazy kick, a soft snare on two and four, hats that swing.
    drums: { kickPeak: 0.24, kick: "9.........7.....", clap: "....7.......7...", hat: "6.4.6.4.6.4.6.4." },
  },
  ambient: {
    id: "ambient", name: "Ambient", bpm: 84, scale: [C, D, E, G, A], kit: "ambient", calm: true, swing: 0, pump: 0,
    chords: [
      { name: "Cmaj9", bass: [C, G], pad: [E, G, B], top: [C, G, D] },
      { name: "D6/C", bass: [C, G], pad: [Fs, A, B], top: [D, A, E] },
      { name: "Em7", bass: [E, B], pad: [G, B, D], top: [E, B, Fs] },
      { name: "Bm7", bass: [B, Fs], pad: [D, Fs, A], top: [B, Fs, Cs] },
    ],
    // A heartbeat, not a groove: a soft kick on one and three, a breath of hat, nothing else.
    drums: { kickPeak: 0.12, kick: "9.......7.......", hat: "......5.......5." },
  },
};

export const VIBE_LIST = Object.values(VIBES);
export const vibeOf = (id: string): Vibe => VIBES[id as VibeId] ?? VIBES.house;
