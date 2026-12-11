import { describe, expect, it } from "vitest";
import { hype, poseAt } from "./Dancer";

const poses = (dots: number) => Array.from({ length: 16 }, (_, t) => poseAt(t + 0.5, dots));
const changes = (dots: number) => poses(dots).filter((p, i, a) => i > 0 && p !== a[i - 1]).length;

describe("the dancing tiger", () => {
  it("changes pose on every eighth note in a calm room", () => {
    expect(poses(10)).toEqual([0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7]);
  });
  it("goes twice as fast past 70 dots", () => {
    expect(changes(80)).toBe(15);
    expect(changes(80)).toBeGreaterThan(changes(70));
  });
  it("cycles faster and faster as the room fills", () => {
    const cycle = (dots: number) => poses(dots).reduce((n, p, i, a) => n + ((p - (a[i - 1] ?? p) + 8) % 8), 0);
    expect(cycle(150)).toBeGreaterThan(cycle(120));
    expect(cycle(120)).toBeGreaterThan(cycle(80));
    expect(cycle(80)).toBeGreaterThan(cycle(50));
  });
  it("only gets excited past 70", () => {
    expect(hype(70)).toBe(0);
    expect(hype(150)).toBe(1);
  });
});
