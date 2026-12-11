"use client";

import { useEffect, useState } from "react";
import type { Dot } from "@/audio/types";
import { db } from "./supabase";

/** `played`: everyone who has ever joined, once each. */
export interface LiveSession { code: string; vibe: string; people: number; played?: number; dots: Dot[] }

const EVERY_MS = 4000;

/** The one room, re-read every few seconds while the page is visible. Needs no sign-in. */
export function useLiveSession(): LiveSession | null | undefined {
  const [live, setLive] = useState<LiveSession | null>();
  useEffect(() => {
    let off = false;
    const look = async () => {
      if (document.hidden) return;
      const { data, error } = await db().rpc("live_session");
      if (off) return;
      // On a failed check keep showing what we had.
      if (error) return setLive((now) => now ?? null);
      setLive(data && {
        ...data,
        dots: (data.dots as [string, number, number][]).map(([id, x, y]) => ({ id, userId: "guest", x, y })),
      });
    };
    void look();
    const timer = setInterval(look, EVERY_MS);
    document.addEventListener("visibilitychange", look);
    return () => {
      off = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, []);
  return live;
}
