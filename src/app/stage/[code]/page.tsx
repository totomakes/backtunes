import { redirect } from "next/navigation";

/** There is no separate host screen any more. Old links to it open the room. */
export default function Page() {
  redirect("/play");
}
