import type { Metadata } from "next";
import { Phone } from "./Phone";

type Props = { params: Promise<{ code: string }> };

/** What people see when someone shares a room in a chat. */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { code } = await params;
  const title = /^[a-z]{3,6}$/i.test(code) ? `Join room ${code.toUpperCase()} on BackTunes` : "Join us on BackTunes";
  const description = "Tap dots on your phone and make music with everyone here. No app, no account.";
  return { title, description, openGraph: { title, description, siteName: "BackTunes", type: "website" }, twitter: { card: "summary_large_image", title, description } };
}

export default async function Page({ params }: Props) {
  return <Phone code={(await params).code} />;
}
