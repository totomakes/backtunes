/**
 * A notice across the top of every page. Set MAINTENANCE to false and deploy to take it down.
 * Its height is reserved through --banner, so full-screen pages shrink to make room for it.
 */
export const MAINTENANCE = true;

export function Maintenance() {
  if (!MAINTENANCE) return null;
  return (
    <div role="status" className="flex h-(--banner) items-center justify-center gap-2 bg-amber-300 px-4 text-sm font-medium text-ink">
      <span aria-hidden className="size-2 shrink-0 animate-pulse rounded-full bg-ink" />
      <span className="truncate">
        <span className="md:hidden">Paused for Supabase maintenance</span>
        <span className="hidden md:inline">BackTunes is paused while Supabase, our database, is under maintenance. We will be back soon.</span>
      </span>
    </div>
  );
}
