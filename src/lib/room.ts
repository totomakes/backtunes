import type { Dot } from "@/audio/types";
import { db } from "./supabase";

export interface Room {
  id: string;
  code: string;
  vibe: string;
  /** The room was full, and is being brought back to 50 dots. */
  thinning?: boolean;
}

/** What the Stage tells every phone. Short keys: this goes to 70+ phones again and again. */
export interface Snapshot {
  /** Everyone's dots, packed. */
  d: string;
  /** How many dots people placed. The picture may also hold starter notes. */
  t?: number;
  /** People in the room. */
  n: number;
  /** Dots each person gets right now. */
  m: number;
  /** Genre. */
  v: string;
  /** Lets a phone play along: random seed, position in 16ths, drums on. Null when stopped. */
  k: [number, number, 0 | 1] | null;
  /** Beam: where it is (0-1) and seconds per lap, or null when stopped. */
  b: [number, number] | null;
}

/** Remembers on this device which room it hosts, so the home page can offer the way back. */
export const HOSTED_KEY = "backtunes-hosted";

export const stageTopic = (id: string) => `stage:${id}`;
export const roomTopic = (id: string) => `room:${id}`;

/** Every dot in the room, oldest first. Paged, because the API returns at most 1000 rows. */
export async function loadDots(roomId: string): Promise<Dot[]> {
  const out: Dot[] = [];
  for (;;) {
    const { data, error } = await db().from("dots").select("id,user_id,x,y,clip_id")
      .eq("room_id", roomId).order("seq").range(out.length, out.length + 999);
    if (error) throw error;
    out.push(...data.map((d) => ({ id: d.id, userId: d.user_id, x: d.x, y: d.y, clipId: d.clip_id })));
    if (data.length < 1000) return out;
  }
}

/** Joins as a player. Calling it again is the heartbeat that keeps this person counted as here. */
export async function joinRoom(code: string): Promise<{ room: Room; number: number }> {
  const { data, error } = await db().rpc("join_room", { room_code: code });
  if (error) throw error;
  return { room: data[0].room, number: data[0].player_number };
}

/** Guests often join on a bad connection. Say what went wrong and what to do. */
export function explain(e: unknown): string {
  const m = e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e);
  if (m.includes("ROOM_NOT_FOUND")) return "This room is closed. Go to the start page to see what is playing.";
  if (m.includes("REMOVED_FROM_ROOM")) return "The host removed you from this room.";
  if (m.includes("ROOM_OPEN")) return "Another room is open right now, and only one can be open at a time. Join that one from the start page.";
  if (m.includes("Too many rooms")) return "You have started a lot of rooms. Try again in an hour.";
  if (/rate limit/i.test(m)) return "Too many people joined from this Wi-Fi at once. Wait a minute, or switch to mobile data.";
  if (/fetch|network|load failed/i.test(m)) return "No connection. Check your internet and try again.";
  return "Something went wrong. Try again.";
}

/** A distinct colour per player. Steps around the wheel by the golden angle. */
export const playerColor = (n: number) => `oklch(0.8 0.14 ${Math.round((n * 137.5) % 360)})`;
