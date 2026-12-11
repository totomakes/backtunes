import type { Dot, Seat } from "./types";

/**
 * Chaos in, harmony out: turns a free position into a musical one.
 *
 *   Around the centre  -> when it plays. One lap is one loop, so there is no start or end.
 *   Distance from it   -> how high it sounds. Bass in the middle, sparkle at the edges.
 *
 * Nobody sees these boundaries. The field is drawn without cells, rings or lines.
 */

/** Outer distance of each of the 12 rows. 1 is the edge of the screen, corners reach 1.41. */
const REACH = [0.22, 0.32, 0.42, 0.51, 0.59, 0.67, 0.74, 0.81, 0.87, 0.94, 1.05, Infinity];
const TURN = Math.PI * 2;

/** 0-1 around the field, clockwise from the top. */
export const phaseOf = (x: number, y: number) => {
  const a = Math.atan2(x - 0.5, 0.5 - y) / TURN;
  return a < 0 ? a + 1 : a;
};

export const reachOf = (x: number, y: number) => Math.hypot((x - 0.5) * 2, (y - 0.5) * 2);

export function seat(dot: Dot, steps: number): Seat {
  const at = Math.min(phaseOf(dot.x, dot.y) * steps, steps - 1e-6);
  const step = Math.floor(at);
  const r = reachOf(dot.x, dot.y);
  return { ...dot, step, row: REACH.findIndex((edge) => r < edge), lean: at - step };
}

/** Two characters per dot, so a 700-dot crowd is a 1.4 KB message. */
const LEVELS = 90;
const put = (v: number) => String.fromCharCode(35 + Math.round(v * (LEVELS - 1)));
export const packDots = (dots: Dot[]) => dots.map((d) => put(d.x) + put(d.y)).join("").replaceAll("\\", "[");
export const unpackDots = (s: string): Dot[] =>
  Array.from({ length: s.length >> 1 }, (_, i) => ({
    id: `c${i}${s.slice(i * 2, i * 2 + 2)}`,
    userId: "",
    x: (s.charCodeAt(i * 2) - 35) / (LEVELS - 1),
    y: (s.charCodeAt(i * 2 + 1) - 35) / (LEVELS - 1),
  }));
