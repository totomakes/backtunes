"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Dot } from "@/audio/types";
import type { Cursor } from "./cursors";
import { EMPTY, KEPT_DOTS, ROOM_DOTS, place, shareFor, thin } from "./fullRoom";

/** How people spread over the layers: mostly melody, least bass. SonicCanvas spec, section 7.3. */
function height() {
  const r = Math.random();
  const [low, high] = r < 0.15 ? [0.82, 0.95] : r < 0.4 ? [0.58, 0.76] : r < 0.78 ? [0.27, 0.53] : [0.06, 0.21];
  return low + Math.random() * (high - low);
}

/**
 * Pretend guests for rehearsing. Each one keeps tapping at random, and only this screen sees them.
 * They follow the rules of a full room, in the space the `real` dots leave.
 */
export function usePretendPeople(people: number, real: number) {
  const [count, setCount] = useState(0);
  const [life, setLife] = useState(EMPTY);
  const { dots, thinning } = life;
  const size = useRef({ people, real });
  useEffect(() => { size.current = { people, real }; }, [people, real]);
  const cursors = useRef(new Map<number, Cursor>());

  useEffect(() => {
    if (!count) return;
    // Everyone taps about once every four seconds, at uneven moments.
    let timer: ReturnType<typeof setTimeout>;
    const tap = () => {
      const who = Math.floor(Math.random() * count);
      const userId = `pretend-${who}`;
      const dot: Dot = { id: crypto.randomUUID(), userId, x: Math.random(), y: height() };
      const n = -1 - who;
      cursors.current.set(n, { n, x: dot.x, y: dot.y, at: Date.now() });
      const { people, real } = size.current;
      setLife((l) => place(l, dot, shareFor(people + count), Math.max(KEPT_DOTS + 1, ROOM_DOTS - real)));
      timer = setTimeout(tap, Math.random() * (8000 / count));
    };
    tap();
    return () => clearTimeout(timer);
  }, [count]);
  useEffect(() => {
    if (!thinning) return;
    const t = setInterval(() => setLife(thin), 1000);
    return () => clearInterval(t);
  }, [thinning]);

  const add = useCallback((n: number) => setCount((c) => c + n), []);
  const reset = useCallback(() => { setCount(0); setLife(EMPTY); cursors.current.clear(); }, []);
  const move = useCallback((id: string, x: number, y: number) => setLife((l) => ({ ...l, dots: l.dots.map((d) => (d.id === id ? { ...d, x, y } : d)) })), []);
  const readCursors = useCallback(() => [...cursors.current.values()], []);
  return { count, dots, readCursors, add, move, reset };
}
