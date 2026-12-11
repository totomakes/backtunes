import { Phone } from "./Phone";

export default async function Page({ params }: { params: Promise<{ code: string }> }) {
  return <Phone code={(await params).code} />;
}
