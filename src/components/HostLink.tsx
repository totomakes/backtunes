"use client";

import { useEffect, useState } from "react";
import { db } from "@/lib/supabase";

/** Copies the private link that opens the Stage on another device, or here after the browser forgot. */
export function HostLink({ roomId, code }: { roomId: string; code: string }) {
  const [said, setSaid] = useState("");
  useEffect(() => {
    if (!said) return;
    const t = setTimeout(() => setSaid(""), 5000);
    return () => clearTimeout(t);
  }, [said]);
  // Read ahead of the tap: Safari only lets a page copy during the tap itself.
  const [key, setKey] = useState("");
  useEffect(() => {
    let off = false;
    db().from("room_keys").select("host_key").eq("room_id", roomId).maybeSingle()
      .then(({ data }) => { if (!off && data) setKey(data.host_key); });
    return () => { off = true; };
  }, [roomId]);
  const copy = () => navigator.clipboard.writeText(`${location.origin}/stage/${code}#host=${key}`)
    .then(() => setSaid("Copied. Keep it private"), () => setSaid("Could not copy. Try again"));
  return (
    <button className="btn" disabled={!key} title="Opens this Stage on another device. Anyone with it can host." onClick={() => void copy()}>
      <span role="status">{said || "Copy host link"}</span>
    </button>
  );
}
