import type { Dot, Lane } from "@/audio/types";
import type { EngineSettings, TakeProgress } from "@/audio/engine";
import { db } from "./supabase";

export interface Room {
  id: string;
  code: string;
  vibe: string;
  bpm: number | null;
  bars: number;
  double_time: boolean;
  locked: boolean;
  voice_enabled: boolean;
  fill_enabled: boolean;
  muted_lanes: Lane[];
}

export type RoomPatch = Partial<Omit<Room, "id" | "code">>;

export interface Player {
  user_id: string;
  number: number;
  last_seen: string;
  banned: boolean;
}

export interface Take {
  id: string;
  kind: "full" | "loop";
  storage_path: string;
  seconds: number;
  created_at: string;
}

/** What the Stage tells every phone. Short keys: this goes to 70+ phones again and again. */
export interface Snapshot {
  /** Crowd cells, packed. */
  c: string;
  /** People in the room. */
  n: number;
  /** Vibe, locked, voice notes allowed, steps on the board. */
  v: string;
  l: boolean;
  o: boolean;
  s: number;
  /** Playhead: step right now and milliseconds per step, or null when stopped. */
  p: [number, number] | null;
}

/** Host remote -> Stage. */
export type Command = { do: "record"; kind: "full" | "loop" } | { do: "finish" } | { do: "cancel" };
/** Stage -> host remotes. */
export interface StageStatus {
  playing: boolean;
  take: TakeProgress | null;
}

export const settingsOf = (r: Room): EngineSettings => ({
  vibe: r.vibe,
  bpm: r.bpm,
  bars: r.bars,
  doubleTime: r.double_time,
  fill: r.fill_enabled,
  muted: r.muted_lanes,
});

export const stageTopic = (id: string) => `stage:${id}`;
export const roomTopic = (id: string) => `room:${id}`;

interface DotRow { id: string; user_id: string; step: number; row: number; clip_id: string | null }
const toDot = (d: DotRow): Dot => ({ id: d.id, userId: d.user_id, step: d.step, row: d.row, clipId: d.clip_id });

/** Every dot in the room, oldest first. Paged, because the API returns at most 1000 rows. */
export async function loadDots(roomId: string): Promise<Dot[]> {
  const out: Dot[] = [];
  for (;;) {
    const { data, error } = await db().from("dots").select("id,user_id,step,row,clip_id")
      .eq("room_id", roomId).order("seq").range(out.length, out.length + 999);
    if (error) throw error;
    out.push(...data.map(toDot));
    if (data.length < 1000) return out;
  }
}

export async function loadRoom(code: string): Promise<Room | null> {
  const { data, error } = await db().from("rooms").select("*").eq("code", code.toUpperCase()).maybeSingle();
  if (error) throw error;
  return data as Room | null;
}

/** Guests often type or scan on a bad connection. Say what went wrong and what to do. */
export function explain(e: unknown): string {
  const m = e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e);
  if (m.includes("ROOM_NOT_FOUND")) return "There is no room with that code. Check the code on the big screen.";
  if (m.includes("REMOVED_FROM_ROOM")) return "The host removed you from this room.";
  if (m.includes("BAD_HOST_LINK")) return "This host link does not work. Open a new one from the Stage.";
  if (m.includes("Too many rooms")) return "You have started a lot of rooms. Try again in an hour.";
  if (/rate limit/i.test(m)) return "Too many people joined from this Wi-Fi at once. Wait a minute, or switch to mobile data.";
  if (/fetch|network|load failed/i.test(m)) return "No connection. Check your internet and try again.";
  return "Something went wrong. Try again.";
}

/** A distinct colour per player. Steps around the wheel by the golden angle. */
export const playerColor = (n: number) => `oklch(0.8 0.14 ${Math.round((n * 137.5) % 360)})`;
