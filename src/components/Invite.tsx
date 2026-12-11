"use client";

import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Dancer } from "./Dancer";

function Qr({ text, className }: { text: string; className?: string }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    QRCode.toDataURL(text, { margin: 2, width: 640, color: { dark: "#0e1513", light: "#f4ecdb" } }).then(setSrc);
  }, [text]);
  // eslint-disable-next-line @next/next/no-img-element
  return src ? <img src={src} alt={`QR code for ${text}`} className={className} /> : <div className={className} />;
}

/** The tiger standing on the QR code. The small overlap puts its feet on the edge. */
export function TigerQr({ link, tick, qrClass = "w-full" }: { link: string; tick: () => number | null; qrClass?: string }) {
  return (
    <>
      <Dancer tick={tick} className="pointer-events-none relative mx-auto -mb-1 w-16 md:-mb-[3%] md:w-3/5" />
      {link && <Qr text={link} className={`aspect-square rounded-2xl ${qrClass}`} />}
    </>
  );
}

/** Opens the phone's own share menu where there is one, and copies the link everywhere else. */
export function ShareButton({ link, className }: { link: string; className?: string }) {
  const [said, setSaid] = useState("");
  useEffect(() => {
    if (!said) return;
    const t = setTimeout(() => setSaid(""), 4000);
    return () => clearTimeout(t);
  }, [said]);
  const share = async () => {
    if (matchMedia("(pointer: coarse)").matches && "share" in navigator) {
      try {
        return await navigator.share({ title: "BackTunes", text: "Make music with us on BackTunes", url: link });
      } catch (e) {
        // Closing the menu is not a problem. Anything else falls back to copying.
        if ((e as DOMException).name === "AbortError") return;
      }
    }
    await navigator.clipboard.writeText(link).then(() => setSaid("Link copied"), () => setSaid("Copy the address instead"));
  };
  return <button className={`btn ${className ?? ""}`} onClick={() => void share()}><span role="status">{said || "Share the link"}</span></button>;
}

/** Full-screen on a phone, to hold up for someone else to scan. */
export function InviteSheet({ link, tick, onClose }: { link: string; tick: () => number | null; onClose: () => void }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  return (
    <section role="dialog" aria-modal="true" aria-label="Invite people" className="absolute inset-0 z-10 flex flex-col items-center justify-center-safe gap-4 overflow-y-auto bg-ink p-6 text-center">
      <div className="w-[min(70vw,45dvh)] shrink-0"><TigerQr link={link} tick={tick} /></div>
      <div>
        <p className="text-2xl font-extrabold">Scan to play</p>
        <p className="mt-1 break-all text-muted select-all">{link.replace(/^https?:\/\//, "")}</p>
      </div>
      <div className="flex w-full max-w-sm gap-2">
        <ShareButton link={link} className="btn-main flex-1" />
        <button className="btn" autoFocus onClick={onClose}>Close</button>
      </div>
    </section>
  );
}
