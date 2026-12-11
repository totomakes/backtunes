import { HostRemote } from "./HostRemote";

export default async function Page({ params }: { params: Promise<{ code: string }> }) {
  return <HostRemote code={(await params).code} />;
}
