"use client";

import { useState } from "react";
import { LANES } from "@/audio/types";
import type { TakeProgress } from "@/audio/engine";
import { VIBE_LIST, vibeOf } from "@/audio/vibes";
import { playerColor, type Command, type Player, type Room, type RoomPatch } from "@/lib/room";

const PHASES: Record<TakeProgress["phase"], string> = {
  waiting: "Starts on the next bar",
  intro: "Recording the intro",
  crowd: "Recording the crowd",
  closing: "Recording the closing",
  recording: "Recording the loop",
  saving: "Saving",
};

interface Props {
  room: Room;
  players: Player[];
  dotCounts: Map<string, number>;
  take: TakeProgress | null;
  playing: boolean;
  canRecord: boolean;
  onPatch: (patch: RoomPatch) => void;
  onCommand: (c: Command) => void;
  onClear: () => void;
  onBan: (userId: string, ban: boolean) => void;
}

const Section = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <section className="border-t border-line py-5 first:border-0 first:pt-0">
    <h2 className="mb-3 font-semibold text-muted">{title}</h2>
    {children}
  </section>
);

const Toggle = ({ on, label, hint, onChange }: { on: boolean; label: string; hint: string; onChange: (v: boolean) => void }) => (
  <button role="switch" aria-checked={on} onClick={() => onChange(!on)}
    className="flex min-h-12 w-full cursor-pointer items-center justify-between gap-4 text-left">
    <span>
      <span className="block font-semibold">{label}</span>
      <span className="block text-sm text-muted">{hint}</span>
    </span>
    <span className={`flex h-7 w-12 shrink-0 items-center rounded-full p-1 transition-colors ${on ? "bg-pad" : "bg-line"}`}>
      <span className={`size-5 rounded-full bg-cream transition-transform ${on ? "translate-x-5" : ""}`} />
    </span>
  </button>
);

/** Everything the host can steer. Shown on the Stage and on the host's phone. */
export function HostPanel({ room, players, dotCounts, take, playing, canRecord, onPatch, onCommand, onClear, onBan }: Props) {
  const [sure, setSure] = useState(false);
  const [draftBpm, setDraftBpm] = useState<number | null>(null);
  const bpm = draftBpm ?? room.bpm ?? vibeOf(room.vibe).bpm;
  const commitBpm = () => {
    if (draftBpm !== null) onPatch({ bpm: draftBpm });
    setDraftBpm(null);
  };

  return (
    <div>
      <Section title="Vibe">
        <div className="grid grid-cols-2 gap-2">
          {VIBE_LIST.map((v) => (
            <button key={v.id} aria-pressed={room.vibe === v.id} onClick={() => onPatch({ vibe: v.id, bpm: null })}
              className={`cursor-pointer rounded-2xl border p-3 text-left transition-colors ${room.vibe === v.id ? "border-cream bg-cream text-ink" : "border-line hover:border-muted"}`}>
              <span className="block font-semibold leading-tight">{v.name}</span>
              <span className={`mt-1 block text-sm leading-snug ${room.vibe === v.id ? "" : "text-muted"}`}>{v.blurb}</span>
            </button>
          ))}
        </div>
        <label className="mt-4 block">
          <span className="flex justify-between"><span className="font-semibold">Tempo</span><span>{bpm} BPM</span></span>
          <input type="range" min={60} max={160} value={bpm} className="mt-2 h-8 w-full accent-cream"
            onChange={(e) => setDraftBpm(Number(e.target.value))} onPointerUp={commitBpm} onKeyUp={commitBpm} onBlur={commitBpm} />
        </label>
      </Section>

      <Section title="Record">
        {take ? (
          <div>
            <p className="font-semibold" role="status">{PHASES[take.phase]}</p>
            <div className="mt-2 h-2 overflow-hidden rounded-full bg-line">
              <div className="h-full bg-live transition-[width]" style={{ width: `${Math.min(100, (take.bar / take.bars) * 100)}%` }} />
            </div>
            {take.phase !== "saving" && (
              <div className="mt-3 flex flex-wrap gap-2">
                {take.kind === "full" && take.phase !== "closing" && (
                  <button className="btn btn-main" onClick={() => onCommand({ do: "finish" })}>Go to the closing</button>
                )}
                <button className="btn" onClick={() => onCommand({ do: "cancel" })}>Cancel</button>
              </div>
            )}
          </div>
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              <button className="btn btn-live" disabled={!playing || !canRecord} onClick={() => onCommand({ do: "record", kind: "full" })}>Full take</button>
              <button className="btn" disabled={!playing || !canRecord} onClick={() => onCommand({ do: "record", kind: "loop" })}>1-minute loop</button>
            </div>
            <p className="mt-2 text-sm text-muted">
              {!canRecord ? "This browser cannot record. Open the Stage in Chrome."
                : playing ? "A full take adds an intro and a closing. The loop repeats without a gap."
                : "Start the music on the Stage to record."}
            </p>
          </>
        )}
      </Section>

      <Section title="Beat">
        <Toggle on={room.double_time} label="Double beat" hint="Dots play twice as fast" onChange={(v) => onPatch({ double_time: v })} />
        <Toggle on={room.bars === 2} label="Long board" hint="32 steps instead of 16" onChange={(v) => onPatch({ bars: v ? 2 : 1 })} />
        <Toggle on={room.fill_enabled} label="Fill the gaps" hint="Adds soft notes until people join in" onChange={(v) => onPatch({ fill_enabled: v })} />
      </Section>

      <Section title="Layers">
        <div className="grid grid-cols-2 gap-2">
          {[...LANES].reverse().map((l) => {
            const on = !room.muted_lanes.includes(l.id);
            return (
              <button key={l.id} aria-pressed={on} className={`btn justify-start ${on ? "" : "text-muted line-through"}`}
                onClick={() => onPatch({ muted_lanes: on ? [...room.muted_lanes, l.id] : room.muted_lanes.filter((m) => m !== l.id) })}>
                <span className="size-3 rounded-full" style={{ background: on ? `var(--color-${l.id})` : "var(--color-line)" }} />{l.label}
              </button>
            );
          })}
        </div>
      </Section>

      <Section title="Room">
        <Toggle on={!room.locked} label="Accept new dots" hint="Turn off to freeze the board" onChange={(v) => onPatch({ locked: !v })} />
        <button className={`btn mt-3 ${sure ? "btn-live" : ""}`} onBlur={() => setSure(false)}
          onClick={() => { if (sure) onClear(); setSure(!sure); }}>
          {sure ? "Tap again to clear everything" : "Clear the board"}
        </button>
      </Section>

      <Section title={`People (${players.length})`}>
        {players.length === 0 && <p className="text-muted">Nobody yet. Show the QR code.</p>}
        <ul className="max-h-72 overflow-y-auto">
          {players.map((p) => (
            <li key={p.user_id} className="flex min-h-12 items-center gap-3">
              <span className="size-3 shrink-0 rounded-full" style={{ background: playerColor(p.number) }} />
              <span className={p.banned ? "text-muted line-through" : ""}>Player {p.number}</span>
              <span className="text-sm text-muted">{dotCounts.get(p.user_id) ?? 0} dots</span>
              <button className="ml-auto min-h-11 cursor-pointer px-2 text-sm text-muted underline hover:text-cream" onClick={() => onBan(p.user_id, !p.banned)}>
                {p.banned ? "Let back in" : "Remove"}
              </button>
            </li>
          ))}
        </ul>
      </Section>
    </div>
  );
}
