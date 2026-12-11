import { describe, expect, it } from "vitest";
import { euclid, fillDots, planLoop, rotation, simulateCrowd } from "./scheduler";
import { LANES, type Dot } from "./types";

/** Repeatable randomness. */
const seeded = (s: number) => () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
const dot = (id: string, step: number, row: number, more: Partial<Dot> = {}): Dot => ({ id, userId: id, step, row, ...more });

describe("700 random dots", () => {
  const crowd = simulateCrowd(70, 16, seeded(7)).map((d) => ({ ...d, bot: false }));

  it("never exceeds the voice cap or the hit budget", () => {
    for (let loop = 0; loop < 64; loop++) {
      const plan = planLoop(crowd, { steps: 16, loop });
      for (const step of plan) expect(step.length).toBeLessThanOrEqual(8);
      for (const lane of LANES) {
        const hits = plan.filter((s) => s.some((v) => v.lane === lane.id));
        expect(hits.length).toBeLessThanOrEqual(lane.hitsPerBar);
        for (const s of hits) expect(s.filter((v) => v.lane === lane.id).length).toBeLessThanOrEqual(lane.maxVoices);
      }
    }
  });

  it("plays every single person's dots within 32 loops", () => {
    const heard = new Set<string>();
    for (let loop = 0; loop < 32; loop++) {
      for (const v of planLoop(crowd, { steps: 16, loop }).flat()) v.dotIds.forEach((id) => heard.add(id));
    }
    expect(heard.size).toBe(700);
  });

  it("is never louder per layer than that layer's own ceiling", () => {
    for (const step of planLoop(crowd, { steps: 16, loop: 3 })) {
      for (const lane of LANES) {
        const power = step.filter((v) => v.lane === lane.id).reduce((p, v) => p + v.gain ** 2, 0);
        expect(Math.sqrt(power)).toBeLessThanOrEqual(lane.gain + 1e-9);
      }
    }
  });
});

describe("rules", () => {
  it("merges a shared cell into one brighter voice", () => {
    const [one] = planLoop([dot("a", 0, 6)], { steps: 16, loop: 0 })[0];
    const merged = planLoop([dot("a", 0, 6), dot("b", 0, 6), dot("c", 0, 6)], { steps: 16, loop: 0 })[0];
    expect(merged).toHaveLength(1);
    expect(merged[0].gain).toBeGreaterThan(one.gain);
    expect(merged[0].brightness).toBeGreaterThan(one.brightness);
  });

  it("serves people before bots", () => {
    const dots = [dot("me", 0, 0), dot("bot", 0, 1, { bot: true })];
    for (let loop = 0; loop < 8; loop++) {
      expect(planLoop(dots, { steps: 16, loop })[0].map((v) => v.row)).toEqual([0]);
    }
  });

  it("plays a fresh tap right away, even on a packed board", () => {
    const crowd = simulateCrowd(70, 16, seeded(3)).map((d) => ({ ...d, bot: false }));
    for (let loop = 0; loop < 16; loop++) {
      const plan = planLoop([...crowd, dot("new", 5, 7)], { steps: 16, loop, fresh: new Set(["new"]) });
      expect(plan[5].some((v) => v.dotIds.includes("new"))).toBe(true);
    }
  });

  it("lets every recording on a crowded cell have a turn", () => {
    const dots = Array.from({ length: 5 }, (_, i) => dot(`v${i}`, 4, 6, { clipId: `clip${i}` }));
    const clips = new Set(Array.from({ length: 5 }, (_, loop) => planLoop(dots, { steps: 16, loop })[4][0].clipId));
    expect(clips.size).toBe(5);
  });

  it("folds a two-bar board onto one bar without losing dots", () => {
    expect(planLoop([dot("a", 20, 6)], { steps: 16, loop: 0 })[4]).toHaveLength(1);
    expect(planLoop([dot("a", 20, 6)], { steps: 32, loop: 0 })[20]).toHaveLength(1);
  });

  it("silences muted layers", () => {
    expect(planLoop([dot("a", 0, 0)], { steps: 16, loop: 0, muted: ["bass"] }).flat()).toHaveLength(0);
  });
});

it("rotation gives everyone an equal share", () => {
  for (let n = 1; n <= 9; n++) for (let slots = 1; slots <= 4; slots++) {
    const plays = new Array(n).fill(0);
    for (let turn = 0; turn < n * 4; turn++) {
      let used = 0;
      for (let i = 0; i < n; i++) {
        const seen = rotation(n, slots, i, turn);
        if (seen < 0) continue;
        expect(seen).toBe(n <= slots ? turn : plays[i]);
        plays[i]++;
        used++;
      }
      expect(used).toBe(Math.min(n, slots));
    }
    expect(new Set(plays).size).toBe(1);
  }
});

it("euclid spreads hits evenly", () => {
  expect(euclid(16, 4).flatMap((on, i) => (on ? [i] : []))).toEqual([0, 4, 8, 12]);
  expect(euclid(5, 9).every(Boolean)).toBe(true);
});

it("fill steps aside as people join", () => {
  const crowd = simulateCrowd(70, 16, seeded(1)).map((d) => ({ ...d, bot: false }));
  expect(fillDots([], 16).length).toBeGreaterThan(8);
  expect(fillDots(crowd, 16)).toHaveLength(0);
});
