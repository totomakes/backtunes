"use client";

import { useEffect, useRef } from "react";
import { LANES, ROWS, laneOf, type Lane } from "@/audio/types";
import type { Hit } from "@/audio/engine";
import { cellOf, type Cells } from "./cells";

const COLORS: Record<Lane, string> = { bass: "#5c8dff", pad: "#35c79f", lead: "#ff7f50", sparkle: "#ffd864" };
const CREAM = "#f4ecdb";

export interface BoardProps {
  cells: Cells;
  steps: number;
  /** Cells holding this person's own dots, drawn with a ring. */
  mine?: Set<number>;
  /** Show only part of the board: first step and how many. */
  from?: number;
  count?: number;
  /** The step playing now, or null. Called every frame. */
  playhead?: () => number | null;
  /** Dots that just sounded. Without it, every dot under the playhead pulses. */
  hits?: () => Hit[];
  /** 0-1 spectrum values, drawn faintly behind the board. */
  spectrum?: () => Float32Array | null;
  /** When set, only this layer accepts taps and the rest is dimmed. */
  only?: Lane | null;
  onTap?: (step: number, row: number) => void;
  label: string;
  className?: string;
}

/** The shared board. One canvas, used by the Stage, the phones and the landing page. */
export function Board(props: BoardProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const latest = useRef(props);
  useEffect(() => { latest.current = props; });

  useEffect(() => {
    const el = canvas.current!;
    const g = el.getContext("2d")!;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const glow = new Map<number, number>(); // cell -> time it last sounded
    let rings: { cell: number; at: number }[] = [];
    let lastStep: number | null = null;
    let frame = 0;

    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      const p = latest.current;
      const dpr = Math.min(devicePixelRatio || 1, 2);
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (!w || !h) return;
      if (el.width !== Math.round(w * dpr) || el.height !== Math.round(h * dpr)) {
        el.width = Math.round(w * dpr);
        el.height = Math.round(h * dpr);
      }
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, w, h);

      const from = p.from ?? 0;
      const count = p.count ?? p.steps;
      const cw = w / count;
      const ch = h / ROWS;
      const radius = Math.min(cw, ch) / 2;
      const step = p.playhead?.() ?? null;

      const light = (cell: number) => {
        glow.set(cell, now);
        if (!still && rings.length < 60) rings.push({ cell, at: now });
      };
      if (p.hits) {
        for (const hit of p.hits()) light(cellOf(hit.step, hit.row));
      } else if (step !== null && step !== lastStep) {
        for (let r = 0; r < ROWS; r++) if (p.cells[cellOf(step, r)]) light(cellOf(step, r));
      }
      lastStep = step;

      // Layers, highest at the top.
      for (const lane of LANES) {
        const top = h - (lane.from + lane.rows) * ch;
        g.globalAlpha = p.only && p.only !== lane.id ? 0.03 : p.only ? 0.2 : 0.08;
        g.fillStyle = COLORS[lane.id];
        g.fillRect(0, top + 1, w, lane.rows * ch - 2);
      }

      const bins = p.spectrum?.();
      if (bins) {
        g.globalAlpha = 0.1;
        g.fillStyle = CREAM;
        const bw = w / bins.length;
        bins.forEach((v, i) => g.fillRect(i * bw, h - v * h, bw - 1, v * h));
      }

      if (step !== null && step >= from && step < from + count) {
        g.globalAlpha = 0.13;
        g.fillStyle = CREAM;
        g.fillRect((step - from) * cw, 0, cw, h);
      }
      // Beat lines.
      g.globalAlpha = 0.16;
      g.fillStyle = CREAM;
      for (let s = 4; s < count; s += 4) g.fillRect(s * cw - 0.5, 0, 1, h);

      for (let s = 0; s < count; s++) {
        for (let r = 0; r < ROWS; r++) {
          const cell = cellOf(from + s, r);
          const x = (s + 0.5) * cw;
          const y = h - (r + 0.5) * ch;
          const lane = laneOf(r).id;
          const dim = p.only && p.only !== lane ? 0.25 : 1;
          const n = p.cells[cell] ?? 0;
          const own = p.mine?.has(cell);
          g.fillStyle = COLORS[lane];
          if (!n && !own) {
            g.globalAlpha = 0.4 * dim;
            g.beginPath();
            g.arc(x, y, Math.max(1.5, radius * 0.1), 0, 7);
            g.fill();
            continue;
          }
          const heat = Math.max(0, 1 - (now - (glow.get(cell) ?? -1e9)) / 320);
          const size = radius * (0.46 + 0.3 * Math.min(1, (Math.max(1, n) - 1) / 6)) * (1 + 0.18 * heat);
          g.globalAlpha = (own ? 1 : 0.62 + 0.38 * heat) * dim;
          g.beginPath();
          g.arc(x, y, size, 0, 7);
          g.fill();
          if (heat > 0) {
            g.globalAlpha = heat * 0.75 * dim;
            g.fillStyle = CREAM;
            g.beginPath();
            g.arc(x, y, size * 0.62, 0, 7);
            g.fill();
          }
          if (own) {
            g.globalAlpha = dim;
            g.strokeStyle = CREAM;
            g.lineWidth = 2.5;
            g.beginPath();
            g.arc(x, y, size + 3, 0, 7);
            g.stroke();
          }
        }
      }

      // Ripples where a dot just sounded.
      rings = rings.filter((ring) => now - ring.at < 600);
      for (const ring of rings) {
        const s = Math.floor(ring.cell / ROWS) - from;
        const r = ring.cell % ROWS;
        if (s < 0 || s >= count) continue;
        const t = (now - ring.at) / 600;
        g.globalAlpha = (1 - t) * 0.5;
        g.strokeStyle = COLORS[laneOf(r).id];
        g.lineWidth = 2;
        g.beginPath();
        g.arc((s + 0.5) * cw, h - (r + 0.5) * ch, radius * (0.7 + 1.5 * t), 0, 7);
        g.stroke();
      }
      g.globalAlpha = 1;
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, []);

  const tap = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const { onTap, only, from = 0, count = props.steps } = props;
    if (!onTap) return;
    const box = e.currentTarget.getBoundingClientRect();
    const s = Math.floor(((e.clientX - box.left) / box.width) * count);
    const row = ROWS - 1 - Math.floor(((e.clientY - box.top) / box.height) * ROWS);
    if (s < 0 || s >= count || row < 0 || row >= ROWS) return;
    if (only && laneOf(row).id !== only) return;
    onTap(from + s, row);
  };

  return (
    <canvas
      ref={canvas}
      role="img"
      aria-label={props.label}
      onPointerUp={props.onTap ? tap : undefined}
      className={`block touch-manipulation select-none ${props.onTap ? "cursor-pointer" : ""} ${props.className ?? ""}`}
    />
  );
}
