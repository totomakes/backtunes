import type { Saved } from "@/lib/useListen";

/** A new recording comes into view by itself. Runs once for each, as it must not change between renders. */
const reveal = (el: HTMLElement | null) => el?.scrollIntoView({ block: "nearest" });

/** The songs this person recorded. They live on this device until the page closes. */
export function Takes({ saved }: { saved: Saved[] }) {
  return saved.map((t) => (
    <div key={t.name} ref={reveal} className="rounded-2xl border border-line p-3">
      <p className="font-semibold">{t.kind === "full" ? "Full take" : "1-minute loop"}, {Math.round(t.seconds)} s</p>
      <audio controls loop={t.kind === "loop"} src={t.url} className="mt-2 h-9 w-full" />
      <a className="btn mt-2 w-full" href={t.url} download={t.name}>Download</a>
      <p className="mt-1.5 text-sm text-muted">Download it to keep it.</p>
    </div>
  ));
}
