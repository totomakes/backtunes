import { SAVE_MU_LAW, encodeWav } from "@/audio/voice";
import { db } from "./supabase";

/** Marks an added sound: a higher sample rate, and it may ring longer than a voice note. */
const SAMPLE = ".sample.wav";
export const isSample = (path: string) => path.endsWith(SAMPLE);

interface NewClip { samples: Float32Array; rate: number; sample?: boolean; hz?: number; melodic?: boolean }

/** Uploads a finished sound and registers it. Returns its id, ready to be put on a dot. */
export async function saveClip(roomId: string, userId: string, { samples, rate, sample, hz = 0, melodic = false }: NewClip): Promise<string> {
  const id = crypto.randomUUID();
  const path = `${roomId}/${userId}/${id}${sample ? SAMPLE : ".wav"}`;
  const up = await db().storage.from("voice-clips").upload(path, encodeWav([samples], rate, SAVE_MU_LAW && !sample), { contentType: "audio/wav" });
  if (up.error) throw up.error;
  const row = await db().from("clips").insert({ id, room_id: roomId, storage_path: path, hz, melodic });
  if (row.error) throw row.error;
  return id;
}

/** Fetches a sound for the engine, or null when it is not there or not yours to hear. */
export async function loadClip(id: string): Promise<{ data: ArrayBuffer; sample: boolean } | null> {
  const { data: clip } = await db().from("clips").select("storage_path").eq("id", id).single();
  const { data: file } = clip ? await db().storage.from("voice-clips").download(clip.storage_path) : { data: null };
  return clip && file ? { data: await file.arrayBuffer(), sample: isSample(clip.storage_path) } : null;
}
