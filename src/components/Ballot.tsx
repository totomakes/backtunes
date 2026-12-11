"use client";

import { useEffect, useReducer, useState, type ReactNode } from "react";
import { VIBE_LIST } from "@/audio/vibes";
import type { RoomState } from "@/lib/room";

type Poll = Pick<RoomState, "votes" | "need" | "mine" | "needs" | "due">;

const clock = (ms: number) => { const s = Math.ceil(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

/** The button fills up as votes come in, and counts them. */
const fill = (votes: number, need: number) =>
  votes ? { backgroundImage: `linear-gradient(90deg, color-mix(in oklab, var(--color-sparkle) 24%, transparent) ${(votes / need) * 100}%, transparent 0)`, borderColor: "var(--color-sparkle)" } : undefined;
/** The vote count, in the accent colour so it stands out from the buttons. */
export const Tally = ({ votes, need, children }: { votes: number; need: number; children?: ReactNode }) => votes > 0 && (
  <span className="rounded-full bg-sparkle px-1.5 text-xs leading-[1.15rem] font-bold text-ink tabular-nums" aria-label={`${votes} of ${need} votes`}>{votes}/{need}{children}</span>
);

/**
 * Everyone picks the genre together. A vote needs half the people here at first; the longer it waits,
 * the fewer it needs, so even a lone vote wins in the end. Each button counts down to that moment.
 * `now` is the server's clock, so every screen shows the same time.
 */
export function GenreVote({ poll, playing, now: serverNow, onVote }: { poll: Poll; playing: string; now: () => number; onVote: (choice: string) => void }) {
  const [, tick] = useReducer((n: number) => n + 1, 0);
  const waiting = Object.keys(poll.due ?? {}).length > 0;
  useEffect(() => {
    if (!waiting) return;
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [waiting]);
  const at = serverNow();
  return (
    <div role="group" aria-label={`Vote for a genre. It takes ${poll.need} ${poll.need === 1 ? "vote" : "votes"}`} className="grid grid-cols-6 items-center gap-1.5 md:flex md:flex-wrap md:gap-2">
      {/* On a phone the count goes under the name, so a vote never resizes the canvas. */}
      <span className="hidden pr-1 text-sm text-muted md:inline" aria-hidden>Vote</span>
      {VIBE_LIST.map((v) => {
        const now = v.id === playing;
        const votes = poll.votes[v.id] ?? 0;
        const need = poll.needs?.[v.id] ?? poll.need;
        const left = (poll.due?.[v.id] ?? 0) - at;
        return (
          <button key={v.id} aria-current={now || undefined} aria-pressed={now ? undefined : poll.mine.includes(v.id)} onClick={() => !now && onVote(v.id)}
            className={`btn col-span-2 flex-col gap-0 whitespace-nowrap px-1 text-sm leading-tight first-of-type:col-span-3 nth-of-type-2:col-span-3 gap-y-0.5 md:flex-row md:gap-2 md:px-5 md:text-base ${now ? "btn-main cursor-default" : poll.mine.includes(v.id) ? "btn-on" : ""}`} style={now ? undefined : fill(votes, need)}>
            {v.name}{!now && <Tally votes={votes} need={need}>{left > 0 && <span className="font-semibold" aria-label={`, wins in ${clock(left)}`}> · {clock(left)}</span>}</Tally>}
          </button>
        );
      })}
    </div>
  );
}

/** Clearing takes half the room too. The vote that decides it asks once more. */
export function ClearVote({ poll, empty, onVote, className = "" }: { poll: Poll; empty: boolean; onVote: () => void; className?: string }) {
  const [sure, setSure] = useState(false);
  const votes = poll.votes.clear ?? 0;
  const mine = poll.mine.includes("clear");
  const decides = !mine && votes + 1 >= poll.need;
  return (
    <button aria-pressed={mine} disabled={empty && !mine} title={`Clears everyone's dots. Takes ${poll.need} ${poll.need === 1 ? "vote" : "votes"}.`}
      className={`btn whitespace-nowrap ${sure && decides ? "btn-live" : mine ? "btn-on" : ""} ${className}`} style={sure && decides ? undefined : fill(votes, poll.need)}
      onBlur={() => setSure(false)} onPointerLeave={(e) => e.pointerType === "mouse" && setSure(false)}
      onClick={() => {
        if (decides && !sure) return setSure(true);
        setSure(false);
        onVote();
      }}>
      {sure && decides ? "Tap again to clear" : <>Clear all<Tally votes={votes} need={poll.need} /></>}
    </button>
  );
}
