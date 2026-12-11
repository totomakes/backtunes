/**
 * Checks the live backend with real anonymous users: the 10-dot cap, who may do what,
 * and the Stage feed. Run: node --env-file=.env.local scripts/check-backend.ts
 */
import { createClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
const user = async () => {
  const db = createClient(url, key, { auth: { persistSession: false } });
  const { data, error } = await db.auth.signInAnonymously();
  if (error) throw error;
  await db.realtime.setAuth();
  return { db, id: data.user!.id };
};
let failed = 0;
const check = (name: string, ok: boolean, detail: unknown = "") => {
  if (!ok) failed++;
  console.log(ok ? "ok  " : "FAIL", name, ok ? "" : detail);
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const [host, ana, ben, stranger] = await Promise.all([user(), user(), user(), user()]);
const { data: room, error } = await host.db.rpc("create_room");
if (error) throw error;
check("room gets a 4-letter code", /^[A-Z]{4}$/.test(room.code), room);

const heard: { event: string; at: number }[] = [];
const listen = (who: typeof host, topic: string) =>
  new Promise<string>((done) => {
    const ch = who.db.channel(topic, { config: { private: true } });
    if (who === host) ch.on("broadcast", { event: "*" }, (m) => heard.push({ event: m.event, at: Date.now() }));
    ch.subscribe((s) => (s === "SUBSCRIBED" || s === "CHANNEL_ERROR" || s === "TIMED_OUT") && done(s));
  });

const joined = await ana.db.rpc("join_room", { room_code: room.code.toLowerCase() });
check("join by code", joined.data?.[0]?.player_number === 1, joined);
check("second player gets number 2", (await ben.db.rpc("join_room", { room_code: room.code })).data?.[0]?.player_number === 2);
check("wrong code is refused", !!(await ana.db.rpc("join_room", { room_code: "ZZZZZ" })).error);

const status = await listen(host, `stage:${room.id}`);
check("host hears the stage feed", status === "SUBSCRIBED", status);
check("player cannot hear the stage feed", (await listen(ana, `stage:${room.id}`)) !== "SUBSCRIBED");
check("player hears the room feed", (await listen(ana, `room:${room.id}`)) === "SUBSCRIBED");
const pointers: string[] = [];
const hear = (who: typeof host, name: string) => new Promise<string>((done) => {
  who.db.channel(`cursor:${room.id}`, { config: { private: true } })
    .on("broadcast", { event: "at" }, () => pointers.push(name))
    .subscribe((s) => (s === "SUBSCRIBED" || s === "CHANNEL_ERROR" || s === "TIMED_OUT") && done(s));
});
check("host hears cursors", (await hear(host, "host")) === "SUBSCRIBED");
check("players cannot hear raw cursors", (await hear(ben, "ben")) !== "SUBSCRIBED");
await ana.db.channel(`cursor:${room.id}`, { config: { private: true } }).httpSend("at", { c: [1, 500, 500] });
await wait(1000);
check("a cursor reaches the host only", pointers.join() === "host", pointers);

check("stranger cannot hear the room feed", (await listen(stranger, `room:${room.id}`)) !== "SUBSCRIBED");

const place = (who: typeof host, step: number, row = 5, extra = {}) =>
  who.db.from("dots").insert({ room_id: room.id, x: step / 20, y: row / 12, ...extra });
const t0 = Date.now();
check("place a dot", !(await place(ana, 0)).error);
await wait(1200);
check("stage hears the dot", heard[0]?.event === "dot-added", heard);
console.log(`     tap to Stage: ${heard[0] ? heard[0].at - t0 : "?"} ms`);

await Promise.all(Array.from({ length: 13 }, (_, i) => place(ana, i + 1)));
const { data: mine } = await ana.db.from("dots").select("x").eq("user_id", ana.id);
check("14 fast taps leave 10 dots", mine?.length === 10, mine);
check("the first dot was the one replaced", !mine?.some((d) => d.x === 0), mine);
check("ben sees ana's dots", (await ben.db.from("dots").select("id")).data?.length === 10);
check("stranger sees nothing", (await stranger.db.from("dots").select("id")).data?.length === 0);
const one = mine![0] && (await ana.db.from("dots").select("id").limit(1).single()).data!.id;
await ben.db.from("dots").update({ x: 0.99 }).eq("id", one);
check("cannot move someone else's dot", (await ana.db.from("dots").select("x").eq("id", one).single()).data!.x < 0.9);
await ana.db.from("dots").update({ x: 0.95 }).eq("id", one);
check("can move your own dot", (await ana.db.from("dots").select("x").eq("id", one).single()).data!.x > 0.9);
check("stranger cannot place", !!(await place(stranger, 3)).error);
check("cannot place as someone else", !!(await ben.db.from("dots").insert({ room_id: room.id, x: 0.1, y: 0.1, user_id: ana.id })).error);
await ben.db.from("dots").delete().eq("user_id", ana.id);
check("cannot delete someone else's dots", (await ana.db.from("dots").select("id")).data?.length === 10);
await ben.db.from("rooms").update({ vibe: "lofi" }).eq("id", room.id);
check("player cannot change the vibe", (await host.db.from("rooms").select("vibe").single()).data?.vibe === "house");
check("player cannot read the host key", (await ben.db.from("room_keys").select("*")).data?.length === 0);
check("player cannot clear the board", !!(await ben.db.rpc("clear_board", { room: room.id })).error);

const { data: k } = await host.db.from("room_keys").select("host_key").single();
check("wrong host key is refused", !!(await ben.db.rpc("claim_host", { room_code: room.code, key: "nope" })).error);
check("host link works on a second device", !(await stranger.db.rpc("claim_host", { room_code: room.code, key: k!.host_key })).error);

const wav = new Blob([new Uint8Array(500)], { type: "audio/wav" });
const clip = crypto.randomUUID();
const path = `${room.id}/${ana.id}/${clip}.wav`;
const up = await ana.db.storage.from("voice-clips").upload(path, wav);
check("upload a voice clip", !up.error, up.error);
const row = await ana.db.from("clips").insert({ id: clip, room_id: room.id, storage_path: path, hz: 220, melodic: true });
check("register the clip", !row.error, row.error);
check("place it as a dot", !(await place(ana, 4, 7, { clip_id: clip })).error);
check("cannot use someone else's clip", !!(await place(ben, 4, 7, { clip_id: clip })).error);
check("host can hear the clip", !(await host.db.storage.from("voice-clips").download(path)).error);
check("other players cannot", !!(await ben.db.storage.from("voice-clips").download(path)).error);

heard.length = 0;
await host.db.from("rooms").update({ locked: true }).eq("id", room.id);
check("locked room refuses dots", !!(await place(ben, 2)).error);
await host.db.from("rooms").update({ locked: false }).eq("id", room.id);
await host.db.rpc("set_banned", { room: room.id, player: ana.id, ban: true });
check("banned player loses their dots", (await host.db.from("dots").select("id")).data?.length === 0);
check("banned player cannot place", !!(await place(ana, 2)).error);
check("banned player cannot rejoin", !!(await ana.db.rpc("join_room", { room_code: room.code })).error);
await place(ben, 2);
check("host clears the board", !(await host.db.rpc("clear_board", { room: room.id })).error);
await wait(1200);
check("stage hears room changes and the clear", heard.some((h) => h.event === "room") && heard.some((h) => h.event === "cleared"), heard);

const take = `${room.id}/check.wav`;
check("host saves a take", !(await host.db.storage.from("takes").upload(take, wav)).error);
check("player cannot save a take", !!(await ben.db.storage.from("takes").upload(`${room.id}/x.wav`, wav)).error);
const rival = await ben.db.rpc("create_room");
check("nobody can open a second room", !!rival.error?.message.includes("ROOM_OPEN"), rival);
check("the host gets their own room back", (await host.db.rpc("create_room")).data?.id === room.id);
await host.db.rpc("close_room", { room: room.id });
const after = await ben.db.rpc("create_room");
check("a closed room frees the spot", !after.error, after.error);
check("the old room cannot reopen meanwhile", !!(await host.db.rpc("set_live", { room: room.id, playing: true })).error);
await ben.db.rpc("close_room", { room: after.data?.id });
await host.db.storage.from("takes").remove([take]);
await host.db.storage.from("voice-clips").remove([path]);

console.log(failed ? `\n${failed} failed` : "\nAll good");
process.exit(failed ? 1 : 0);
