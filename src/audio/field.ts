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
