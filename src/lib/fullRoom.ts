import { MAX_DOTS, type Dot } from "../audio/types";

/** The same rules as the database (20261211080000_full_room.sql), for the pretend crowd. */
export const ROOM_DOTS = 500;
export const KEPT_DOTS = 50;
const THIN_STEP = 15;

/** Dots each person gets: 10, fewer when more than 50 share the room. Rounded up, so any big crowd can fill it. */
export const shareFor = (people: number) => Math.max(1, Math.min(MAX_DOTS, Math.ceil(ROOM_DOTS / Math.max(1, people))));

/** Dots oldest first. `kept` are the ones that outlive a full room. */
export interface Life { dots: Dot[]; kept: ReadonlySet<string>; thinning: boolean }
export const EMPTY: Life = { dots: [], kept: new Set(), thinning: false };

const without = (life: Life, ids: string[]): Life => {
  const gone = new Set(ids);
  return { ...life, dots: life.dots.filter((d) => !gone.has(d.id)), kept: new Set([...life.kept].filter((id) => !gone.has(id))) };
};

/** Everyone's newest dot first, then everyone's second newest, until there are 50. */
function survivors(dots: Dot[]): Set<string> {
  const turns = new Map<string, number>();
  const ranked = [...dots].reverse().map((d, age) => {
    const turn = turns.get(d.userId) ?? 0;
    turns.set(d.userId, turn + 1);
    return { id: d.id, turn, age };
  });
  return new Set(ranked.sort((a, b) => a.turn - b.turn || a.age - b.age).slice(0, KEPT_DOTS).map((d) => d.id));
}

export function place(before: Life, dot: Dot, share: number, room = ROOM_DOTS): Life {
  const own = before.dots.filter((d) => d.userId === dot.userId);
  const over = own.slice(0, Math.max(0, own.length + 1 - share)).map((d) => d.id);
  let life = without({ ...before, dots: [...before.dots, dot] }, over);
  const longest = () => life.dots.find((d) => d.id !== dot.id && life.kept.has(d.id));
  if (life.thinning) {
    life = { ...life, kept: new Set([...life.kept, dot.id]) };
    if (life.kept.size > KEPT_DOTS) life = without(life, [longest()!.id]);
  } else if (!over.length) {
    const old = longest();
    if (old) life = without(life, [old.id]);
  }
  if (!life.thinning && life.dots.length >= room) life = { ...life, kept: survivors(life.dots), thinning: true };
  const extra = life.dots.length - room;
  if (extra > 0) life = without(life, life.dots.filter((d) => !life.kept.has(d.id)).slice(0, extra).map((d) => d.id));
  return life;
}

/** One second of thinning out: the oldest go first. */
export function thin(before: Life): Life {
  if (!before.thinning) return before;
  const life = without(before, before.dots.filter((d) => !before.kept.has(d.id)).slice(0, THIN_STEP).map((d) => d.id));
  return { ...life, thinning: life.dots.length > life.kept.size };
}
