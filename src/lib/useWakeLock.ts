"use client";

import { useEffect } from "react";

/**
 * Keeps the screen on while `on`, so the music does not stop when the phone would dim and sleep.
 * The lock is let go whenever the page is hidden, so it is asked for again on the way back.
 */
export function useWakeLock(on: boolean) {
  useEffect(() => {
    if (!on || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let off = false;
    const ask = async () => {
      if (document.hidden || lock) return;
      try {
        lock = await navigator.wakeLock.request("screen");
        if (off) { void lock.release(); return; }
        lock.addEventListener("release", () => { lock = null; });
      } catch { /* Low battery mode or a denied request: the phone just sleeps as usual. */ }
    };
    const back = () => { if (!document.hidden) void ask(); };
    void ask();
    document.addEventListener("visibilitychange", back);
    return () => {
      off = true;
      document.removeEventListener("visibilitychange", back);
      void lock?.release();
    };
  }, [on]);
}
