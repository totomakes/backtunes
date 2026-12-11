/**
 * A live record of what this device asks of Supabase, for the console on the room screen. Every
 * request goes through `loggedFetch`; live messages and changes in the room are added by useRoom.
 * Nothing secret is kept: no headers, no tokens, no query strings, and ids are shortened.
 */

export type Kind = "rpc" | "db" | "storage" | "auth" | "realtime" | "room";

export interface Line {
  id: number;
  at: number;
  kind: Kind;
  /** → sent, ← received. */
  dir: "→" | "←" | "";
  text: string;
  /** Extra detail, filled in later for some lines. */
  note?: string;
  ms?: number;
  bytes?: number;
  ok: boolean;
  /** The same line, repeated this many times in a row. */
  count: number;
}

const KEEP = 150;
/** Repeats closer than this become one line with a count. */
const SAME_MS = 4000;

let lines: Line[] = [];
let next = 1;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

/** Measuring response sizes reads each body twice, so only while the console is open. */
let watching = 0;

export function subscribe(listener: () => void) {
  listeners.add(listener);
  watching++;
  return () => {
    listeners.delete(listener);
    watching--;
  };
}
export const getLines = () => lines;
const NONE: Line[] = [];
export const getNoLines = () => NONE;

/** Adds a line. A repeat of the last one only counts up, so cursors do not flood it. */
export function log(line: Omit<Line, "id" | "at" | "count" | "ok"> & { ok?: boolean; merge?: boolean }): number {
  const now = Date.now();
  const last = lines.at(-1);
  if (line.merge && last && last.kind === line.kind && last.text === line.text && last.dir === line.dir && now - last.at < SAME_MS) {
    lines = [...lines.slice(0, -1), { ...last, at: now, count: last.count + 1 }];
  } else {
    const rest = { ...line };
    delete rest.merge;
    lines = [...lines.slice(-(KEEP - 1)), { ok: true, ...rest, id: next++, at: now, count: 1 }];
  }
  emit();
  return lines.at(-1)!.id;
}

/** Adds detail to a line already shown. */
export function annotate(id: number, note: string) {
  lines = lines.map((l) => (l.id === id ? { ...l, note } : l));
  emit();
}

const short = (s: string) => s.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, "…");

/** What a request to Supabase is, in a few words. */
export function describe(url: string, method: string): { kind: Kind; text: string } | null {
  const path = new URL(url).pathname;
  let m = path.match(/^\/rest\/v1\/rpc\/(\w+)/);
  if (m) return { kind: "rpc", text: m[1] };
  m = path.match(/^\/rest\/v1\/(\w+)/);
  if (m) return { kind: "db", text: `${{ GET: "select", POST: "insert", PATCH: "update", DELETE: "delete" }[method] ?? method.toLowerCase()} ${m[1]}` };
  m = path.match(/^\/storage\/v1\/object\/(?:public\/|authenticated\/|sign\/)?([\w-]+)\/(.*)$/);
  if (m) return { kind: "storage", text: `${method === "GET" ? "download" : method === "DELETE" ? "remove" : "upload"} ${m[1]}/${short(m[2]).split("/").pop()}` };
  m = path.match(/^\/auth\/v1\/(\w+)/);
  if (m) return { kind: "auth", text: m[1] === "signup" ? "anonymous sign-in" : m[1] };
  return null;
}

/** Ids of the lines for each request, so the caller can add what the answer meant. */
const pending = new Map<string, number>();
export const lastLine = (text: string) => pending.get(text);

/** A fetch that writes every Supabase request to the console. Handed to createClient. */
export const loggedFetch: typeof fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
  const what = describe(url, method);
  const started = performance.now();
  try {
    const res = await fetch(input, init);
    if (what) {
      const head = Number(res.headers.get("content-length"));
      const bytes = head || (watching > 0 && what.kind !== "storage" ? (await res.clone().arrayBuffer()).byteLength : undefined);
      // Writes come in bursts (a drawn line is one insert per dot), so repeats count up on one line.
      const id = log({ ...what, dir: "→", ms: Math.round(performance.now() - started), bytes, ok: res.ok, note: res.ok ? undefined : `${res.status}`, merge: what.kind === "db" && res.ok });
      pending.set(what.text, id);
    }
    return res;
  } catch (e) {
    if (what) log({ ...what, dir: "→", ms: Math.round(performance.now() - started), ok: false, note: "no connection" });
    throw e;
  }
};
