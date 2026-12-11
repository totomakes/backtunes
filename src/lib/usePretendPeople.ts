"use client";

import { useCallback, useEffect, useState } from "react";
import { MAX_DOTS, type Dot } from "@/audio/types";

/** Pretend guests for rehearsing. Each one keeps tapping at random, and only this screen sees them. */
export function usePretendPeople() {
  const [count, setCount] = useState(0);
  const [dots, setDots] = useState<Dot[]>([]);

  useEffect(() => {
    if (!count) return;
    // Everyone taps about once every four seconds, at uneven moments.
    let timer: ReturnType<typeof setTimeout>;
    const tap = () => {
      const userId = `pretend-${Math.floor(Math.random() * count)}`;
      const dot: Dot = { id: crypto.randomUUID(), userId, x: Math.random(), y: Math.random() };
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
  const reset = useCallback(() => { setCount(0); setDots([]); }, []);
  return { count, dots, add, reset };
}
