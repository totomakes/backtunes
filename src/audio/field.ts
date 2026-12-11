import { LANES, type Dot, type Seat } from "./types";

/**
 * Chaos in, harmony out: turns a free position into a musical one.
 *
 *   Left to right -> when it plays. Dots in a row are a sequence.
 *   Bottom to top -> how high it sounds. Bass, chords, melody, sparkle.
 *
 * Dots are never moved on screen. Only their sound is pulled into time and tune.
 */
export function seat(dot: Dot, steps: number): Seat {
  const at = Math.min(dot.x, 1 - 1e-6) * steps;
  const step = Math.floor(at);
  // A voice note always sings in the melody. Its height picks which melody note.
  if (dot.clipId) {
    const lead = LANES[2];
    const note = Math.floor(Math.min(1 - dot.y, 1 - 1e-6) * lead.rows);
    return { ...dot, step, row: lead.from + Math.max(0, note), lean: at - step };
  }
  let up = Math.min(1 - dot.y, 1 - 1e-6);
  let row = 0;
  for (const lane of LANES) {
    if (up < lane.height || lane === LANES[LANES.length - 1]) {
      row = lane.from + Math.min(lane.rows - 1, Math.floor((Math.max(0, up) / lane.height) * lane.rows));
      break;
    }
    up -= lane.height;
  }
  return { ...dot, step, row, lean: at - step };
}

/** Two characters per dot, so a 700-dot crowd is a 1.4 KB message. */
const LEVELS = 90;
const put = (v: number) => String.fromCharCode(35 + Math.round(v * (LEVELS - 1)));
export const packDots = (dots: Dot[]) => dots.map((d) => put(d.x) + put(d.y)).join("").replaceAll("\\", "[");
/** Ids come from the position, so a dot keeps its id from one message to the next. */
export const unpackDots = (s: string): Dot[] => {
  const copies = new Map<string, number>();
  return Array.from({ length: s.length >> 1 }, (_, i) => {
    const spot = s.slice(i * 2, i * 2 + 2);
    const copy = (copies.get(spot) ?? 0) + 1;
    copies.set(spot, copy);
    return {
      id: `crowd-${spot}-${copy}`,
      userId: "",
      x: (spot.charCodeAt(0) - 35) / (LEVELS - 1),
      y: (spot.charCodeAt(1) - 35) / (LEVELS - 1),
    };
  });
};
