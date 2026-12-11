import { STEPS_PER_BAR } from "./types";
import { vibeOf } from "./vibes";

/** How long the tempo glides after a change of genre. */
export const GLIDE_SECONDS = 4;

/**
 * The one song everybody hears. It reached `tick` (in 16ths) at `at`, the moment the music changed, or
 * will change, from one genre to another. private.song_now() in the database does the same sum.
 */
export interface Song { from: string; vibe: string; tick: number; at: number; seed: number }

/** Where the song is at a moment on the server's clock, in 16ths with a fraction. */
export function songAt(song: Song, now: number): number {
  const s = (now - song.at) / 1000;
  const b0 = vibeOf(song.from).bpm;
  const b1 = vibeOf(song.vibe).bpm;
  if (s <= 0) return song.tick + (s * b0) / 15;
  const k = Math.log(b1 / b0);
  // The tempo moves by equal ratios, as the audio engine's own ramp does.
  const glide = Math.abs(k) < 1e-9 ? (Math.min(s, GLIDE_SECONDS) * b1) / 15
    : ((b0 / 15) * GLIDE_SECONDS / k) * (Math.exp((k * Math.min(s, GLIDE_SECONDS)) / GLIDE_SECONDS) - 1);
  return song.tick + glide + (Math.max(0, s - GLIDE_SECONDS) * b1) / 15;
}

/** The genre sounding at that position. */
export const genreAt = (song: Song, tick: number) => (tick < song.tick ? song.from : song.vibe);

/** 0-1, left to right. */
export const phaseAt = (tick: number) => (((tick / STEPS_PER_BAR) % 1) + 1) % 1;
