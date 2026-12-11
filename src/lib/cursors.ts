/** Someone's pointer. `n` is their player number. */
export interface Cursor { n: number; x: number; y: number; at: number }
/** The same over the wire: [player, x, y] in thousandths. */
export type PackedCursor = [number, number, number];

/**
 * Live messages per second the Supabase plan can take. Free allows 100 and Pro 2,500, so after
 * an upgrade set NEXT_PUBLIC_REALTIME_BUDGET=2000 and cursors get smooth for a full room.
 */
const BUDGET = Number(process.env.NEXT_PUBLIC_REALTIME_BUDGET) || 90;

/** Milliseconds between two messages from one person. Each reaches everyone, and about a third of a room moves at once. */
export const cursorPace = (people: number) => Math.max(120, (people * people) / 3 / (BUDGET * 0.6) * 1000);

/** With more people than this, cursors go along with each reading of the room instead of the live channel. */
export const LIVE_CURSORS = 20;

/** A cursor that has not moved for this long is gone. */
export const CURSOR_MS = 15_000;

export const pack = (c: Cursor): PackedCursor => [c.n, Math.round(c.x * 1000), Math.round(c.y * 1000)];
export const unpack = ([n, x, y]: PackedCursor, at: number): Cursor => ({ n, x: x / 1000, y: y / 1000, at });
