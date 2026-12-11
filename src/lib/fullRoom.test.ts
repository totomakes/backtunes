import { describe, expect, it } from "vitest";
import { EMPTY, KEPT_DOTS, ROOM_DOTS, place, shareFor, thin, type Life } from "./fullRoom";

let n = 0;
const dot = (userId: string) => ({ id: `d${n++}`, userId, x: 0.5, y: 0.5 });
const fill = (people: number) => {
  let life: Life = EMPTY;
  for (let i = 0; !life.thinning; i++) life = place(life, dot(`p${i % people}`), shareFor(people));
  return life;
};

describe("a full room", () => {
  it("gives 10 dots each, and fewer past 50 people", () => {
    expect([1, 50, 51, 100, 250, 900].map(shareFor)).toEqual([10, 10, 10, 5, 2, 1]);
  });
  it("starts thinning at 500 and ends with 50, fairly shared", () => {
    let life = fill(50);
    expect(life.dots).toHaveLength(ROOM_DOTS);
    let seconds = 0;
    while (life.thinning) { life = thin(life); seconds++; }
    expect(seconds).toBe(30);
    expect(life.dots).toHaveLength(KEPT_DOTS);
    expect(new Set(life.dots.map((d) => d.userId)).size).toBe(50);
  });
  it("can be filled by any crowd of 50 or more", () => {
    for (const people of [50, 63, 72, 99, 101, 333]) {
      let life: Life = EMPTY;
      for (let i = 0; i < people * 10 && !life.thinning; i++) life = place(life, dot(`p${i % people}`), shareFor(people));
      expect([people, life.thinning]).toEqual([people, true]);
    }
  });
  it("never passes 500 and keeps dots placed while it thins", () => {
    let life = fill(50);
    const fresh: string[] = [];
    for (let i = 0; life.thinning; i++) {
      const d = dot(`late${i}`);
      fresh.push(d.id);
      life = place(life, d, 10);
      expect(life.dots.length).toBeLessThanOrEqual(ROOM_DOTS);
      life = thin(life);
    }
    expect(life.dots).toHaveLength(KEPT_DOTS);
    expect(fresh.every((id) => life.dots.some((d) => d.id === id))).toBe(true);
  });
  it("then swaps each new dot for the longest-living one, and grows again after 50", () => {
    let life = fill(50);
    while (life.thinning) life = thin(life);
    const first = life.dots[0].id;
    life = place(life, dot("new0"), 10);
    expect(life.dots.some((d) => d.id === first)).toBe(false);
    for (let i = 1; i < 50; i++) life = place(life, dot(`new${i}`), 10);
    expect([life.dots.length, life.kept.size]).toEqual([50, 0]);
    expect(place(life, dot("more"), 10).dots).toHaveLength(51);
  });
});
