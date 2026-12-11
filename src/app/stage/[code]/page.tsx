import { Stage } from "./Stage";

export default async function Page({ params }: { params: Promise<{ code: string }> }) {
  return <Stage code={(await params).code} />;
}
