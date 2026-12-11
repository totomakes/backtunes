"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import QRCode from "qrcode";
import type { Engine, TakeProgress, TakeResult } from "@/audio/engine";
import { simulateCrowd } from "@/audio/scheduler";
import { LANES, type Dot } from "@/audio/types";
import { vibeOf } from "@/audio/vibes";
import { encodeWav } from "@/audio/voice";
import { Board } from "@/board/Board";
import { countCells, packCells } from "@/board/cells";
import { HostPanel } from "@/components/HostPanel";
import { roomTopic, settingsOf, type Command, type Snapshot } from "@/lib/room";
import { db } from "@/lib/supabase";
import { useHost } from "@/lib/useHost";

interface Saved { url: string; name: string; kind: "full" | "loop"; seconds: number; note: string }

function Qr({ text, className }: { text: string; className?: string }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    QRCode.toDataURL(text, { margin: 2, width: 640, color: { dark: "#0e1513", light: "#f4ecdb" } }).then(setSrc);
  }, [text]);
  // eslint-disable-next-line @next/next/no-img-element
  return src ? <img src={src} alt={`QR code for ${text}`} className={className} /> : <div className={className} />;
}

/** The speaker screen. The only device that makes sound. */
export function Stage({ code }: { code: string }) {
  const host = useHost(code);
  const { room, dots, people, say, onCommandRef } = host;
  const engine = useRef<Engine | null>(null);
  const [playing, setPlaying] = useState(false);
  const [starting, setStarting] = useState(false);
  const [canRecord, setCanRecord] = useState(false);
  const [take, setTake] = useState<TakeProgress | null>(null);
  const [saved, setSaved] = useState<Saved[]>([]);
  const [chord, setChord] = useState("");
  const [panel, setPanel] = useState(false);
  const [sim, setSim] = useState<Dot[]>([]);
  const origin = useSyncExternalStore(() => () => {}, () => location.origin, () => "");
  const [hostLink, setHostLink] = useState("");

  const steps = (room?.bars ?? 1) * 16;
  const all = useMemo(() => [...dots, ...sim], [dots, sim]);
  const cells = useMemo(() => countCells(all, steps), [all, steps]);

  useEffect(() => engine.current?.setDots(all), [all]);
  useEffect(() => { if (room) engine.current?.set(settingsOf(room)); }, [room]);

  const start = async () => {
    if (!room) return;
    setStarting(true);
    const Tone = await import("tone");
    const { Engine } = await import("@/audio/engine");
    if (!engine.current) {
      // A larger buffer: nobody plays live here, so stability matters more than latency.
      Tone.setContext(new Tone.Context({ latencyHint: "playback", lookAhead: 0.2 }));
      const e = new Engine();
      e.onTake = setTake;
      e.onTakeDone = (r) => void save(r);
      engine.current = e;
    }
    engine.current.set(settingsOf(room));
    engine.current.setDots(all);
    await engine.current.start();
    setCanRecord(engine.current.canRecord);
    setPlaying(true);
    setStarting(false);
  };

  const stop = () => {
    engine.current?.stop();
    setPlaying(false);
    setChord("");
  };

  const save = async ({ kind, channels, rate }: TakeResult) => {
    if (!room) return;
    const blob = encodeWav(channels, rate);
    const seconds = channels[0].length / rate;
    const name = `backtunes-${room.code}-${kind}-${new Date().toISOString().slice(11, 19).replace(/:/g, "")}.wav`;
    // Available right away from memory; the shareable link replaces it once uploaded.
    setSaved((s) => [{ url: URL.createObjectURL(blob), name, kind, seconds, note: "Uploading" }, ...s]);
    const path = `${room.id}/${name}`;
    const { error } = await db().storage.from("takes").upload(path, blob, { contentType: "audio/wav" });
    if (!error) await db().from("takes").insert({ room_id: room.id, storage_path: path, kind, seconds });
    const url = db().storage.from("takes").getPublicUrl(path, { download: name }).data.publicUrl;
    setSaved((s) => s.map((t) => (t.name !== name ? t
      : error ? { ...t, note: "Not uploaded. Download it now to keep it." } : { ...t, url, note: "" })));
  };

  const command = useCallback((c: Command) => {
    if (c.do === "record") engine.current?.record(c.kind);
    if (c.do === "finish") engine.current?.finishTake();
    if (c.do === "cancel") engine.current?.cancelTake();
  }, []);
  useEffect(() => { onCommandRef.current = command; }, [command, onCommandRef]);
  useEffect(() => { if (host.online) say("status", { playing, take }); }, [playing, take, host.online, say]);

  // Keep the laptop awake while it plays.
  useEffect(() => {
    if (!playing) return;
    let lock: WakeLockSentinel | undefined;
    const ask = () => document.visibilityState === "visible" && navigator.wakeLock?.request("screen").then((l) => { lock = l; }, () => {});
    ask();
    document.addEventListener("visibilitychange", ask);
    const t = setInterval(() => setChord(engine.current?.position()?.chord ?? ""), 120);
    return () => {
      document.removeEventListener("visibilitychange", ask);
      clearInterval(t);
      lock?.release();
    };
  }, [playing]);

  // Send phones one merged picture. The pace slows as the room grows, to stay under 50 messages
  // per second in total: the Free plan allows 100.
  const snapshot = useRef<() => Snapshot>(null);
  useEffect(() => {
    snapshot.current = () => {
      const e = engine.current;
      const at = playing ? e?.position() : null;
      const ms = e ? 15000 / e.tempo / (room?.double_time ? 2 : 1) : 0;
      return { c: packCells(cells), n: people, v: room!.vibe, l: room!.locked, o: room!.voice_enabled, s: steps, p: at ? [at.step, ms] : null };
    };
  });
  const roomId = room?.id;
  const pace = Math.max(800, people * 20);
  useEffect(() => {
    if (!roomId) return;
    const ch = db().channel(roomTopic(roomId), { config: { private: true } });
    let ready = false;
    let last = "";
    let quiet = 0;
    ch.subscribe((s) => { ready = s === "SUBSCRIBED"; last = ""; });
    const t = setInterval(() => {
      if (!ready || !snapshot.current) return;
      const snap = snapshot.current();
      const key = JSON.stringify({ ...snap, p: !!snap.p });
      quiet += pace;
      if (key === last && quiet < 8000) return;
      last = key;
      quiet = 0;
      ch.send({ type: "broadcast", event: "snapshot", payload: snap });
    }, pace);
    return () => {
      clearInterval(t);
      db().removeChannel(ch);
    };
  }, [roomId, pace]);

  const playhead = useCallback(() => engine.current?.position()?.step ?? null, []);
  const hits = useCallback(() => engine.current?.drainHits() ?? [], []);
  const spectrum = useCallback(() => {
    if (!engine.current) return null;
    return (engine.current.meter.getValue() as Float32Array).slice(0, 64).map((v) => Math.max(0, Math.min(1, (v + 95) / 70)));
  }, []);

  const showHostLink = async () => {
    if (!room) return;
    const { data } = await db().from("room_keys").select("host_key").eq("room_id", room.id).single();
    if (data) setHostLink(`${origin}/host/${room.code}#${data.host_key}`);
  };

  if (host.error) {
    return (
      <main className="grid min-h-dvh place-content-center gap-5 p-6 text-center">
        <p className="max-w-md text-xl">{host.error}</p>
        <Link className="btn btn-main justify-self-center" href="/">Go to the start page</Link>
      </main>
    );
  }
  if (!room) return <main className="grid min-h-dvh place-content-center text-muted">Opening the room</main>;

  const join = `${origin}/j/${room.code}`;
  const vibe = vibeOf(room.vibe);

  return (
    <main className="flex min-h-dvh flex-col gap-4 p-4 lg:h-dvh lg:flex-row lg:p-6">
      <div className="flex min-h-[60dvh] min-w-0 flex-1 flex-col lg:min-h-0">
        <header className="flex flex-wrap items-center gap-x-6 gap-y-3 pb-4">
          <h1 className="text-2xl font-bold">BackTunes</h1>
          <p className="text-lg text-muted">{vibe.name}{chord && <span className="ml-3 font-semibold text-cream">{chord}</span>}</p>
          <div className="ml-auto flex gap-2">
            {playing && <button className="btn" onClick={stop}>Stop</button>}
            <button className="btn" aria-expanded={panel} onClick={() => setPanel(!panel)}>{panel ? "Hide controls" : "Host controls"}</button>
          </div>
        </header>
        <div className="relative flex min-h-0 flex-1 gap-3">
          <div className="flex w-16 shrink-0 flex-col text-sm font-semibold">
            {[...LANES].reverse().map((l) => (
              <span key={l.id} className="flex items-center" style={{ flex: l.rows, color: `var(--color-${l.id})`, opacity: room.muted_lanes.includes(l.id) ? 0.3 : 1 }}>{l.label}</span>
            ))}
          </div>
          <Board className="h-full min-w-0 flex-1" cells={cells} steps={steps} playhead={playhead} hits={hits} spectrum={spectrum}
            label={`Shared board with ${all.length} dots`} />
          {!playing && (
            <div className="absolute inset-0 grid place-content-center bg-ink/70">
              <button className="btn btn-main min-h-16 px-10 text-xl" onClick={start} disabled={starting}>
                {starting ? "Starting" : "Start the music"}
              </button>
            </div>
          )}
        </div>
      </div>

      <aside className="flex shrink-0 flex-col gap-5 lg:w-72 lg:overflow-y-auto xl:w-80">
        {origin && <Qr text={join} className="aspect-square w-full max-w-80 rounded-2xl" />}
        <div>
          <p className="text-lg">Scan to add your dots</p>
          <p className="text-muted">or go to {origin.replace(/^https?:\/\//, "")} and enter</p>
          <p className="mt-1 text-6xl font-extrabold tracking-wide">{room.code}</p>
        </div>
        <p className="text-lg" aria-live="polite">
          <strong>{people}</strong> {people === 1 ? "person" : "people"}, <strong>{all.length}</strong> {all.length === 1 ? "dot" : "dots"}
        </p>
        {!host.online && <p className="text-live">Reconnecting. The music keeps playing.</p>}
        {take && <p className="font-semibold text-live" role="status">Recording</p>}
        {saved.map((t) => (
          <div key={t.name} className="rounded-2xl border border-line p-4">
            <p className="font-semibold">{t.kind === "full" ? "Full take" : "1-minute loop"}, {Math.round(t.seconds)} seconds</p>
            <audio controls loop={t.kind === "loop"} src={t.url} className="mt-2 h-10 w-full" />
            <div className="mt-2 flex items-center gap-3">
              <a className="btn" href={t.url} download={t.name}>Download</a>
              {t.note && <span className="text-sm text-muted">{t.note}</span>}
            </div>
          </div>
        ))}
      </aside>

      {panel && (
        <aside className="shrink-0 rounded-3xl bg-panel p-5 lg:w-88 lg:overflow-y-auto" aria-label="Host controls">
          <HostPanel room={room} players={host.players} dotCounts={host.dotCounts} take={take} playing={playing} canRecord={canRecord || !playing}
            onPatch={host.patch} onCommand={command} onClear={() => { setSim([]); void host.clear(); }} onBan={host.ban} />
          <div className="border-t border-line pt-5">
            {hostLink ? (
              <>
                <p className="mb-2 font-semibold">Scan with your own phone only</p>
                <Qr text={hostLink} className="aspect-square w-40 rounded-xl" />
                <button className="btn mt-3" onClick={() => setHostLink("")}>Hide</button>
              </>
            ) : <button className="btn w-full" onClick={showHostLink}>Control from your phone</button>}
            <button className="btn mt-2 w-full" onClick={() => setSim(sim.length ? [] : simulateCrowd(70, steps).map((d) => ({ ...d, bot: false })))}>
              {sim.length ? "Remove the pretend crowd" : "Try it with 70 pretend people"}
            </button>
          </div>
        </aside>
      )}
    </main>
  );
}
