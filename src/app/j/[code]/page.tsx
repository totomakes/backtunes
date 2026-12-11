import { redirect } from "next/navigation";

/** Links and QR codes from when the room had a code. There is one room now, at /play. */
export default function Page() {
  redirect("/play");
}
