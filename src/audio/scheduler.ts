import { LANES, MAX_DOTS, MAX_VOICES, STEPS_PER_BAR, laneOf, type Dot, type Lane, type Seat } from "./types";

/**
 * Decides which dots sound. Takes the whole crowd's dots, returns at most 8 voices per step.
 *
 *   1. Merge: dots on the same cell become one stronger voice. Agreement is emphasis.
 *   2. Hit budget: a layer may only sound on so many steps per bar, spread evenly.
 *   3. Voice cap: a layer may only sound so many notes per step.
 *   4. Fair rotation: whatever 2 and 3 leave out takes its turn on later loops.
 *   5. Equal power: each voice is scaled by 1/sqrt(N) over the whole step, so a packed step is
 *      never louder than a lonely one.
 *
 * MUSICAL REFACTOR: the agreement curves and equal power come from another model's document
 * (AUDIO_SYSTEM.md, section 4). The hit budget and the queue for fresh taps are our own.
 *
 * Pure and deterministic: same dots and loop number, same music.
 */

export interface Voice {
  lane: Lane;
  row: number;
  /** 0-1, already includes the equal-power scaling. */
  gain: number;
  /** 0.25 for one person, up to 1 when many agree on this cell. Opens the filter. */
  brightness: number;
  /** The voice note to play here, if it is a recorded one's turn. */
  clipId: string | null;
  /** 0-1, how far behind the beat these people tapped, on average. */
  lean: number;
  /** Everyone's dot that this voice represents. */
  dots: Seat[];
}

export interface PlanOptions {
  /** Steps in one crossing: 16, or 32 when the conductor stretches it over two bars. */
  steps: number;
  /** How many times the beam has crossed the field. Drives the rotation. */
  loop: number;
  /** The conductor's say: multiplies how many hits each layer may play. */
  density?: Partial<Record<Lane, number>>;
  /** Dots placed moments ago. They jump the queue so people hear their own tap. */
  fresh?: Set<string>;
}

interface Cell {
  row: number;
  dots: Seat[];
  fresh: boolean;
  voice: boolean;
}

/** Hold a rhythm choice for a full 4-bar chord cycle before rotating, so grooves feel intentional and steady. */
const HOLD = 4;
/** Extra hits per bar allowed for fresh taps. */
const FRESH_EXTRA = 2;

/**
 * Round-robin. `n` items share `slots` per turn, walking a continuous queue.
 * Returns how often item `i` played before `turn`, or -1 if it sits this turn out.
 */
export function rotation(n: number, slots: number, i: number, turn: number): number {
  if (n <= slots) return turn;
  const start = turn * slots;
  const before = Math.max(0, Math.ceil((start - i) / n));
  return before * n + i < start + slots ? before : -1;
}

/** Euclidean rhythm: which of `n` positions get one of `hits` evenly spread pulses. */
export function euclid(n: number, hits: number, shift = 0): boolean[] {
  const out = new Array<boolean>(n).fill(false);
  const pulses = Math.min(Math.round(hits), n);
  for (let k = 0; k < pulses; k++) out[(Math.floor((k * n) / pulses) + shift) % n] = true;
  return out;
}

/** How many loops before this one included position `i` (used as the turn for the voice rotation). */
function timesChosen(n: number, hits: number, i: number, loop: number): number {
  const perCycle = n * HOLD;
  let count = Math.floor(loop / perCycle) * hits * HOLD;
  for (let l = loop - (loop % perCycle); l < loop; l++) {
    if (euclid(n, hits, Math.floor(l / HOLD) % n)[i]) count++;
  }
  return count;
}

export function planLoop(dots: Seat[], { steps, loop, density, fresh }: PlanOptions): Voice[][] {
  const plan: Voice[][] = Array.from({ length: steps }, () => []);

  for (const lane of LANES) {
    // 1. Merge dots into cells, grouped by step.
    const byStep = new Map<number, Map<number, Cell>>();
    for (const dot of dots) {
      if (laneOf(dot.row).id !== lane.id) continue;
      const step = dot.step % steps;
      const cells = byStep.get(step) ?? new Map<number, Cell>();
      const cell = cells.get(dot.row) ?? { row: dot.row, dots: [], fresh: false, voice: false };
      cell.dots.push(dot);
      cell.fresh ||= fresh?.has(dot.id) ?? false;
      cell.voice ||= !!dot.clipId;
      cells.set(dot.row, cell);
      byStep.set(step, cells);
    }
    if (!byStep.size) continue;

    // 2. Spread the hit budget evenly over the occupied steps.
    const budget = Math.max(1, Math.round((lane.hitsPerBar * steps * (density?.[lane.id] ?? 1)) / STEPS_PER_BAR));
    const turns = new Map<number, number>();
    const occupied = [...byStep.keys()].sort((a, b) => a - b);
    const on = euclid(occupied.length, budget, Math.floor(loop / HOLD) % occupied.length);
    occupied.forEach((s, i) => {
      if (on[i]) turns.set(s, occupied.length <= budget ? loop : timesChosen(occupied.length, budget, i, loop));
    });
    let extra = Math.round((FRESH_EXTRA * steps) / STEPS_PER_BAR);
    for (const s of occupied) {
      if (extra && !turns.has(s) && [...byStep.get(s)!.values()].some((c) => c.fresh)) {
        turns.set(s, loop);
        extra--;
      }
    }

    // 3 and 4. Fill the voice cap: fresh taps, then voice notes, then taps, rotating fairly.
    for (const [step, turn] of turns) {
      const cells = [...byStep.get(step)!.values()].sort((a, b) => a.row - b.row);
      const chosen: { cell: Cell; seen: number }[] = [];
      const tiers = [
        cells.filter((c) => c.fresh),
        cells.filter((c) => !c.fresh && c.voice),
        cells.filter((c) => !c.fresh && !c.voice),
      ];
      for (const [t, tier] of tiers.entries()) {
        // Voice notes go before taps, but always leave one slot so taps are still heard.
        const spare = t === 1 && tiers[2].length ? 1 : 0;
        const slots = lane.maxVoices - chosen.length - spare;
        if (slots <= 0) continue;
        tier.forEach((cell, i) => {
          const seen = rotation(tier.length, slots, i, turn);
          if (seen >= 0) chosen.push({ cell, seen });
        });
      }

      for (const { cell, seen } of chosen) {
        // Each doubling of the people on a cell counts the same, and about nine people max it out.
        const agree = Math.min(1, Math.log2(cell.dots.length) / 3.2);
        // Several recordings on one cell take turns. A just-placed one goes first.
        const clips = cell.dots.filter((d) => d.clipId);
        const clip = clips.find((d) => fresh?.has(d.id)) ?? clips[seen % (clips.length || 1)];
        plan[step].push({
          lane: lane.id,
          row: cell.row,
          gain: 0.58 + 0.42 * agree,
          brightness: 0.25 + 0.75 * agree,
          clipId: clip?.clipId ?? null,
          lean: cell.dots.reduce((sum, d) => sum + d.lean, 0) / cell.dots.length,
          dots: cell.dots,
        });
      }
    }
  }
  // A chord may play all three of its notes when there is room. On a full step it plays two,
  // and which one sits out changes every loop.
  for (const step of plan) {
    if (step.length <= MAX_VOICES) continue;
    const chord = step.filter((v) => v.lane === "pad");
    step.splice(step.indexOf(chord[loop % chord.length]), 1);
  }
  // 5. Equal power.
  for (const step of plan) for (const v of step) v.gain /= Math.sqrt(step.length);
  return plan;
}

/** The chaos test: `people` players who each tap 10 completely random places. */
export function simulateCrowd(people: number, random: () => number = Math.random): Dot[] {
  return Array.from({ length: people * MAX_DOTS }, (_, i) => ({
    id: `sim-${i}`,
    userId: `sim-${Math.floor(i / MAX_DOTS)}`,
    x: random(),
    y: random(),
  }));
}

/**
 * Four notes rising through the layers, one per beat, so an empty room is not silent. They
 * follow the chords like any dot, and leave as soon as people bring their own.
 * From AUDIO_SYSTEM.md, section 2.3.
 */
export const STARTERS: Dot[] = [
  { id: "starter-1", userId: "starter", x: 0.03, y: 0.88 },
  { id: "starter-2", userId: "starter", x: 0.28, y: 0.66 },
  { id: "starter-3", userId: "starter", x: 0.53, y: 0.42 },
  { id: "starter-4", userId: "starter", x: 0.78, y: 0.16 },
];
