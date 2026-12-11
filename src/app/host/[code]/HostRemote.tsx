"use client";

import { useSyncExternalStore } from "react";
import { HostPanel } from "@/components/HostPanel";
import { useHost } from "@/lib/useHost";

/** The key sits after the #, which browsers never send to a server. */
export function HostRemote({ code }: { code: string }) {
  const key = useSyncExternalStore(() => () => {}, () => location.hash.slice(1), () => null);
  return key === null ? null : <Remote code={code} hostKey={key} />;
}

function Remote({ code, hostKey }: { code: string; hostKey: string }) {
  const { room, error, status, ...host } = useHost(code, hostKey);
  if (error) return <main className="grid min-h-dvh place-content-center p-6 text-center text-xl">{error}</main>;
  if (!room) return <main className="grid min-h-dvh place-content-center text-muted">Opening the room</main>;
  return (
    <main className="mx-auto max-w-md p-5 pb-16">
      <header className="mb-6 flex items-baseline justify-between">
        <h1 className="text-2xl font-bold">Host controls</h1>
        <p className="text-muted">{room.code}, {host.people} here</p>
      </header>
      <HostPanel room={room} players={host.players} dotCounts={host.dotCounts} take={status?.take ?? null} playing={status?.playing ?? true} canRecord
        onPatch={host.patch} onCommand={(c) => host.say("command", c)} onClear={host.clear} onBan={host.ban} />
    </main>
  );
}
