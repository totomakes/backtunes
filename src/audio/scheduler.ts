import { LANES, MAX_DOTS, STEPS_PER_BAR, laneOf, type Dot, type Lane } from "./types";

/**
 * Decides which dots sound. Takes the whole crowd's dots, returns at most 8 voices per step.
 *
 *   1. Merge: dots on the same cell become one stronger voice. Agreement is emphasis.
 *   2. Hit budget: a layer may only sound on so many steps per bar, spread evenly.
 *   3. Voice cap: a layer may only sound so many notes per step.
 *   4. Fair rotation: whatever 2 and 3 leave out takes its turn on later loops.
 *   5. Equal power: each voice is scaled by 1/sqrt(n), so more voices never means louder.
 *
 * Pure and deterministic: same dots and loop number, same music.
 */

export interface Voice {
  lane: Lane;
  row: number;
  /** 0-1, already includes the equal-power scaling. */
  gain: number;
  /** 0-1, how many people agree on this cell. Opens the filter. */
  brightness: number;
  /** The voice note to play here, if it is a recorded one's turn. */
  clipId: string | null;
  /** Everyone whose dot this voice represents. */
  dotIds: string[];
}

export interface PlanOptions {
  /** Steps on the board: 16, or 32 for a two-bar board. */
  steps: number;
  /** How many times the board has looped. Drives the rotation. */
  loop: number;
  muted?: Lane[];
  /** Dots placed moments ago. They jump the queue so people hear their own tap. */
  fresh?: Set<string>;
}

interface Cell {
  row: number;
  dots: Dot[];
  human: boolean;
  fresh: boolean;
}

/** A rhythm choice holds for this many loops before rotating, so the ear can catch it. */
const HOLD = 2;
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

export function planLoop(dots: Dot[], { steps, loop, muted = [], fresh }: PlanOptions): Voice[][] {
  const plan: Voice[][] = Array.from({ length: steps }, () => []);

  for (const lane of LANES) {
    if (muted.includes(lane.id)) continue;

    // 1. Merge dots into cells, grouped by step.
    const byStep = new Map<number, Map<number, Cell>>();
    for (const dot of dots) {
      if (laneOf(dot.row).id !== lane.id) continue;
      const step = dot.step % steps;
      const cells = byStep.get(step) ?? new Map<number, Cell>();
      const cell = cells.get(dot.row) ?? { row: dot.row, dots: [], human: false, fresh: false };
      cell.dots.push(dot);
      cell.human ||= !dot.bot;
      cell.fresh ||= fresh?.has(dot.id) ?? false;
      cells.set(dot.row, cell);
      byStep.set(step, cells);
    }
    if (!byStep.size) continue;

    // 2. Spread the hit budget over the occupied steps. People's steps are served before bots'.
    const budget = Math.round((lane.hitsPerBar * steps) / STEPS_PER_BAR);
    const turns = new Map<number, number>();
    const serve = (pool: number[], hits: number) => {
      if (hits <= 0 || !pool.length) return;
      if (pool.length <= hits) return pool.forEach((s) => turns.set(s, loop));
      const on = euclid(pool.length, hits, Math.floor(loop / HOLD) % pool.length);
      pool.forEach((s, i) => on[i] && turns.set(s, timesChosen(pool.length, hits, i, loop)));
    };
    const occupied = [...byStep.keys()].sort((a, b) => a - b);
    const hasHuman = (s: number) => [...byStep.get(s)!.values()].some((c) => c.human);
    const peopleSteps = occupied.filter(hasHuman);
    serve(peopleSteps, budget);
    serve(occupied.filter((s) => !hasHuman(s)), budget - peopleSteps.length);
    let extra = Math.round((FRESH_EXTRA * steps) / STEPS_PER_BAR);
    for (const s of occupied) {
      if (extra && !turns.has(s) && [...byStep.get(s)!.values()].some((c) => c.fresh)) {
        turns.set(s, loop);
        extra--;
      }
    }

    // 3 and 4. Fill the voice cap: fresh taps, then people, then bots, each rotating fairly.
    for (const [step, turn] of turns) {
      const cells = [...byStep.get(step)!.values()].sort((a, b) => a.row - b.row);
      const chosen: { cell: Cell; seen: number }[] = [];
      const tiers = [
        cells.filter((c) => c.fresh),
        cells.filter((c) => !c.fresh && c.human),
        cells.filter((c) => !c.fresh && !c.human),
      ];
      for (const tier of tiers) {
        const slots = lane.maxVoices - chosen.length;
        if (slots <= 0) break;
        tier.forEach((cell, i) => {
          const seen = rotation(tier.length, slots, i, turn);
          if (seen >= 0) chosen.push({ cell, seen });
        });
      }

      // 5. Equal power.
      const scale = lane.gain / Math.sqrt(Math.max(1, chosen.length));
      for (const { cell, seen } of chosen) {
        const agree = Math.min(1, (cell.dots.length - 1) / 5);
        // Several recordings on one cell take turns. A just-placed one goes first.
        const clips = cell.dots.filter((d) => d.clipId);
        const clip = clips.find((d) => fresh?.has(d.id)) ?? clips[seen % (clips.length || 1)];
        plan[step].push({
          lane: lane.id,
          row: cell.row,
          gain: scale * (0.75 + 0.25 * agree),
          brightness: agree,
          clipId: clip?.clipId ?? null,
          dotIds: cell.dots.map((d) => d.id),
        });
      }
    }
  }
  return plan;
}

/**
 * Counter-rhythm for a quiet room: ghost dots in the layers people are not using.
 * They are bots, so they step aside as soon as someone taps there.
 */
export function fillDots(dots: Dot[], steps: number): Dot[] {
  const out: Dot[] = [];
  for (const [li, lane] of LANES.entries()) {
    const used = dots.filter((d) => !d.bot && laneOf(d.row).id === lane.id).length;
    const want = [3, 2, 5, 3][li] - Math.floor(used / 2);
    if (want <= 0) continue;
    euclid(steps, (want * steps) / STEPS_PER_BAR, li * 2 + 1).forEach((on, step) => {
      if (on) {
        const row = lane.from + ((step * 5 + li) % lane.rows);
        out.push({ id: `fill-${lane.id}-${step}`, userId: "fill", step, row, bot: true });
      }
    });
  }
  return out;
}

/** The chaos test: `people` players who each tap 10 completely random cells. */
export function simulateCrowd(people: number, steps: number, random: () => number = Math.random): Dot[] {
  return Array.from({ length: people * MAX_DOTS }, (_, i) => ({
    id: `sim-${i}`,
    userId: `sim-${Math.floor(i / MAX_DOTS)}`,
    step: Math.floor(random() * steps),
    row: Math.floor(random() * 12),
    bot: true,
  }));
}
