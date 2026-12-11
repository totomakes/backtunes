"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { MAX_DOTS, type Dot } from "@/audio/types";
import type { Cursor } from "./cursors";

/** How people spread over the layers: mostly melody, least bass. SonicCanvas spec, section 7.3. */
function height() {
  const r = Math.random();
  const [low, high] = r < 0.15 ? [0.82, 0.95] : r < 0.4 ? [0.58, 0.76] : r < 0.78 ? [0.27, 0.53] : [0.06, 0.21];
  return low + Math.random() * (high - low);
}

/** Pretend guests for rehearsing. Each one keeps tapping at random, and only this screen sees them. */
export function usePretendPeople() {
  const [count, setCount] = useState(0);
  const [dots, setDots] = useState<Dot[]>([]);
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
      setDots((all) => {
        const own = all.filter((d) => d.userId === userId);
        const oldest = own.length >= MAX_DOTS ? own[0].id : null;
        return [...all.filter((d) => d.id !== oldest), dot];
      });
      timer = setTimeout(tap, Math.random() * (8000 / count));
    };
    tap();
    return () => clearTimeout(timer);
  }, [count]);

  const add = useCallback((n: number) => setCount((c) => c + n), []);
  const reset = useCallback(() => { setCount(0); setDots([]); cursors.current.clear(); }, []);
  const move = useCallback((id: string, x: number, y: number) => setDots((all) => all.map((d) => (d.id === id ? { ...d, x, y } : d))), []);
  const readCursors = useCallback(() => [...cursors.current.values()], []);
  return { count, dots, readCursors, add, move, reset };
}
