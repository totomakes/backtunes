"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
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
export function TigerQr({ link, tick, dots, qrClass = "w-full" }: { link: string; tick: () => number | null; dots?: number; qrClass?: string }) {
  return (
    <>
      <Dancer tick={tick} dots={dots} className="pointer-events-none relative mx-auto -mb-1 w-16 md:-mb-[3%] md:w-3/5" />
      {link && <Qr text={link} className={`aspect-square rounded-2xl ${qrClass}`} />}
    </>
  );
}

/** The link in plain sight, to select by hand or copy with one tap. */
export function CopyLink({ link, className = "" }: { link: string; className?: string }) {
  const [said, setSaid] = useState("");
  useEffect(() => {
    if (!said) return;
    const t = setTimeout(() => setSaid(""), 4000);
    return () => clearTimeout(t);
  }, [said]);
  const copy = () => navigator.clipboard.writeText(link).then(() => setSaid("Link copied"), () => setSaid("Select the link to copy"));
  return (
    <div className={`text-center ${className}`}>
      <p className="text-sm break-all select-all">{link.replace(/^https?:\/\//, "")}</p>
      <button className="btn mt-2 w-full" disabled={!link} onClick={() => void copy()}><span role="status">{said || "Copy link"}</span></button>
    </div>
  );
}

/** Opens the phone's own share menu. Not every browser has one, so copying is always there too. */
function ShareButton({ link, className }: { link: string; className?: string }) {
  const can = useSyncExternalStore(() => () => {}, () => "share" in navigator, () => false);
  if (!can) return null;
  // Closing the menu is not a problem.
  const share = () => navigator.share({ title: "BackTunes", text: "Make music with us on BackTunes", url: link }).catch(() => {});
  return <button className={`btn ${className ?? ""}`} onClick={() => void share()}>Share</button>;
}

/** Full-screen on a phone, to hold up for someone else to scan. */
export function InviteSheet({ link, tick, dots, onClose }: { link: string; tick: () => number | null; dots?: number; onClose: () => void }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [onClose]);
  return (
    <section role="dialog" aria-modal="true" aria-label="Invite people" className="absolute inset-0 z-10 flex flex-col items-center justify-center-safe gap-4 overflow-y-auto bg-ink p-6 text-center">
      <div className="w-[min(70vw,45dvh)] shrink-0"><TigerQr link={link} tick={tick} dots={dots} /></div>
      <CopyLink link={link} className="w-full max-w-sm" />
      <p className="text-2xl font-extrabold">Scan to play</p>
      <div className="flex w-full max-w-sm gap-2">
        <ShareButton link={link} className="btn-main flex-1" />
        <button className="btn flex-1" autoFocus onClick={onClose}>Close</button>
      </div>
    </section>
  );
}
