import { describe, expect, it } from "vitest";
import { clashes, melodyPool, pitchTable } from "./harmony";
import { ROWS, laneOf } from "./types";
import { VIBE_LIST } from "./vibes";

describe.each(VIBE_LIST)("$name", (vibe) => {
  const table = pitchTable(vibe);

  it("gives every row a pitch on every chord", () => {
    for (const bar of table) {
      expect(bar).toHaveLength(ROWS);
      expect(bar.every(Number.isInteger)).toBe(true);
    }
  });

  it("never allows a minor second or minor ninth between any two rows", () => {
    table.forEach((bar, b) => {
      for (const lo of bar) for (const hi of bar) {
        if (hi > lo) expect(clashes(lo, hi), `${vibe.chords[b].name}: ${lo} under ${hi}`).toBe(false);
      }
    });
  });

  it("keeps layers in separate registers, and melody rows rising", () => {
    for (const bar of table) {
      const of = (id: string) => bar.filter((_, r) => laneOf(r).id === id);
      expect(Math.max(...of("bass"))).toBeLessThan(Math.min(...of("pad")));
      expect(Math.max(...of("pad"))).toBeLessThan(Math.min(...of("lead")));
      // The top of the melody may brush the lowest sparkle. Their sounds tell them apart.
      expect(Math.max(...of("lead"))).toBeLessThan(Math.max(...of("sparkle")));
      for (const id of ["pad", "lead", "sparkle"]) expect(of(id)).toEqual([...of(id)].sort((a, b) => a - b));
    }
  });

  it("puts the chord root on the bottom row", () => {
    table.forEach((bar, b) => expect(bar[0] % 12).toBe(vibe.chords[b].bass[0]));
  });

  it("leaves enough notes to make a melody", () => {
    for (const c of vibe.chords) expect(melodyPool(c, vibe.scale).length).toBeGreaterThanOrEqual(4);
  });
});
