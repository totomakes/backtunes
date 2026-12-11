import { expect, it } from "vitest";
import { sectionAt } from "./conductor";
import { VIBES } from "./vibes";

it("keeps moving, never repeats a section, and keeps calm genres calm", () => {
  for (let seed = 1; seed < 30; seed++) for (const vibe of Object.values(VIBES)) {
    const tour = Array.from({ length: 20 }, (_, n) => sectionAt(n, seed, vibe));
    expect(tour[0].name).toBe("groove");
    tour.forEach((s, i) => i && expect(s.name).not.toBe(tour[i - 1].name));
    if (vibe.calm) expect(tour.every((s) => s.speed === 1)).toBe(true);
  }
});
