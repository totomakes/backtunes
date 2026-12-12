import { describe, expect, it } from "vitest";
import { clashes, keepApart, melodyPool, midiToHz, pitchTable } from "./harmony";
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

  it("keeps each layer rising inside its own register, with no overlap", () => {
    // Psychoacoustic sweet-spot ranges: warm bass, lush midrange pads, singable lead, glassy non-piercing sparkle.
    const range = { bass: [54, 240], pad: [125, 460], lead: [255, 1150], sparkle: [520, 2200] };
    for (const bar of table) {
      for (const [id, [min, max]] of Object.entries(range)) {
        const hz = bar.filter((_, r) => laneOf(r).id === id).map(midiToHz);
        expect(Math.min(...hz)).toBeGreaterThan(min);
        expect(Math.max(...hz)).toBeLessThan(max);
      }
      // Rows run low to high, so this covers both the order and the gaps between layers.
      bar.forEach((m, r) => r && expect(m).toBeGreaterThan(bar[r - 1]));
    }
  });

  it("puts the chord root on the bottom row", () => {
    table.forEach((bar, b) => expect(bar[0] % 12).toBe(vibe.chords[b].bass[0]));
  });

  it("leaves enough notes to make a melody", () => {
    for (const c of vibe.chords) expect(melodyPool(c, vibe.scale).length).toBeGreaterThanOrEqual(4);
  });
});

describe("notes that sound together", () => {
  it("sparkle is one close chord inside an octave", () => {
    for (const v of VIBE_LIST) for (const rows of pitchTable(v)) {
      const s = rows.slice(-3);
      expect(s[2] - s[0], v.name).toBeLessThan(12);
      expect(midiToHz(s[2]), v.name).toBeLessThan(5000);
    }
  });
  it("melody notes a tone apart do not play on the same step", () => {
    expect(keepApart([["lead", 72], ["lead", 74], ["lead", 76], ["pad", 73]])).toEqual([true, false, true, true]);
  });
});
