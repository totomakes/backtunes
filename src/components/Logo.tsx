import Link from "next/link";

/** The BackTunes mark (three rising dots, as in the tab icon), linking home. The word shows when `full`. */
export function HomeLogo({ full = false, className = "" }: { full?: boolean; className?: string }) {
  return (
    <Link href="/" aria-label="BackTunes home" title="Back to the home page"
      className={`inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-full font-bold text-cream hover:opacity-80 ${className}`}>
      <svg viewBox="0 0 32 32" className="size-8" aria-hidden>
        <rect width="32" height="32" rx="8" fill="#0e1513" stroke="currentColor" strokeOpacity=".15" />
        <circle cx="8" cy="23" r="4" fill="#5c8dff" />
        <circle cx="16" cy="16" r="4" fill="#35c79f" />
        <circle cx="24" cy="9" r="4" fill="#ff7f50" />
      </svg>
      {full && <span>BackTunes</span>}
    </Link>
  );
}

/** The maker's X account. */
export function XLink({ className = "" }: { className?: string }) {
  return (
    <a href="https://x.com/Totomakes" target="_blank" rel="noreferrer" aria-label="Totomakes on X"
      className={`inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full border border-line px-4 text-sm text-cream hover:border-cream ${className}`}>
      <svg viewBox="0 0 24 24" className="size-4" fill="currentColor" aria-hidden>
        <path d="M17.75 3h3.07l-6.7 7.66L22 21h-6.17l-4.83-6.32L5.47 21H2.4l7.17-8.2L2 3h6.33l4.37 5.77zm-1.08 16.18h1.7L7.4 4.73H5.58z" />
      </svg>
      @Totomakes
    </a>
  );
}
