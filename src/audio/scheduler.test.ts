import { describe, expect, it } from "vitest";
import { euclid, planLoop, rotation, simulateCrowd } from "./scheduler";
import { LANES, ROWS, type Seat } from "./types";
import { packDots, seat, unpackDots } from "./field";

/** Repeatable randomness. */
const seeded = (s: number) => () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
const dot = (id: string, step: number, row: number, more: Partial<Seat> = {}): Seat => ({ id, userId: id, x: 0, y: 0, lean: 0, step, row, ...more });

describe("700 random dots", () => {
  const crowd = simulateCrowd(70, seeded(7)).map((d) => seat(d, 16));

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
      for (const v of planLoop(crowd, { steps: 16, loop }).flat()) v.dots.forEach((d) => heard.add(d.id));
    }
    expect(heard.size).toBe(700);
  });

  it("is never louder than a single note", () => {
    for (const step of planLoop(crowd, { steps: 16, loop: 3 })) {
      expect(Math.sqrt(step.reduce((p, v) => p + v.gain ** 2, 0))).toBeLessThanOrEqual(1 + 1e-9);
    }
  });
});

describe("rules", () => {
  it("merges a shared cell into one brighter voice", () => {
    const [one] = planLoop([dot("a", 0, 8)], { steps: 16, loop: 0 })[0];
    const merged = planLoop([dot("a", 0, 8), dot("b", 0, 8), dot("c", 0, 8)], { steps: 16, loop: 0 })[0];
    expect(merged).toHaveLength(1);
    expect(merged[0].gain).toBeGreaterThan(one.gain);
    expect(merged[0].brightness).toBeGreaterThan(one.brightness);
    expect(one).toMatchObject({ gain: 0.58, brightness: 0.25 });
    const crowd = planLoop(Array.from({ length: 10 }, (_, i) => dot(`${i}`, 0, 8)), { steps: 16, loop: 0 })[0];
    expect(crowd).toMatchObject([{ gain: 1, brightness: 1 }]);
  });

  it("plays a fresh tap right away, even on a packed board", () => {
    const crowd = simulateCrowd(70, seeded(3)).map((d) => seat(d, 16));
    for (let loop = 0; loop < 16; loop++) {
      const plan = planLoop([...crowd, dot("new", 5, 9)], { steps: 16, loop, fresh: new Set(["new"]) });
      expect(plan[5].some((v) => v.dots.some((d) => d.id === "new"))).toBe(true);
    }
  });

  it("lets every recording on a crowded cell have a turn", () => {
    const dots = Array.from({ length: 5 }, (_, i) => dot(`v${i}`, 4, 8, { clipId: `clip${i}` }));
    const clips = new Set(Array.from({ length: 5 }, (_, loop) => planLoop(dots, { steps: 16, loop })[4][0].clipId));
    expect(clips.size).toBe(5);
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

describe("the open field", () => {
  it("hears any tap, wherever it lands", () => {
    for (const d of simulateCrowd(200, seeded(5))) {
      const s = seat(d, 16);
      expect(s.step).toBeGreaterThanOrEqual(0);
      expect(s.step).toBeLessThan(16);
      expect(s.row).toBeGreaterThanOrEqual(0);
      expect(s.row).toBeLessThan(ROWS);
    }
    const at = (x: number, y: number) => seat({ id: "", userId: "", x, y }, 16);
    expect(at(0, 1)).toMatchObject({ step: 0, row: 0 });
    expect(at(1, 0)).toMatchObject({ step: 15, row: ROWS - 1 });
  });

  it("packs a crowd and gets it back", () => {
    const crowd = simulateCrowd(70, seeded(2));
    const back = unpackDots(packDots(crowd));
    expect(back).toHaveLength(700);
    back.forEach((d, i) => {
      expect(Math.abs(d.x - crowd[i].x)).toBeLessThan(0.02);
      expect(Math.abs(d.y - crowd[i].y)).toBeLessThan(0.02);
    });
  });
});
