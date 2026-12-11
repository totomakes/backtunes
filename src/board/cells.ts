import { ROWS, type Dot } from "@/audio/types";

/** How many dots sit on each cell. Index = step * 12 + row. */
export type Cells = number[];

export const cellOf = (step: number, row: number) => step * ROWS + row;

export function countCells(dots: Pick<Dot, "step" | "row">[], steps: number): Cells {
  const cells = new Array<number>(steps * ROWS).fill(0);
  for (const d of dots) cells[cellOf(d.step % steps, d.row)]++;
  return cells;
}

/** One character per cell, so the whole crowd fits in a 200-400 byte message. */
export const packCells = (cells: Cells) => cells.map((n) => Math.min(35, n).toString(36)).join("");
export const unpackCells = (s: string): Cells => [...s].map((c) => parseInt(c, 36) || 0);
