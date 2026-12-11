import { redirect } from "next/navigation";

/** There is no separate host screen any more. Old links to it open the room. */
export default async function Page({ params }: { params: Promise<{ code: string }> }) {
  redirect(`/j/${(await params).code}`);
}
