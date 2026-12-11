import type { Song } from "@/audio/song";
import type { Dot } from "@/audio/types";
import type { PackedCursor } from "./cursors";
import { db } from "./supabase";

export interface Room { id: string; code: string; vibe: string }

/** The room as the database sees it, for this player. */
export interface RoomState {
  people: number;
  /** Dots each person gets right now. */
  limit: number;
  /** Votes it takes: half the people here. */
  need: number;
  /** Server clock, in ms. */
  now: number;
  song: Song;
  /** When the canvas was last cleared by vote. */
  cleared: number | null;
  /** Votes so far, by genre, and "clear". */
  votes: Record<string, number>;
  /** What this person voted for. */
  mine: string[];
  /** Other people's, in a crowd. */
  cursors: PackedCursor[];
  /** Per genre with votes: how many it needs right now. The bar drops while a vote waits. */
  needs?: Record<string, number>;
  /** Per genre with votes: when it will win with the votes it has, in server time (ms). */
  due?: Record<string, number>;
  /** The next dots the tide back to 25 will take. */
  fading: string[];
  /** Changes with the dots. */
  key: string;
  /** [id, is it mine, x, y, clip, owner's player number], or null when nothing changed since `key`. */
  dots: [string, boolean, number, number, string | null, (number | null)?][] | null;
}

export const unpackDot = ([id, , x, y, clipId, owner]: NonNullable<RoomState["dots"]>[number], userId: string): Dot => ({ id, userId, x, y, clipId, owner: owner ?? undefined });

/** Joins the one room. The database still takes a code from the days of many rooms, and ignores it. */
export async function joinRoom(): Promise<{ room: Room; number: number }> {
  const { data, error } = await db().rpc("join_room", { room_code: "PLAY" });
  if (error) throw error;
  return { room: data[0].room, number: data[0].player_number };
}

/** Guests often join on a bad connection. Say what went wrong and what to do. */
export function explain(e: unknown): string {
  const m = e instanceof Error ? e.message : String((e as { message?: string })?.message ?? e);
  if (m.includes("REMOVED_FROM_ROOM")) return "You were removed from this room.";
  if (/rate limit/i.test(m)) return "Too many people joined from this Wi-Fi at once. Wait a minute, or switch to mobile data.";
  if (/fetch|network|load failed/i.test(m)) return "No connection. Check your internet and try again.";
  return "Something went wrong. Try again.";
}

/** A distinct colour per player. Steps around the wheel by the golden angle. */
export const playerColor = (n: number) => `oklch(0.8 0.14 ${Math.round((n * 137.5) % 360)})`;

/**
 * A change to someone's dots, sent player to player over Realtime the moment it happens, so other
 * screens show and play it without waiting to read the database. The database stays the truth:
 * the next reading of the room corrects anything that did not go through.
 */
export interface DotChange {
  add?: Dot;
  move?: { id: string; x: number; y: number };
  del?: string[];
}
