import type { Metadata } from "next";
import { Room } from "./Room";

const title = "Come play with us on BackTunes";
const description = "Tap dots on your phone and make music with everyone here. No app, no account.";

/** What people see when someone shares the link in a chat. */
export const metadata: Metadata = {
  title, description,
  openGraph: { title, description, siteName: "BackTunes", type: "website" },
  twitter: { card: "summary_large_image", title, description },
};

/** The one room. It has no code: there is only this one. */
export default function Page() {
  return <Room />;
}
