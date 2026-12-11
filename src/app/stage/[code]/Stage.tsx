"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import QRCode from "qrcode";
import type { Engine, Score, TakeProgress, TakeResult } from "@/audio/engine";
import { packDots } from "@/audio/field";
import { STARTERS } from "@/audio/scheduler";
import { STEPS_PER_BAR, type Dot } from "@/audio/types";
import { VIBE_LIST, vibeOf } from "@/audio/vibes";
import { encodeWav } from "@/audio/voice";
import { loadSound } from "@/lib/sound";
import { Field } from "@/board/Field";
import { Dancer } from "@/components/Dancer";
import { CURSOR_MS, cursorTopic, pack, paceFor, unpack, type Cursor, type PackedCursor } from "@/lib/cursors";
import { shareFor } from "@/lib/fullRoom";
import { HOSTED_KEY, roomTopic, type Snapshot } from "@/lib/room";
import { db } from "@/lib/supabase";
import { useMyDots } from "@/lib/useMyDots";
import { usePretendPeople } from "@/lib/usePretendPeople";
import { useStage } from "@/lib/useStage";

interface Saved { url: string; name: string; kind: "full" | "loop"; seconds: number; note: string }

const PHASES: Record<TakeProgress["phase"], string> = {
  waiting: "Recording starts on the next bar",
  intro: "Recording the intro",
  crowd: "Recording the crowd",
  closing: "Recording the closing",
  recording: "Recording the loop",
  saving: "Saving",
};

function Qr({ text, className }: { text: string; className?: string }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    QRCode.toDataURL(text, { margin: 2, width: 640, color: { dark: "#0e1513", light: "#f4ecdb" } }).then(setSrc);
  }, [text]);
  // eslint-disable-next-line @next/next/no-img-element
  return src ? <img src={src} alt={`QR code for ${text}`} className={className} /> : <div className={className} />;
}

/**
 * The speaker screen, and the host's own place to tap. An open room always plays: the song has its
 * own clock, so phones keep playing even while this screen has no sound.
 */
export function Stage({ code }: { code: string }) {
  const { room, userId, number, dots, people, error, online, setGenre, move, clear } = useStage(code);
  const roomId = room?.id;
  const my = useMyDots(roomId, userId, shareFor(people));
  const pretend = usePretendPeople(people, dots.length);
  const engine = useRef<Engine | null>(null);
  /** Sound is coming out of this screen. The room itself plays either way. */
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  /** The browser wants a tap before it allows sound. */
  const [blocked, setBlocked] = useState(false);
  /** Another room holds the one open spot. This one waits and comes back when it is free. */
  const [taken, setTaken] = useState(false);
  const live = !!roomId && !taken;
  const [take, setTake] = useState<TakeProgress | null>(null);
  const [saved, setSaved] = useState<Saved[]>([]);
  const [beat, setBeat] = useState(true);
  const [sure, setSure] = useState(false);
  const origin = useSyncExternalStore(() => () => {}, () => location.origin, () => "");

  const others = useMemo(() => [...dots.filter((d) => d.userId !== userId), ...pretend.dots], [dots, pretend.dots, userId]);
  const placed = others.length + my.mine.length;
  // Four soft starter notes keep an empty room from being silent.
  const shown = useMemo(() => (placed < STARTERS.length ? [...STARTERS, ...others] : others), [others, placed]);
  const all = useMemo(() => [...shown, ...my.mine], [shown, my.mine]);
  useEffect(() => engine.current?.setDots(all), [all]);
  useEffect(() => { if (room) engine.current?.setGenre(room.vibe); }, [room]);

  // The database decides which dots the host really has. Taps it has not confirmed yet stay on
  // screen. This also covers the host playing from a phone or a second tab at the same time.
  const { sync } = my;
  const confirmed = useRef(new Set<string>());
  useEffect(() => {
    const own = dots.filter((d) => d.userId === userId);
    own.forEach((d) => confirmed.current.add(d.id));
    sync(own, (d) => !confirmed.current.has(d.id));
  }, [dots, userId, sync]);

  const save = async ({ kind, channels, rate }: TakeResult) => {
    if (!room) return;
    const blob = encodeWav(channels, rate);
    const seconds = channels[0].length / rate;
    const name = `backtunes-${room.code}-${kind}-${new Date().toISOString().slice(11, 19).replace(/:/g, "")}.wav`;
    // Playable at once from memory. The shareable link replaces it when the upload is done.
    setSaved((s) => [{ url: URL.createObjectURL(blob), name, kind, seconds, note: "Uploading" }, ...s]);
    const path = `${room.id}/${name}`;
    const { error } = await db().storage.from("takes").upload(path, blob, { contentType: "audio/wav" });
    if (!error) await db().from("takes").insert({ room_id: room.id, storage_path: path, kind, seconds });
    const url = db().storage.from("takes").getPublicUrl(path, { download: name }).data.publicUrl;
    setSaved((s) => s.map((t) => (t.name !== name ? t
      : error ? { ...t, note: "Not uploaded. Download it now to keep it." } : { ...t, url, note: "" })));
  };

  // Where the song is. Read from the engine while it sounds, and counted on from there while it
  // does not, so a blocked, muted or interrupted Stage never stops the room.
  const song = useRef<{ seed: number; tick: number; at: number } | null>(null);
  const score = useCallback((): Score | null => {
    if (!live || !room) return null;
    const now = Date.now();
    const heard = playing ? engine.current?.score() : null;
    if (heard) {
      song.current = { seed: heard.seed, tick: heard.tick, at: now };
      return heard;
    }
    const s = (song.current ??= { seed: Math.floor(Math.random() * 1e9), tick: 0, at: now });
    s.tick += (now - s.at) / 1000 / (15 / vibeOf(room.vibe).bpm);
    s.at = now;
    return { seed: s.seed, tick: s.tick, beat };
  }, [live, room, playing, beat]);

  const latest = useRef({ live, muted, all, beat, vibe: room?.vibe, score, save });
  useEffect(() => { latest.current = { live, muted, all, beat, vibe: room?.vibe, score, save }; });

  /** Turns the sound on, or back on. Safe to call at any time. */
  const wake = useCallback(async () => {
    const { Tone, Engine } = await loadSound();
    const wanted = () => latest.current.live && !latest.current.muted;
    if (!wanted()) return;
    if (!engine.current) {
      // A larger buffer: steady sound matters more than reacting a few milliseconds sooner.
      Tone.setContext(new Tone.Context({ latencyHint: "playback", lookAhead: 0.2 }));
      const e = new Engine();
      engine.current = e;
      e.onTake = setTake;
      e.onTakeDone = (r) => void latest.current.save(r);
      // Sleep, a call or another app can cut the sound, and a tap can allow it.
      Tone.getContext().on("statechange", (state) => {
        if (state === "running") void wakeRef.current();
        else setPlaying(false);
      });
    }
    const e = engine.current;
    // A refused resume never settles, so it must not be awaited.
    void Tone.start().catch(() => {});
    for (let i = 0; i < 10 && Tone.getContext().state !== "running"; i++) await new Promise((r) => setTimeout(r, 50));
    if (!wanted()) return;
    if (Tone.getContext().state !== "running") return setBlocked(true);
    // After an interruption the transport carries on by itself. Restarting it would spoil a take.
    if (opening.current) return;
    if (!e.playing) {
      opening.current = true;
      try {
        const { vibe, all, beat, score } = latest.current;
        e.setGenre(vibe!);
        e.setDots(all);
        e.setBeat(beat);
        await e.start({ follow: score() ?? undefined });
      } finally {
        opening.current = false;
      }
      if (!wanted()) return e.stop();
    }
    setBlocked(false);
    // Not read from the engine: its clock only says so a moment after the start.
    setPlaying(true);
  }, []);
  const opening = useRef(false);
  const wakeRef = useRef(wake);

  // Sound starts by itself, also after a reload or after getting the spot back. If the browser
  // insists on a tap, the first one anywhere will do.
  useEffect(() => {
    if (!live || muted || playing) return;
    const again = () => void wake();
    again();
    window.addEventListener("click", again);
    window.addEventListener("keydown", again);
    document.addEventListener("visibilitychange", again);
    return () => {
      window.removeEventListener("click", again);
      window.removeEventListener("keydown", again);
      document.removeEventListener("visibilitychange", again);
    };
  }, [live, muted, playing, wake]);

  const silence = useCallback(() => {
    engine.current?.stop();
    setPlaying(false);
  }, []);
  // Leaving the page must also stop a wake-up that is still under way.
  useEffect(() => () => {
    latest.current = { ...latest.current, live: false };
    silence();
  }, [silence]);

  // Check in while this page is open. It keeps the room listed on the home page and holds the one
  // open spot. If another room took the spot meanwhile (this laptop slept), this one goes quiet but
  // keeps asking, and plays again as soon as the spot is free.
  useEffect(() => {
    if (!roomId) return;
    const checkIn = async () => {
      const { error } = await db().rpc("set_live", { room: roomId, playing: true });
      if (!error) return setTaken(false);
      if (!error.message.includes("ROOM_OPEN")) return;
      silence();
      setTaken(true);
    };
    const back = () => { if (!document.hidden) void checkIn(); };
    void checkIn();
    const t = setInterval(checkIn, 20_000);
    document.addEventListener("visibilitychange", back);
    window.addEventListener("online", back);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("online", back);
    };
  }, [roomId, silence]);
  // Leaving through a link frees the spot at once. A closed laptop frees it after 90 seconds.
  useEffect(() => {
    if (!roomId) return;
    localStorage.setItem(HOSTED_KEY, code.toUpperCase());
    return () => { void db().rpc("close_room", { room: roomId }).then(() => {}, () => {}); };
  }, [roomId, code]);

  // Keep the laptop awake while the room is open. A sleeping Stage loses its spot.
  useEffect(() => {
    if (!live) return;
    let lock: WakeLockSentinel | undefined;
    const ask = () => document.visibilityState === "visible" && navigator.wakeLock?.request("screen").then((l) => { lock = l; }, () => {});
    ask();
    document.addEventListener("visibilitychange", ask);
    return () => {
      document.removeEventListener("visibilitychange", ask);
      lock?.release();
    };
  }, [live]);

  // Send phones one merged picture. The pace slows as the room grows, to
  // stay inside the plan's message limit.
  const crowd = people + pretend.count;
  const snapshot = useRef<(() => Snapshot) | null>(null);
  useEffect(() => {
    snapshot.current = () => {
      const at = score();
      const lap = playing ? engine.current!.lapSeconds : (60 / vibeOf(room!.vibe).bpm) * 4;
      return { d: packDots(all), n: crowd, m: shareFor(people), v: room!.vibe, b: at ? [(at.tick / STEPS_PER_BAR) % 1, lap] : null, k: at ? [at.seed, Math.round(at.tick * 100) / 100, at.beat ? 1 : 0] : null };
    };
  });
  const crowdSize = useRef(0);
  useEffect(() => { crowdSize.current = people; }, [people]);

  // Pointers: phones send theirs to the Stage only, and the Stage sends everyone one merged list.
  const pointers = useRef(new Map<number, Cursor>());
  const { readCursors } = pretend;
  const everyPointer = useCallback(
    () => [...pointers.current.values(), ...readCursors()].filter((c) => Date.now() - c.at < CURSOR_MS),
    [readCursors],
  );
  const pointAt = useCallback((x: number, y: number) => {
    if (number) pointers.current.set(number, { n: number, x, y, at: Date.now() });
  }, [number]);

  useEffect(() => {
    if (!roomId) return;
    const ch = db().channel(roomTopic(roomId), { config: { private: true } });
    roomChannel.current = ch;
    const ears = db().channel(cursorTopic(roomId), { config: { private: true } })
      .on("broadcast", { event: "at" }, ({ payload }) => {
        const c = unpack(payload.c as PackedCursor, Date.now());
        pointers.current.set(c.n, c);
      })
      .subscribe();
    let ready = false;
    let last = "";
    let sentAt = 0;
    let lastPointers = "";
    ch.subscribe((s) => { ready = s === "SUBSCRIBED"; last = ""; });

    let snapTimer: ReturnType<typeof setTimeout>;
    const sendSnapshot = () => {
      snapTimer = setTimeout(sendSnapshot, paceFor(crowdSize.current, 0.3, 600));
      if (!ready || !snapshot.current) return;
      const snap = snapshot.current();
      const key = JSON.stringify({ ...snap, b: snap.b?.[1], k: snap.k && [snap.k[0], snap.k[2]] });
      if (key === last && Date.now() - sentAt < 5000) return;
      last = key;
      sentAt = Date.now();
      ch.send({ type: "broadcast", event: "snapshot", payload: snap });
    };
    let pointTimer: ReturnType<typeof setTimeout>;
    const sendPointers = () => {
      pointTimer = setTimeout(sendPointers, paceFor(crowdSize.current, 0.3, 90));
      const list = everyPointer().map(pack);
      const key = JSON.stringify(list);
      if (!ready || key === lastPointers) return;
      lastPointers = key;
      ch.send({ type: "broadcast", event: "cursors", payload: { c: list } });
    };
    sendSnapshot();
    sendPointers();
    return () => {
      clearTimeout(snapTimer);
      clearTimeout(pointTimer);
      roomChannel.current = null;
      db().removeChannel(ch);
      db().removeChannel(ears);
    };
  }, [roomId, everyPointer]);
  const otherPointers = useCallback(() => everyPointer().filter((c) => c.n !== number), [everyPointer, number]);

  // Fetch each new voice note once, so it is ready before the beam reaches it.
  const loading = useRef(new Set<string>());
  useEffect(() => {
    if (!playing) return;
    for (const { clipId } of all) {
      if (!clipId || loading.current.has(clipId)) continue;
      loading.current.add(clipId);
      (async () => {
        const { data: clip } = await db().from("clips").select("storage_path").eq("id", clipId).single();
        const { data: file } = clip ? await db().storage.from("voice-clips").download(clip.storage_path) : { data: null };
        if (!clip || !file) throw new Error("clip not ready");
        engine.current!.addClip(clipId, await file.arrayBuffer());
      })().catch(() => loading.current.delete(clipId));
    }
  }, [all, playing]);

  const roomChannel = useRef<ReturnType<ReturnType<typeof db>["channel"]> | null>(null);
  const { move: moveMine } = my;
  const { move: movePretend } = pretend;
  const drag = useCallback((dot: Dot, x: number, y: number, done: boolean) => {
    if (dot.userId === userId) return void moveMine(dot, x, y, done);
    if (dot.userId.startsWith("pretend-")) return movePretend(dot.id, x, y);
    void move(dot, x, y, done);
    // Its owner's phone has to follow.
    if (done) roomChannel.current?.send({ type: "broadcast", event: "moved", payload: { id: dot.id, x, y } });
  }, [userId, move, moveMine, movePretend]);

  const tick = useCallback(() => score()?.tick ?? null, [score]);
  const beam = useCallback(() => {
    const t = tick();
    return t === null ? null : (t / STEPS_PER_BAR) % 1;
  }, [tick]);
  const hits = useCallback(() => engine.current?.drainHits() ?? [], []);
  const energy = useCallback(() => {
    const bins = engine.current?.meter.getValue() as Float32Array | undefined;
    return bins ? Math.max(0, Math.min(1, (bins[1] + 70) / 50)) : 0.2;
  }, []);

  if (error || taken) {
    return (
      <main className="grid min-h-dvh place-content-center gap-5 p-6 text-center">
        <p className="max-w-md text-xl">{error ?? "Another room is open right now, and only one can be open at a time. Keep this page open: your room plays again by itself when that one closes."}</p>
        <Link className="btn btn-main justify-self-center" href="/">Go to the start page</Link>
      </main>
    );
  }
  if (!room) return <main className="grid min-h-dvh place-content-center text-muted">Opening the room</main>;

  const join = `${origin}/j/${room.code}`;

  return (
    <main className="grid h-dvh grid-cols-1 grid-rows-[minmax(0,1fr)_auto] overflow-hidden md:grid-cols-[minmax(0,1fr)_clamp(12rem,22vw,22rem)]">
      <div className="relative min-h-0 min-w-0">
        <Field className="absolute inset-0 size-full" dots={shown} mine={my.mine} beam={beam} hits={hits} energy={energy} cursors={otherPointers} onCursor={pointAt}
          onTap={my.add} onTapDot={my.remove} movable={others} onMove={drag} label={`Open field with ${placed} dots. Tap to add yours.`} />
        {!playing && (muted || blocked) && (
          <button className="btn btn-main absolute left-1/2 top-1/2 min-h-16 -translate-1/2 px-10 text-xl whitespace-nowrap" onClick={() => setMuted(false)}>
            Turn the sound on
          </button>
        )}
      </div>

      <aside className="flex min-h-0 flex-row items-center gap-4 overflow-y-auto p-4 md:flex-col md:items-stretch md:justify-center-safe md:p-6">
        <div className="shrink-0">
          {/* Stands on the QR code. The small overlap puts its feet on the edge. */}
          <Dancer tick={tick} className="pointer-events-none relative mx-auto -mb-1 w-16 md:-mb-[3%] md:w-3/5" />
          {origin && <Qr text={join} className="aspect-square w-28 rounded-2xl md:w-full" />}
        </div>
        <div className="min-w-0">
          <p className="text-2xl font-extrabold leading-tight text-balance md:text-[clamp(1.5rem,2.6vw,2.5rem)]">Scan to play</p>
          <p className="mt-1 text-muted break-words">or open {origin.replace(/^https?:\/\//, "")}</p>
          <p className="mt-1" aria-live="polite">
            <strong>{crowd}</strong> {crowd === 1 ? "person" : "people"}, <strong>{placed}</strong> {placed === 1 ? "dot" : "dots"}
          </p>
          {!online && <p className="mt-1 text-live">Reconnecting. The music keeps playing.</p>}
        </div>
        {saved.map((t) => (
          <div key={t.name} className="min-w-52 rounded-2xl border border-line p-3">
            <p className="font-semibold">{t.kind === "full" ? "Full take" : "1-minute loop"}, {Math.round(t.seconds)} s</p>
            <audio controls loop={t.kind === "loop"} src={t.url} className="mt-2 h-9 w-full" />
            <a className="btn mt-2 w-full" href={t.url} download={t.name}>Download</a>
            {t.note && <p className="mt-1 text-sm text-muted">{t.note}</p>}
          </div>
        ))}
      </aside>

      <footer className="flex flex-wrap items-center gap-2 p-4 md:col-span-2 md:px-6" onPointerLeave={() => setSure(false)}>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Genre">
          {VIBE_LIST.map((v) => (
            <button key={v.id} aria-pressed={room.vibe === v.id} className={`btn ${room.vibe === v.id ? "btn-main" : ""}`} onClick={() => setGenre(v.id)}>{v.name}</button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-2 md:ml-auto">
          {take ? (
            <>
              <span className="font-semibold text-live" role="status">{PHASES[take.phase]}{take.phase !== "saving" && take.phase !== "waiting" && `, ${take.bar + 1} of ${take.bars}`}</span>
              {take.kind === "full" && take.phase === "crowd" && <button className="btn" onClick={() => engine.current?.finishTake()}>Go to the closing</button>}
              {take.phase !== "saving" && <button className="btn" onClick={() => engine.current?.cancelTake()}>Cancel</button>}
            </>
          ) : playing && (
            <>
              <button className="btn" onClick={() => engine.current?.record("full")}>Record full take</button>
              <button className="btn" onClick={() => engine.current?.record("loop")}>Record 1-min loop</button>
            </>
          )}
          <button className={`btn ${beat ? "btn-on" : "text-muted"}`} aria-pressed={beat} onClick={() => { setBeat(!beat); engine.current?.setBeat(!beat); }}>{beat ? "Beat on" : "Beat off"}</button>
          <button className="btn" onClick={() => pretend.add(10)}>Add 10 people</button>
          <button className={`btn ${sure ? "btn-live" : ""}`} onBlur={() => setSure(false)}
            onClick={() => { if (sure) { pretend.reset(); my.setMine([]); void clear(); } setSure(!sure); }}>
            {sure ? "Tap again to clear" : "Clear"}
          </button>
          {playing && !take && <button className="btn" onClick={() => { setMuted(true); silence(); }}>Mute this screen</button>}
        </div>
      </footer>
    </main>
  );
}
