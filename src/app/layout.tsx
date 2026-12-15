import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque } from "next/font/google";
import "./globals.css";
import { MAINTENANCE, Maintenance } from "@/components/Maintenance";

const bricolage = Bricolage_Grotesque({ variable: "--font-bricolage", subsets: ["latin"] });

const title = "BackTunes";
const description = "A whole room taps dots. Math and chords turn the chaos into one smooth background tune.";

// The share images are the opengraph-image.png files, made from scripts/social-cards.html.
export const metadata: Metadata = {
  metadataBase: new URL("https://backtunes.burulabs.com"),
  title,
  description,
  openGraph: { title, description, siteName: title, type: "website" },
  twitter: { card: "summary_large_image" },
};

export const viewport: Viewport = { themeColor: "#0e1513", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={bricolage.variable} style={MAINTENANCE ? ({ "--banner": "2.5rem" } as React.CSSProperties) : undefined}>
      <body><Maintenance />{children}</body>
    </html>
  );
}
