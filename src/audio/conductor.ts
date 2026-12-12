import { STEPS_PER_BAR, type Lane } from "./types";
import type { Vibe } from "./vibes";

/**
 * The conductor. Nobody chooses drops, builds or busy parts: the app does, the way a
 * band would, so a board that stays the same never sounds the same for long.
 * Every 8 bars it picks a new section. Same seed, same journey.
 *
 * The beam never changes speed. Double time and two-bar laps were tried and dropped: people's
 * dots suddenly ran faster or slower, which sounded like a mistake.
 */
export interface Section {
  name: "groove" | "lift" | "wide" | "breakdown" | "drive";
  kick: boolean;
  /** Extra off-grid hats. */
  busyHats: boolean;
  /** Multiplies how many hits each layer may play. */
  density: Record<Lane, number>;
  /** Multiplies the echo and reverb. */
  space: number;
}

export const SECTION_BARS = 8;

const SECTIONS: Record<Section["name"], Section> = {
  groove: { name: "groove", kick: true, busyHats: false, density: { bass: 1, pad: 1, lead: 1, sparkle: 1 }, space: 1 },
  lift: { name: "lift", kick: true, busyHats: true, density: { bass: 1, pad: 0.95, lead: 1.1, sparkle: 1.15 }, space: 1.05 },
  wide: { name: "wide", kick: true, busyHats: false, density: { bass: 0.95, pad: 1.1, lead: 0.95, sparkle: 1 }, space: 1.25 },
  breakdown: { name: "breakdown", kick: true, busyHats: false, density: { bass: 0.85, pad: 1.15, lead: 0.95, sparkle: 1.1 }, space: 1.45 },
  drive: { name: "drive", kick: true, busyHats: true, density: { bass: 1.1, pad: 0.9, lead: 1.1, sparkle: 0.9 }, space: 0.9 },
};

/** A repeatable random number for a seed and a position. */
export function chance(seed: number, at: number): number {
  let h = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(at + 1, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = Math.imul(h ^ (h >>> 13), 0x297a2d39);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** The section playing at number `n`. Always opens on the plain groove and never repeats back to back. */
export function sectionAt(n: number, seed: number, vibe: Vibe): Section {
  let current = SECTIONS.groove;
  for (let i = 1; i <= n; i++) {
    // Calm genres skip the busy sections. A breakdown always lands back on a full beat.
    const pool = Object.values(SECTIONS).filter((s) =>
      s.name !== current.name && (vibe.calm ? !s.busyHats : true)
      && !(current.name === "breakdown" && s.name === "wide"));
    current = pool[Math.floor(chance(seed, i) * pool.length)];
  }
  return current;
}

/** Drum velocities for one step, with small changes from bar to bar and a fill before each new section. */
export function drumsAt(vibe: Vibe, section: Section, bar: number, step: number, seed: number) {
  const at = (p?: string) => (!p || p[step] === "." ? 0 : Number(p[step]) / 9);
  const dice = chance(seed, 1000 + bar * STEPS_PER_BAR + step);
  const rolling = bar % SECTION_BARS === SECTION_BARS - 1 && step >= 12 && !vibe.calm;
  const roll = 0.4 + (step - 12) * 0.2;
  const { drums } = vibe;
  let hat = at(drums.hat);
  if (drums.hat && !hat && !vibe.calm && dice > (section.busyHats ? 0.45 : 0.92)) hat = 0.45;
  return {
    kick: section.kick && !rolling ? at(drums.kick) : 0,
    clap: rolling && drums.clap ? roll : at(drums.clap),
    hat,
    guiro: at(drums.guiro),
    congaHigh: rolling && drums.congaHigh ? roll : at(drums.congaHigh),
    congaLow: at(drums.congaLow),
    clave: at(drums.clave),
    cowbell: section.kick ? at(drums.cowbell) : 0,
    // Piano and bass drop out of a breakdown with the kick, so the drop lands harder.
    montuno: section.kick ? at(drums.montuno) : 0,
    tumbao: section.kick ? at(drums.tumbao) : 0,
  };
}
