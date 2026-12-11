import { readFileSync, readdirSync } from "node:fs";
import { expect, test } from "vitest";
import { genreAt, phaseAt, songAt, type Song } from "./song";
import { VIBE_LIST } from "./vibes";

const song: Song = { from: "house", vibe: "cumbia", tick: 160, at: 1_000_000, seed: 1 };

test("the song runs at the old tempo, glides, then runs at the new one", () => {
  expect(songAt(song, song.at - 2000)).toBeCloseTo(160 - 16);
  expect(songAt(song, song.at)).toBeCloseTo(160);
  expect(songAt(song, song.at + 20_000) - songAt(song, song.at + 10_000)).toBeCloseTo(64);
  // Between the two tempos: 4 s is 32 ticks at 120 and 25.6 at 96.
  const glide = songAt(song, song.at + 4000) - 160;
  expect(glide).toBeGreaterThan(25.6);
  expect(glide).toBeLessThan(32);
});

test("it never jumps", () => {
  for (let t = -3000; t < 8000; t += 10) {
    const step = songAt(song, song.at + t + 10) - songAt(song, song.at + t);
    expect(step).toBeGreaterThan(0.06);
    expect(step).toBeLessThan(0.081);
  }
});

test("the genre changes on the bar", () => {
  expect(genreAt(song, 159.9)).toBe("house");
  expect(genreAt(song, 160)).toBe("cumbia");
  expect(phaseAt(-4)).toBeCloseTo(0.75);
});

test("the database knows the same genres and tempos", () => {
  const dir = "supabase/migrations/";
  const sql = readdirSync(dir).map((f) => readFileSync(dir + f, "utf8")).filter((s) => s.includes("function private.bpm")).at(-1)!;
  const [, body] = sql.match(/select case vibe ([^;]*?) end;/)!;
  const listed = Object.fromEntries([...body.matchAll(/when '(\w+)' then (\d+)/g)].map(([, id, bpm]) => [id, Number(bpm)]));
  const other = Number(body.match(/else (\d+)/)![1]);
  for (const v of VIBE_LIST) expect(listed[v.id] ?? other).toBe(v.bpm);
});
