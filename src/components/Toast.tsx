"use client";

import { useEffect, useState } from "react";

const SHOWN_MS = 6000;

/** A short message over the field that goes away by itself. */
export function Toast({ text }: { text: string }) {
  const [old, setOld] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setOld(text), text ? SHOWN_MS : 0);
    return () => clearTimeout(t);
  }, [text]);
  return (
    <p role="status" className={text && text !== old ? "pointer-events-none absolute bottom-4 left-4 max-w-[calc(100%-2rem)] rounded-2xl border border-line bg-ink/90 px-4 py-3" : "sr-only"}>
      {text !== old && text}
    </p>
  );
}
